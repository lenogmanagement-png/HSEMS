import {
  trainingAttendanceTotals,
  closeTrainingRegistration,
} from "../lib/hse-training-attendance";
import { Router, type RequestHandler } from "express";
import {
  and,
  desc,
  eq,
  gte,
  lt,
  ilike,
  isNull,
  isNotNull,
  or,
  sql,
} from "drizzle-orm";
import {
  db,
  hseTrainingSessionsTable as sessions,
  hseTrainingAuditTable as audit,
} from "@workspace/db";
import {
  TRAINING_CATEGORIES,
  TRAINING_STATUSES,
  TRAINING_TRANSITIONS,
  trainingInputSchema,
} from "@workspace/db/hse-training";
import { z } from "zod/v4";
import { sessionHours } from "@workspace/db/hse-training-analytics";
import {
  requireAuth,
  requireOperationOrSuperAdmin,
  isModuleViewOnly,
  canDeleteHseRecord,
} from "../middlewares/auth";

const router = Router();
router.use("/hse/training", requireAuth, requireOperationOrSuperAdmin);
const realWriter: RequestHandler = (req, res, next) => {
  if (!req.user || req.user.id <= 0) {
    res.status(403).json({
      error: "A signed-in approved account is required to save training.",
    });
    return;
  }
  next();
};
const filtersSchema = z
  .object({
    year: z.coerce.number().int().min(1900).max(2199).optional(),
    month: z.coerce.number().int().min(1).max(12).optional(),
    status: z.enum(TRAINING_STATUSES).optional(),
    category: z.enum(TRAINING_CATEGORIES).optional(),
    search: z.string().trim().max(200).optional(),
    archived: z.enum(["true", "false"]).optional(),
  })
  .strict()
  .refine((f) => !f.month || !!f.year, "Select a year when filtering by month");
function conditions(filters: z.infer<typeof filtersSchema>) {
  const clauses = [
    filters.archived === "true"
      ? isNotNull(sessions.archivedAt)
      : isNull(sessions.archivedAt),
  ];
  if (filters.year) {
    const month = filters.month || 1;
    const start = `${filters.year}-${String(month).padStart(2, "0")}-01`;
    const end = filters.month
      ? month === 12
        ? `${filters.year + 1}-01-01`
        : `${filters.year}-${String(month + 1).padStart(2, "0")}-01`
      : `${filters.year + 1}-01-01`;
    clauses.push(
      gte(sessions.trainingDate, start),
      lt(sessions.trainingDate, end),
    );
  }
  if (filters.category) clauses.push(eq(sessions.category, filters.category));
  if (filters.status) clauses.push(eq(sessions.status, filters.status));
  if (filters.search) {
    const search = `%${filters.search.replace(/[\\%_]/g, "\\$&")}%`;
    clauses.push(
      or(
        ilike(sessions.title, search),
        ilike(sessions.referenceNo, search),
        ilike(sessions.venue, search),
        ilike(sessions.projectDepartment, search),
      )!,
    );
  }
  return and(...clauses);
}
const today = () => new Date().toISOString().slice(0, 10);
router.get("/hse/training/permissions", (req, res) =>
  res.json({
    canWrite: req.user!.id > 0 && !isModuleViewOnly(req.user!, "hse"),
    canArchive:
      req.user!.id > 0 &&
      canDeleteHseRecord(req.user!) &&
      !isModuleViewOnly(req.user!, "hse"),
  }),
);
router.get(
  ["/hse/training", "/hse/training/calendar", "/hse/training/statistics"],
  async (req, res) => {
    const parsed = filtersSchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: z.prettifyError(parsed.error) });
      return;
    }
    const where = conditions(parsed.data);
    if (req.path.endsWith("statistics")) {
      // One database snapshot supplies the counts and lists, including under concurrent edits.
      const result = await db.transaction(
        async (tx) => {
          const records = await tx
            .select()
            .from(sessions)
            .where(where)
            .orderBy(desc(sessions.updatedAt), desc(sessions.id));
          const upcomingSessions = records
            .filter(
              (r) =>
                ["Planned", "Scheduled"].includes(r.status) &&
                r.trainingDate >= today(),
            )
            .sort(
              (a, b) =>
                a.trainingDate.localeCompare(b.trainingDate) ||
                a.startTime.localeCompare(b.startTime),
            );
          const durations = records
            .filter((r) => r.status === "Completed")
            .map(sessionHours);
          const incompleteDurations = durations.filter(
            (hours) => hours === null,
          ).length;
          return {
            total: records.length,
            completed: records.filter((r) => r.status === "Completed").length,
            upcoming: upcomingSessions.length,
            cancelled: records.filter((r) => r.status === "Cancelled").length,
            trainingHours: incompleteDurations
              ? null
              : Math.round(
                  durations.reduce<number>(
                    (sum, hours) => sum + (hours ?? 0),
                    0,
                  ) * 10000,
                ) / 10000,
            incompleteDurations,
            ...(await trainingAttendanceTotals(tx, where)),
            recent: records.slice(0, 8),
            upcomingSessions: upcomingSessions.slice(0, 8),
          };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
      res.json(result);
      return;
    }
    res.json(
      await db
        .select()
        .from(sessions)
        .where(where)
        .orderBy(desc(sessions.trainingDate), desc(sessions.id)),
    );
  },
);
router.get("/hse/training/:id", async (req, res) => {
  if (!z.uuid().safeParse(req.params.id).success) {
    res.status(400).json({ error: "Invalid training identifier" });
    return;
  }
  const [record] = await db
    .select()
    .from(sessions)
    .where(eq(sessions.id, String(req.params.id)));
  if (!record) {
    res.status(404).json({ error: "Training session not found" });
    return;
  }
  res.json(record);
});
router.post("/hse/training", realWriter, async (req, res) => {
  const parsed = trainingInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: z.prettifyError(parsed.error) });
    return;
  }
  if (
    parsed.data.status === "Completed" &&
    parsed.data.trainingDate > today()
  ) {
    res
      .status(400)
      .json({ error: "Future training cannot be marked completed" });
    return;
  }
  const record = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(sessions)
      .values({
        ...parsed.data,
        createdBy: req.user!.id,
        updatedBy: req.user!.id,
      })
      .returning();
    await tx.insert(audit).values({
      sessionId: created.id,
      actorId: req.user!.id,
      action: "CREATE",
      after: created,
    });
    return created;
  });
  res.status(201).json(record);
});
const versionSchema = z.number().int().positive();
router.patch(
  [
    "/hse/training/:id",
    "/hse/training/:id/status",
    "/hse/training/:id/archive",
  ],
  realWriter,
  async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) {
      res.status(400).json({ error: "Invalid training identifier" });
      return;
    }
    const version = versionSchema.safeParse(req.body?.version);
    if (!version.success) {
      res.status(400).json({
        error: "A saved record version is required. Refresh the record.",
      });
      return;
    }
    const archive = req.path.endsWith("/archive");
    const statusOnly = req.path.endsWith("/status");
    if (archive && !canDeleteHseRecord(req.user!)) {
      res.status(403).json({
        error: "Only HSE administrators can archive or restore training",
      });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(sessions)
        .where(eq(sessions.id, String(req.params.id)))
        .for("update");
      if (!before) return { code: 404, error: "Training session not found" };
      if (before.version !== version.data)
        return {
          code: 409,
          error:
            "This training was updated by another user. Refresh and try again.",
        };
      if (before.archivedAt && !archive)
        return {
          code: 409,
          error: "Restore archived training before editing it",
        };
      let changes: Partial<typeof sessions.$inferInsert>;
      if (archive) {
        const parsed = z
          .object({
            version: versionSchema,
            archived: z.boolean(),
            confirmation: z.string(),
          })
          .strict()
          .safeParse(req.body);
        if (!parsed.success || parsed.data.confirmation !== before.referenceNo)
          return {
            code: 400,
            error: "Confirm the training reference to archive or restore",
          };
        changes = { archivedAt: parsed.data.archived ? new Date() : null };
      } else {
        const { version: _, ...payload } = req.body;
        if (
          statusOnly &&
          !z
            .object({ status: z.enum(TRAINING_STATUSES) })
            .strict()
            .safeParse(payload).success
        )
          return { code: 400, error: "A valid training status is required" };
        const {
          id,
          referenceNo,
          createdAt,
          updatedAt,
          archivedAt,
          createdBy,
          updatedBy,
          version: oldVersion,
          ...current
        } = before;
        const parsed = trainingInputSchema.safeParse(
          statusOnly ? { ...current, ...payload } : payload,
        );
        if (!parsed.success)
          return { code: 400, error: z.prettifyError(parsed.error) };
        const from = before.status as keyof typeof TRAINING_TRANSITIONS;
        if (
          parsed.data.status !== from &&
          !TRAINING_TRANSITIONS[from].includes(parsed.data.status)
        )
          return {
            code: 409,
            error: `Cannot change ${from} training to ${parsed.data.status}`,
          };
        if (
          parsed.data.status === "Completed" &&
          parsed.data.trainingDate > today()
        )
          return {
            code: 400,
            error: "Future training cannot be marked completed",
          };
        changes = parsed.data;
      }
      const [after] = await tx
        .update(sessions)
        .set({
          ...changes,
          version: sql`${sessions.version} + 1`,
          updatedAt: new Date(),
          updatedBy: req.user!.id,
        })
        .where(eq(sessions.id, before.id))
        .returning();
      if (after.archivedAt || after.status === "Cancelled")
        await closeTrainingRegistration(tx, after.id, req.user!.id);
      await tx.insert(audit).values({
        sessionId: before.id,
        actorId: req.user!.id,
        action: archive
          ? after.archivedAt
            ? "ARCHIVE"
            : "RESTORE"
          : statusOnly
            ? "STATUS"
            : "UPDATE",
        before,
        after,
      });
      return { code: 200, record: after };
    });
    res.status(result.code).json(result.record || { error: result.error });
  },
);
export default router;
