import multer from "multer";
import {
  IMPORT_COLUMNS,
  parseAttendanceFile,
  fileDigest,
  newImportProof,
} from "../lib/training-attendance-import";
import { createHash } from "node:crypto";
import { Router, type RequestHandler, type ErrorRequestHandler } from "express";
import { and, eq, isNull, desc, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  pool,
  hseTrainingRegistrationTable as registration,
  hseTrainingAttendanceTable as attendance,
  hseTrainingSessionsTable as sessions,
  hseManpowerDatabaseTable as manpower,
} from "@workspace/db";
import {
  trainingAttendeeInputSchema,
  TRAINING_ATTENDANCE_STATUSES,
  TRAINING_PARTICIPANT_TYPES,
  TRAINING_RECORDED_PARTICIPANT_TYPES,
} from "@workspace/db/hse-training";
import { requireAuth, requireOperationOrSuperAdmin } from "../middlewares/auth";
import {
  AttendanceError,
  ATTENDANCE_CLOSED,
  ATTENDANCE_DUPLICATE,
  publicTrainingAttendanceUrl,
  newTrainingAttendanceToken,
  lockedTraining,
  attendanceEvent,
  csvCell,
} from "../lib/hse-training-attendance";
import { logger } from "../lib/logger";

export const publicTrainingAttendanceRouter = Router();
export const trainingAttendanceRouter = Router();
const noStore: RequestHandler = (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  res.set("Referrer-Policy", "no-referrer");
  next();
};
const safeErrors: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof multer.MulterError) {
    res.status(400).json({ error: "Upload one attendance file up to 2 MB." });
    return;
  }
  if (error instanceof AttendanceError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  // Never echo or log submitted identification, SQL parameters, or QR tokens.
  logger.error(
    {
      area: "training-attendance",
      code: (error as { code?: string })?.code || "internal_error",
    },
    "Training attendance request failed",
  );
  res.status(500).json({
    error:
      "Unable to process training attendance. Please try again or contact the organizer.",
  });
};
const uuid = z.uuid();
const validateId: RequestHandler = (req, _res, next) => {
  if (
    !uuid.safeParse(req.params.id).success ||
    (req.params.attendanceId &&
      !uuid.safeParse(req.params.attendanceId).success)
  )
    throw new AttendanceError(400, "Invalid training attendance identifier.");
  next();
};
const realWriter: RequestHandler = (req, _res, next) => {
  if (!req.user || req.user.id <= 0)
    throw new AttendanceError(403, "A signed-in approved account is required.");
  next();
};
const TOKEN = /^[a-f0-9]{64}$/;
async function registrationForToken(token: string) {
  if (!TOKEN.test(token))
    throw new AttendanceError(404, "This attendance link is not valid.");
  const [row] = await db
    .select({ session: sessions, registration })
    .from(registration)
    .innerJoin(sessions, eq(sessions.id, registration.sessionId))
    .where(eq(registration.token, token));
  if (!row)
    throw new AttendanceError(404, "This attendance link is not valid.");
  return row;
}
async function consumeLimit(key: string, limit: number) {
  const digest = createHash("sha256").update(key).digest("hex");
  const result = await pool.query(
    `INSERT INTO hse_training_attendance_rate_limits(key,attempts,expires_at) VALUES($1,1,now()+interval '1 minute')
    ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN hse_training_attendance_rate_limits.expires_at<=now() THEN 1 ELSE hse_training_attendance_rate_limits.attempts+1 END,
    expires_at=CASE WHEN hse_training_attendance_rate_limits.expires_at<=now() THEN now()+interval '1 minute' ELSE hse_training_attendance_rate_limits.expires_at END
    RETURNING attempts, GREATEST(1,ceil(extract(epoch FROM expires_at-now())))::integer AS retry_after`,
    [digest],
  );
  return {
    allowed: result.rows[0].attempts <= limit,
    retryAfter: result.rows[0].retry_after as number,
  };
}
const publicRateLimit: RequestHandler = async (req, res, next) => {
  const isSubmission = req.method === "POST";
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  const ipLimit = await consumeLimit(
    `${isSubmission ? "submit" : "read"}:ip:${ip}`,
    isSubmission ? 60 : 120,
  );
  const tokenLimit = isSubmission
    ? await consumeLimit(`submit:token:${req.params.token}`, 300)
    : { allowed: true, retryAfter: 0 };
  // Bounded expiry cleanup; no raw IP addresses or tokens are persisted here.
  await pool.query(
    "DELETE FROM hse_training_attendance_rate_limits WHERE expires_at < now()-interval '1 hour'",
  );
  if (!ipLimit.allowed || !tokenLimit.allowed) {
    res.set(
      "Retry-After",
      String(Math.max(ipLimit.retryAfter, tokenLimit.retryAfter)),
    );
    res.status(429).json({
      error:
        "Too many attendance requests. Please wait a minute and try again.",
    });
    return;
  }
  next();
};
publicTrainingAttendanceRouter.use("/public/training/:token", noStore);
publicTrainingAttendanceRouter.get(
  "/public/training/:token",
  publicRateLimit,
  async (req, res) => {
    const { session, registration: config } = await registrationForToken(
      String(req.params.token),
    );
    res.json({
      title: session.title,
      trainingDate: session.trainingDate,
      venue: session.venue,
      trainer: session.trainer,
      organizer: session.organizer,
      attendanceOpen:
        config.attendanceOpen &&
        !session.archivedAt &&
        session.status !== "Cancelled",
    });
  },
);
publicTrainingAttendanceRouter.post(
  "/public/training/:token/attend",
  publicRateLimit,
  async (req, res) => {
    const { session } = await registrationForToken(String(req.params.token));
    const parsed = trainingAttendeeInputSchema.safeParse(req.body);
    const result = await db.transaction(async (tx) => {
      const current = await lockedTraining(tx, session.id, false);
      const [config] = await tx
        .select()
        .from(registration)
        .where(eq(registration.sessionId, current.id))
        .for("update");
      if (
        !config?.attendanceOpen ||
        current.archivedAt ||
        current.status === "Cancelled"
      )
        throw new AttendanceError(403, ATTENDANCE_CLOSED);
      if (!parsed.success)
        throw new AttendanceError(
          400,
          "Please enter your full name, a valid NRIC/passport, company and participant type.",
        );
      const [created] = await tx
        .insert(attendance)
        .values({
          ...parsed.data,
          sessionId: current.id,
          source: "QR",
          status: "Present",
        })
        .onConflictDoNothing({
          target: [attendance.sessionId, attendance.identification],
        })
        .returning({ id: attendance.id });
      if (!created) throw new AttendanceError(409, ATTENDANCE_DUPLICATE);
      await attendanceEvent(
        tx,
        current.id,
        "QR_REGISTER",
        null,
        { status: "Present", source: "QR" },
        created.id,
      );
      return { ok: true };
    });
    res.status(201).json(result);
  },
);
publicTrainingAttendanceRouter.use(safeErrors);

trainingAttendanceRouter.use(
  "/hse/training/:id/attendance",
  requireAuth,
  requireOperationOrSuperAdmin,
  noStore,
);
const attendeeFilters = z
  .object({
    status: z.enum(TRAINING_ATTENDANCE_STATUSES).optional(),
    participantType: z.enum(TRAINING_RECORDED_PARTICIPANT_TYPES).optional(),
  })
  .strict();
trainingAttendanceRouter.get(
  ["/hse/training/:id/attendance", "/hse/training/:id/attendance/export"],
  validateId,
  async (req, res) => {
    const parsed = attendeeFilters.safeParse(req.query);
    if (!parsed.success)
      throw new AttendanceError(400, "Invalid attendance filters.");
    const data = await db.transaction(async (tx) => {
      const session = await lockedTraining(tx, String(req.params.id), false);
      const all = await tx
        .select()
        .from(attendance)
        .where(eq(attendance.sessionId, session.id))
        .orderBy(desc(attendance.registeredAt));
      const attendees = all.filter(
        (a) =>
          (!parsed.data.status || a.status === parsed.data.status) &&
          (!parsed.data.participantType ||
            a.participantType === parsed.data.participantType),
      );
      const active =
        session.archivedAt || session.status === "Cancelled"
          ? []
          : all.filter((a) => a.status !== "Cancelled");
      const [config] = await tx
        .select()
        .from(registration)
        .where(eq(registration.sessionId, session.id));
      let attendanceUrl: string | null = null;
      let configurationError: string | null = null;
      try {
        attendanceUrl = publicTrainingAttendanceUrl(config?.token || "");
      } catch (error) {
        configurationError = (error as Error).message;
      }
      return {
        referenceNo: session.referenceNo,
        attendees,
        summary: {
          registered: active.length,
          confirmed: active.filter((a) => a.status === "Present").length,
          byType: Object.fromEntries(
            TRAINING_RECORDED_PARTICIPANT_TYPES.map((type) => [
              type,
              active.filter((a) => a.participantType === type).length,
            ]),
          ),
        },
        registration: {
          generated: !!config,
          attendanceOpen:
            !!config?.attendanceOpen &&
            !session.archivedAt &&
            session.status !== "Cancelled",
          attendanceUrl: config ? attendanceUrl : null,
          configurationError,
          blockedReason:
            session.archivedAt || session.status === "Cancelled"
              ? "Archived or cancelled training cannot accept attendance."
              : null,
        },
      };
    });
    if (req.path.endsWith("/export")) {
      const rows = [
        [
          "Name",
          "NRIC / Passport",
          "Company",
          "Position",
          "Participant Type",
          "Status",
          "Source",
          "Registered At (UTC)",
          "Manpower Reference",
        ],
        ...data.attendees.map((a) => [
          a.name,
          a.identification,
          a.company,
          a.position,
          a.participantType,
          a.status,
          a.source,
          a.registeredAt.toISOString(),
          a.manpowerId,
        ]),
      ];
      res.set("Content-Type", "text/csv; charset=utf-8");
      res.set(
        "Content-Disposition",
        `attachment; filename="${data.referenceNo.replace(/[^A-Za-z0-9-]/g, "")}-attendance.csv"`,
      );
      res.send(
        "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n"),
      );
      return;
    }
    res.json(data);
  },
);
const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 2 * 1024 * 1024,
    files: 1,
    fields: 1,
    parts: 3,
    fieldSize: 256,
  },
}).single("file");
trainingAttendanceRouter.get(
  "/hse/training/:id/attendance/import-template",
  validateId,
  (_req, res) => {
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set(
      "Content-Disposition",
      'attachment; filename="attendance-import-template.csv"',
    );
    res.send("\uFEFF" + IMPORT_COLUMNS.map(csvCell).join(",") + "\r\n");
  },
);
trainingAttendanceRouter.post(
  [
    "/hse/training/:id/attendance/import/preview",
    "/hse/training/:id/attendance/import/confirm",
  ],
  validateId,
  realWriter,
  importUpload,
  async (req, res) => {
    if (!req.file)
      throw new AttendanceError(
        400,
        "Choose an Excel (.xlsx) or CSV (.csv) attendance file.",
      );
    const file = req.file;
    const sessionId = String(req.params.id);
    const confirming = req.path.endsWith("/confirm");
    if (
      confirming &&
      (typeof req.body?.proof !== "string" ||
        !/^[a-f0-9]{64}$/.test(req.body.proof))
    )
      throw new AttendanceError(
        409,
        "Preview expired or file changed. Preview this file again before confirming.",
      );
    const rows = parseAttendanceFile(file.buffer, file.originalname);
    const result = await db.transaction(async (tx) => {
      await lockedTraining(tx, sessionId);
      if (confirming) {
        const proofHash = fileDigest(Buffer.from(req.body.proof));
        const consumed = await tx.execute(
          sql`DELETE FROM hse_training_attendance_import_previews WHERE proof_hash=${proofHash} AND session_id=${sessionId}::uuid AND actor_id=${req.user!.id} AND file_hash=${fileDigest(file.buffer)} AND expires_at>now() RETURNING proof_hash`,
        );
        if (!consumed.rows.length)
          throw new AttendanceError(
            409,
            "Preview expired, already confirmed or file changed. Preview this file again.",
          );
      }
      const existing = await tx
        .select({ identification: attendance.identification })
        .from(attendance)
        .where(eq(attendance.sessionId, sessionId));
      const identities = new Set(existing.map((a) => a.identification));
      for (const row of rows) {
        if (
          row.state === "valid" &&
          row.participant &&
          identities.has(row.participant.identification)
        ) {
          row.state = "duplicate";
          row.message =
            "Attendance already exists for this training; existing record will be preserved.";
        }
      }
      const counts = {
        valid: rows.filter((r) => r.state === "valid").length,
        duplicate: rows.filter((r) => r.state === "duplicate").length,
        invalid: rows.filter((r) => r.state === "invalid").length,
      };
      if (!confirming)
        return {
          counts,
          rows: rows.map((r) => ({
            row: r.row,
            name: r.name,
            identification: r.participant
              ? "••••" + r.participant.identification.slice(-4)
              : "",
            company: r.participant?.company || "",
            position: r.participant?.position || "",
            participantType: r.participant?.participantType || "",
            status: r.status,
            state: r.state,
            message: r.message,
          })),
        };
      let imported = 0;
      for (const row of rows) {
        if (row.state !== "valid" || !row.participant) continue;
        const created = await tx
          .insert(attendance)
          .values({
            ...row.participant,
            sessionId,
            status: row.status,
            source: "Import",
          })
          .onConflictDoNothing({
            target: [attendance.sessionId, attendance.identification],
          })
          .returning({ id: attendance.id });
        imported += created.length;
      }
      await attendanceEvent(tx, sessionId, "IMPORT_ATTENDANCE", req.user!.id, {
        imported,
        duplicates: counts.duplicate + counts.valid - imported,
        invalid: counts.invalid,
        total: rows.length,
        format: /\.xlsx$/i.test(file.originalname) ? "xlsx" : "csv",
      });
      return {
        imported,
        duplicates: counts.duplicate + counts.valid - imported,
        invalid: counts.invalid,
      };
    });
    if (!confirming) {
      const proof = newImportProof();
      await pool.query(
        "DELETE FROM hse_training_attendance_import_previews WHERE expires_at <= now()",
      );
      await pool.query(
        "INSERT INTO hse_training_attendance_import_previews(proof_hash,session_id,actor_id,file_hash) VALUES($1,$2,$3,$4)",
        [
          fileDigest(Buffer.from(proof)),
          sessionId,
          req.user!.id,
          fileDigest(file.buffer),
        ],
      );
      res.json({ ...result, proof });
    } else res.json(result);
  },
);
trainingAttendanceRouter.post(
  "/hse/training/:id/attendance/qr",
  validateId,
  realWriter,
  async (req, res) => {
    const result = await db.transaction(async (tx) => {
      const session = await lockedTraining(tx, String(req.params.id));
      publicTrainingAttendanceUrl("configuration-check");
      const [existing] = await tx
        .select()
        .from(registration)
        .where(eq(registration.sessionId, session.id));
      if (existing)
        return { attendanceUrl: publicTrainingAttendanceUrl(existing.token) };
      const token = newTrainingAttendanceToken();
      await tx
        .insert(registration)
        .values({ sessionId: session.id, token, attendanceOpen: false });
      await attendanceEvent(tx, session.id, "GENERATE_QR", req.user!.id, {
        generated: true,
        attendanceOpen: false,
      });
      return { attendanceUrl: publicTrainingAttendanceUrl(token) };
    });
    res.json(result);
  },
);
trainingAttendanceRouter.patch(
  "/hse/training/:id/attendance/registration",
  validateId,
  realWriter,
  async (req, res) => {
    const parsed = z
      .object({ attendanceOpen: z.boolean() })
      .strict()
      .safeParse(req.body);
    if (!parsed.success)
      throw new AttendanceError(
        400,
        "Choose whether attendance is open or closed.",
      );
    await db.transaction(async (tx) => {
      const session = await lockedTraining(
        tx,
        String(req.params.id),
        parsed.data.attendanceOpen,
      );
      if (parsed.data.attendanceOpen)
        publicTrainingAttendanceUrl("configuration-check");
      const [before] = await tx
        .select()
        .from(registration)
        .where(eq(registration.sessionId, session.id));
      if (!before)
        throw new AttendanceError(409, "Generate the training QR code first.");
      await tx
        .update(registration)
        .set({
          attendanceOpen: parsed.data.attendanceOpen,
          updatedAt: new Date(),
        })
        .where(eq(registration.sessionId, session.id));
      if (before.attendanceOpen !== parsed.data.attendanceOpen)
        await attendanceEvent(
          tx,
          session.id,
          parsed.data.attendanceOpen ? "OPEN" : "CLOSE",
          req.user!.id,
          parsed.data,
          undefined,
          { attendanceOpen: before.attendanceOpen },
        );
    });
    res.json({ ok: true });
  },
);
trainingAttendanceRouter.post(
  "/hse/training/:id/attendance",
  validateId,
  realWriter,
  async (req, res) => {
    const input = z
      .object({
        participant: trainingAttendeeInputSchema,
        status: z.enum(["Present", "Absent", "Pending"]).default("Present"),
      })
      .strict()
      .safeParse(req.body);
    if (!input.success)
      throw new AttendanceError(
        400,
        "Enter a valid name, NRIC/passport, company, participant type and attendance status.",
      );
    await db.transaction(async (tx) => {
      const session = await lockedTraining(tx, String(req.params.id));
      const [created] = await tx
        .insert(attendance)
        .values({
          ...input.data.participant,
          status: input.data.status,
          sessionId: session.id,
          source: "Manual",
        })
        .onConflictDoNothing({
          target: [attendance.sessionId, attendance.identification],
        })
        .returning({ id: attendance.id });
      if (!created) throw new AttendanceError(409, ATTENDANCE_DUPLICATE);
      await attendanceEvent(
        tx,
        session.id,
        "MANUAL_REGISTER",
        req.user!.id,
        { status: input.data.status, source: "Manual" },
        created.id,
      );
    });
    res.status(201).json({ ok: true });
  },
);
trainingAttendanceRouter.patch(
  "/hse/training/:id/attendance/:attendanceId",
  validateId,
  realWriter,
  async (req, res) => {
    const input = z
      .object({
        status: z.enum(TRAINING_ATTENDANCE_STATUSES),
        expectedStatus: z.enum(TRAINING_ATTENDANCE_STATUSES),
      })
      .strict()
      .safeParse(req.body);
    if (!input.success)
      throw new AttendanceError(400, "Select a valid attendance status.");
    await db.transaction(async (tx) => {
      const session = await lockedTraining(tx, String(req.params.id));
      const [before] = await tx
        .select()
        .from(attendance)
        .where(
          and(
            eq(attendance.id, String(req.params.attendanceId)),
            eq(attendance.sessionId, session.id),
          ),
        );
      if (!before)
        throw new AttendanceError(404, "Attendance record not found.");
      if (before.status !== input.data.expectedStatus)
        throw new AttendanceError(
          409,
          "Attendance changed. Refresh and try again.",
        );
      await tx
        .update(attendance)
        .set({ status: input.data.status, updatedAt: new Date() })
        .where(eq(attendance.id, before.id));
      if (before.status !== input.data.status)
        await attendanceEvent(
          tx,
          session.id,
          "STATUS",
          req.user!.id,
          { status: input.data.status },
          before.id,
          { status: before.status },
        );
    });
    res.json({ ok: true });
  },
);
trainingAttendanceRouter.patch(
  "/hse/training/:id/attendance/:attendanceId/participant-type",
  validateId,
  realWriter,
  async (req, res) => {
    const input = z
      .object({
        participantType: z.enum(TRAINING_PARTICIPANT_TYPES),
        expectedParticipantType: z.enum(TRAINING_RECORDED_PARTICIPANT_TYPES),
      })
      .strict()
      .safeParse(req.body);
    if (!input.success)
      throw new AttendanceError(400, "Select a current participant type.");
    await db.transaction(async (tx) => {
      const session = await lockedTraining(tx, String(req.params.id));
      const [before] = await tx
        .select()
        .from(attendance)
        .where(
          and(
            eq(attendance.id, String(req.params.attendanceId)),
            eq(attendance.sessionId, session.id),
          ),
        );
      if (!before)
        throw new AttendanceError(404, "Attendance record not found.");
      if (before.participantType !== input.data.expectedParticipantType)
        throw new AttendanceError(
          409,
          "Participant type changed. Refresh and try again.",
        );
      if (before.participantType === input.data.participantType) return;
      await tx
        .update(attendance)
        .set({
          participantType: input.data.participantType,
          updatedAt: new Date(),
        })
        .where(eq(attendance.id, before.id));
      await attendanceEvent(
        tx,
        session.id,
        "PARTICIPANT_TYPE",
        req.user!.id,
        { participantType: input.data.participantType },
        before.id,
        { participantType: before.participantType },
      );
    });
    res.json({ ok: true });
  },
);
trainingAttendanceRouter.get(
  "/hse/training/:id/attendance/:attendanceId/manpower-matches",
  validateId,
  async (req, res) => {
    const [attendee] = await db
      .select()
      .from(attendance)
      .where(
        and(
          eq(attendance.id, String(req.params.attendanceId)),
          eq(attendance.sessionId, String(req.params.id)),
        ),
      );
    if (!attendee)
      throw new AttendanceError(404, "Attendance record not found.");
    const matches = await db
      .select({
        id: manpower.id,
        name: manpower.name,
        position: manpower.position,
      })
      .from(manpower)
      .where(
        and(
          isNull(manpower.archivedAt),
          sql`regexp_replace(upper(${manpower.nric}), '[[:space:]-]', '', 'g') = ${attendee.identification}`,
        ),
      );
    res.json(matches);
  },
);
trainingAttendanceRouter.patch(
  "/hse/training/:id/attendance/:attendanceId/manpower",
  validateId,
  realWriter,
  async (req, res) => {
    const input = z
      .object({ manpowerId: z.number().int().positive().nullable() })
      .strict()
      .safeParse(req.body);
    if (!input.success)
      throw new AttendanceError(400, "Select a valid manpower record.");
    await db.transaction(async (tx) => {
      const session = await lockedTraining(tx, String(req.params.id));
      const [attendee] = await tx
        .select()
        .from(attendance)
        .where(
          and(
            eq(attendance.id, String(req.params.attendanceId)),
            eq(attendance.sessionId, session.id),
          ),
        );
      if (!attendee)
        throw new AttendanceError(404, "Attendance record not found.");
      if (input.data.manpowerId !== null) {
        const [match] = await tx
          .select({ id: manpower.id })
          .from(manpower)
          .where(
            and(
              eq(manpower.id, input.data.manpowerId),
              isNull(manpower.archivedAt),
              sql`regexp_replace(upper(${manpower.nric}), '[[:space:]-]', '', 'g') = ${attendee.identification}`,
            ),
          );
        if (!match)
          throw new AttendanceError(
            400,
            "The selected manpower record does not match this attendee.",
          );
      }
      await tx
        .update(attendance)
        .set({ manpowerId: input.data.manpowerId, updatedAt: new Date() })
        .where(eq(attendance.id, attendee.id));
      if (attendee.manpowerId !== input.data.manpowerId)
        await attendanceEvent(
          tx,
          session.id,
          "LINK_MANPOWER",
          req.user!.id,
          { manpowerId: input.data.manpowerId },
          attendee.id,
          { manpowerId: attendee.manpowerId },
        );
    });
    res.json({ ok: true });
  },
);
trainingAttendanceRouter.use(safeErrors);
