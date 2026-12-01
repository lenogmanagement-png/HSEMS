import { Router, type IRouter } from "express";
import { randomBytes, randomUUID } from "crypto";
import multer from "multer";
import { eq, desc, asc, inArray, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  hseToolboxMeetingsTable,
  hseToolboxAttendeesTable,
  hseToolboxPhotosTable,
  hseToolboxPhotoFilesTable,
  insertHseToolboxMeetingSchema,
  manualHseToolboxAttendeeSchema,
  type ManualHseToolboxAttendee,
} from "@workspace/db";
import {
  requireOperationOrSuperAdmin,
  requireHseSuperAdmin,
} from "../middlewares/auth";
import { legacyPhoto, photoMime, MAX_PHOTO_BYTES, MAX_TOOLBOX_PHOTOS } from "../lib/toolbox-photos";

const MAX_PHOTOS_PER_MEETING = MAX_TOOLBOX_PHOTOS;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES, files: MAX_PHOTOS_PER_MEETING, fields: 0 },
  fileFilter: (_req, file, cb) => {
    if (!["image/jpeg", "image/png", "image/gif", "image/webp"].includes(file.mimetype)) {
      cb(new Error("Use JPEG, PNG, GIF or WebP photographs"));
      return;
    }
    cb(null, true);
  },
});

function handleUpload(req: any, res: any, next: any) {
  upload.array("files")(req, res, (err: any) => {
    if (err) {
      if (err.code === "LIMIT_FILE_SIZE") {
        res.status(400).json({ error: "Each photo must be 10MB or smaller" });
        return;
      }
      res.status(400).json({ error: err.message || "Upload failed" });
      return;
    }
    next();
  });
}

const router: IRouter = Router();

router.use("/hse/toolbox", requireOperationOrSuperAdmin);

/**
 * A participant typed in by hand often has no NRIC to type — a paper
 * attendance sheet from before this system existed may only carry the name.
 *
 * `nric` is NOT NULL and unique per meeting, and neither can be relaxed on a
 * live database without a destructive push, so a missing NRIC is stored as an
 * unguessable placeholder and blanked again on the way out. Unguessable
 * rather than a fixed marker because the uniqueness is per meeting: a shared
 * marker would let only one nameless person per briefing.
 *
 * The mask lives in `withDetails`, which every read of an attendee goes
 * through, so nothing outside this file has to know the placeholders exist.
 */
const NO_NRIC_PREFIX = "no-nric:";
const placeholderNric = () => `${NO_NRIC_PREFIX}${randomBytes(8).toString("hex")}`;
const shownNric = (nric: string) => (nric.startsWith(NO_NRIC_PREFIX) ? "" : nric);

/**
 * Write participants entered by hand. Missing NRICs get a placeholder; a
 * repeated one corrects the earlier row rather than listing the person twice,
 * which is the same rule the QR sign-in applies to a double scan.
 */
async function insertManualAttendees(
  meetingId: number,
  attendees: ManualHseToolboxAttendee[],
) {
  const rows = attendees.map((a) => ({
    meetingId,
    name: a.name,
    nric: a.nric?.trim() || placeholderNric(),
    position: a.position?.trim() || null,
    company: a.company?.trim() || null,
    manpowerType: a.manpowerType,
  }));
  // Postgres refuses to let ON CONFLICT touch the same row twice within one
  // statement, so a duplicate NRIC inside the batch is collapsed here first —
  // last one entered wins, matching the correct-the-earlier-row rule above.
  const deduped = [...new Map(rows.map((r) => [r.nric, r])).values()];
  if (deduped.length === 0) return;
  await db
    .insert(hseToolboxAttendeesTable)
    .values(deduped)
    .onConflictDoUpdate({
      target: [
        hseToolboxAttendeesTable.meetingId,
        hseToolboxAttendeesTable.nric,
      ],
      set: {
        name: sql`excluded.name`,
        position: sql`excluded.position`,
        company: sql`excluded.company`,
        manpowerType: sql`excluded.manpower_type`,
      },
    });
}

/** Attendees and photos, attached to the meetings they belong to. */
async function withDetails<T extends { id: number }>(meetings: T[]) {
  if (meetings.length === 0) return [];
  const ids = meetings.map((m) => m.id);
  const [attendees, photos] = await Promise.all([
    db
      .select()
      .from(hseToolboxAttendeesTable)
      .where(inArray(hseToolboxAttendeesTable.meetingId, ids))
      .orderBy(asc(hseToolboxAttendeesTable.registeredAt)),
    db
      .select()
      .from(hseToolboxPhotosTable)
      .where(inArray(hseToolboxPhotosTable.meetingId, ids))
      .orderBy(asc(hseToolboxPhotosTable.id)),
  ]);
  return meetings.map((m) => ({
    ...m,
    attendees: attendees
      .filter((a) => a.meetingId === m.id)
      .map((a) => ({ ...a, nric: shownNric(a.nric) })),
    photos: photos.filter((p) => p.meetingId === m.id),
  }));
}

router.get("/hse/toolbox", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(hseToolboxMeetingsTable)
    .orderBy(desc(hseToolboxMeetingsTable.meetingDate), desc(hseToolboxMeetingsTable.id));
  res.json(await withDetails(rows));
});

router.post("/hse/toolbox", async (req, res): Promise<void> => {
  const parsed = insertHseToolboxMeetingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  // 32 hex characters of CSPRNG output — this is the whole protection on the
  // public attendance form, so it is never derived from anything guessable
  // like the meeting id or date.
  const attendanceToken = randomBytes(16).toString("hex");
  const [created] = await db
    .insert(hseToolboxMeetingsTable)
    .values({ ...parsed.data, attendanceToken })
    .returning();
  res.status(201).json({ ...created, attendees: [], photos: [] });
});

/**
 * A meeting recorded after the fact, complete with its participants.
 *
 * Separate from POST /hse/toolbox rather than an extra field on it because
 * the two are different acts: that one opens a briefing that is about to
 * happen and hands back a QR for the crew to sign in with, this one enters a
 * briefing that already happened, from paper, on behalf of people who will
 * never scan anything. Only an HSE super admin may do the second — the
 * attendance register is the evidence the briefing took place, and typing
 * names into it directly bypasses the sign-in that normally produces it.
 *
 * Attendance defaults to closed here: a meeting held last year has no crew
 * left to scan, and leaving the QR live would invite sign-ins against it.
 */
const manualMeetingSchema = insertHseToolboxMeetingSchema.extend({
  attendees: z.array(manualHseToolboxAttendeeSchema).default([]),
});

router.post(
  "/hse/toolbox/manual",
  requireHseSuperAdmin,
  async (req, res): Promise<void> => {
    const parsed = manualMeetingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const { attendees, ...meeting } = parsed.data;
    const attendanceToken = randomBytes(16).toString("hex");
    const [created] = await db
      .insert(hseToolboxMeetingsTable)
      .values({
        ...meeting,
        attendanceOpen: meeting.attendanceOpen ?? false,
        attendanceToken,
      })
      .returning();
    await insertManualAttendees(created.id, attendees);
    const [shaped] = await withDetails([created]);
    res.status(201).json(shaped);
  },
);

/**
 * Add participants to a meeting that already exists — the paper sheet handed
 * in after the QR was closed, or the person whose phone would not scan.
 * Restricted to HSE super admins for the same reason the manual create is.
 */
router.post(
  "/hse/toolbox/:id/attendees",
  requireHseSuperAdmin,
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [meeting] = await db
      .select()
      .from(hseToolboxMeetingsTable)
      .where(eq(hseToolboxMeetingsTable.id, id));
    if (!meeting) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }
    // Accepts one person or a list — the detail view adds them one at a time,
    // the backfill dialog sends the whole sheet.
    const body = Array.isArray(req.body?.attendees)
      ? req.body.attendees
      : [req.body];
    const parsed = z.array(manualHseToolboxAttendeeSchema).min(1).safeParse(body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    await insertManualAttendees(id, parsed.data);
    const [shaped] = await withDetails([meeting]);
    res.status(201).json(shaped);
  },
);

router.patch("/hse/toolbox/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hseToolboxMeetingsTable)
    .where(eq(hseToolboxMeetingsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Meeting not found" });
    return;
  }
  // Merge before validating so a partial PATCH still satisfies the full-record
  // schema — same convention as the rest of the API.
  const merged = { ...existing, ...req.body };
  const parsed = insertHseToolboxMeetingSchema.safeParse(merged);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  // refNo is server-managed: it has its own endpoint below, so the edit form
  // cannot change the number printed on a controlled document.
  const [updated] = await db
    .update(hseToolboxMeetingsTable)
    .set({ ...parsed.data, refNo: existing.refNo })
    .where(eq(hseToolboxMeetingsTable.id, id))
    .returning();
  const [shaped] = await withDetails([updated]);
  res.json(shaped);
});

router.delete("/hse/toolbox/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [deleted] = await db
    .delete(hseToolboxMeetingsTable)
    .where(eq(hseToolboxMeetingsTable.id, id))
    .returning();
  if (!deleted) {
    res.status(404).json({ error: "Meeting not found" });
    return;
  }
  // Attendees and photo rows cascade. The image files are deliberately left
  // on disk, same as the other attachment modules here.
  res.json({ ok: true });
});

/** Remove someone signed in by mistake, or a duplicate under a typo'd NRIC. */
router.delete("/hse/toolbox/attendees/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [deleted] = await db
    .delete(hseToolboxAttendeesTable)
    .where(eq(hseToolboxAttendeesTable.id, id))
    .returning();
  if (!deleted) {
    res.status(404).json({ error: "Attendee not found" });
    return;
  }
  res.json({ ok: true });
});

router.post(
  "/hse/toolbox/:id/photos",
  handleUpload,
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [meeting] = await db
      .select()
      .from(hseToolboxMeetingsTable)
      .where(eq(hseToolboxMeetingsTable.id, id));
    if (!meeting) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }
    const files = (req.files as Express.Multer.File[]) ?? [];
    if (files.length === 0) {
      res.status(400).json({ error: "No files uploaded" });
      return;
    }

    if (files.some(f => photoMime(f.buffer) !== f.mimetype)) {
      res.status(400).json({ error: "Invalid photograph. Use JPEG, PNG, GIF or WebP image files." });
      return;
    }
    // Lock the parent so simultaneous requests cannot exceed three photos.
    const rows = await db.transaction(async tx => {
      const [parent] = await tx.select({ id: hseToolboxMeetingsTable.id }).from(hseToolboxMeetingsTable)
        .where(eq(hseToolboxMeetingsTable.id, id)).for("update");
      if (!parent) return null;
      const existing = await tx.select({ id: hseToolboxPhotosTable.id }).from(hseToolboxPhotosTable)
        .where(eq(hseToolboxPhotosTable.meetingId, id));
      if (existing.length + files.length > MAX_PHOTOS_PER_MEETING) return [];
      const saved = [];
      for (const file of files) {
        const [photo] = await tx.insert(hseToolboxPhotosTable).values({
          meetingId: id, fileName: randomUUID(), originalName: file.originalname,
          mimeType: photoMime(file.buffer), fileSize: file.size,
        }).returning();
        await tx.insert(hseToolboxPhotoFilesTable).values({ photoId: photo.id, content: file.buffer });
        saved.push(photo);
      }
      return saved;
    });
    if (!rows) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }
    if (!rows.length) {
      res.status(400).json({ error: `A meeting can have a maximum of ${MAX_PHOTOS_PER_MEETING} photos. Remove one first.` });
      return;
    }
    res.status(201).json(rows);
  },
);

router.delete("/hse/toolbox/photos/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [deleted] = await db
    .delete(hseToolboxPhotosTable)
    .where(eq(hseToolboxPhotosTable.id, id))
    .returning();
  if (!deleted) {
    res.status(404).json({ error: "Photo not found" });
    return;
  }
  res.json({ ok: true });
});

router.get("/hse/toolbox/photos/:id/file", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [row] = await db
    .select()
    .from(hseToolboxPhotosTable)
    .where(eq(hseToolboxPhotosTable.id, id));
  if (!row) {
    res.status(404).json({ error: "Photo not found" });
    return;
  }
  res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" });
  const [stored] = await db.select().from(hseToolboxPhotoFilesTable)
    .where(eq(hseToolboxPhotoFilesTable.photoId, id));
  const bytes = stored?.content ?? await legacyPhoto(row.fileName);
  if (!bytes) {
    res.status(404).json({ error: "Photograph unavailable: the original file is missing from storage. The historical attachment record has been preserved." });
    return;
  }
  const mime = photoMime(bytes);
  if (!mime) {
    res.status(422).json({ error: "Photograph unavailable: the stored file is not a supported image." });
    return;
  }
  // Recover surviving files on read too, without replacing existing content.
  if (!stored) await db.insert(hseToolboxPhotoFilesTable).values({ photoId: id, content: bytes }).onConflictDoNothing();
  res.type(mime).send(bytes);
});

/** Same rules as the inspection reference number — see that route. */
router.patch(
  "/hse/toolbox/:id/ref-no",
  requireHseSuperAdmin,
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const refNo = typeof req.body?.refNo === "string" ? req.body.refNo.trim() : "";
    const [updated] = await db
      .update(hseToolboxMeetingsTable)
      .set({ refNo: refNo || null })
      .where(eq(hseToolboxMeetingsTable.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }
    res.json(updated);
  },
);

export default router;
