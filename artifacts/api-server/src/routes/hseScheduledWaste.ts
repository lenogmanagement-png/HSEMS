import { Router, type IRouter } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { eq, desc, asc, inArray } from "drizzle-orm";
import {
  db,
  hseScheduledWasteTable,
  hseScheduledWastePhotosTable,
  insertHseScheduledWasteSchema,
} from "@workspace/db";
import {
  requireOperationOrSuperAdmin,
  requireHseSuperAdmin,
} from "../middlewares/auth";
import { uploadDir } from "../lib/paths";

/**
 * Scheduled waste disposal records.
 *
 * Deliberately built to the same shape as `hseToolbox.ts` — same upload
 * handling, same photo endpoints, same reference-number override behind the
 * HSE super admin gate — because it is the same kind of thing: a controlled
 * site form with evidence photographs attached. Anyone who has worked on the
 * toolbox module should find nothing surprising here.
 */

const UPLOADS_DIR = uploadDir("uploads-scheduled-waste");

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  },
});

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
/** The printed form has room for two rows of three photographs. */
const MAX_PHOTOS_PER_RECORD = 6;
const upload = multer({ storage, limits: { fileSize: MAX_FILE_SIZE } });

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

router.use("/hse/scheduled-waste", requireOperationOrSuperAdmin);

/** Photos, attached to the records they belong to. */
async function withPhotos<T extends { id: number }>(rows: T[]) {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const photos = await db
    .select()
    .from(hseScheduledWastePhotosTable)
    .where(inArray(hseScheduledWastePhotosTable.wasteId, ids))
    .orderBy(asc(hseScheduledWastePhotosTable.id));
  return rows.map((r) => ({
    ...r,
    photos: photos.filter((p) => p.wasteId === r.id),
  }));
}

router.get("/hse/scheduled-waste", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(hseScheduledWasteTable)
    .orderBy(
      desc(hseScheduledWasteTable.disposalDate),
      desc(hseScheduledWasteTable.id),
    );
  res.json(await withPhotos(rows));
});

router.post("/hse/scheduled-waste", async (req, res): Promise<void> => {
  const parsed = insertHseScheduledWasteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [created] = await db
    .insert(hseScheduledWasteTable)
    // `refNo` is stripped on create: the derived reference is the default and
    // only an HSE super admin may override it, through its own endpoint.
    .values({ ...parsed.data, refNo: null })
    .returning();
  res.status(201).json({ ...created, photos: [] });
});

router.patch("/hse/scheduled-waste/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hseScheduledWasteTable)
    .where(eq(hseScheduledWasteTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  // Merge before validating so a partial PATCH still satisfies the full-record
  // schema — same convention as the rest of the API.
  const merged = { ...existing, ...req.body };
  const parsed = insertHseScheduledWasteSchema.safeParse(merged);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [updated] = await db
    .update(hseScheduledWasteTable)
    // Both server-managed: the edit form cannot change the number printed on a
    // controlled document, nor claim a signature.
    .set({ ...parsed.data, refNo: existing.refNo })
    .where(eq(hseScheduledWasteTable.id, id))
    .returning();
  const [shaped] = await withPhotos([updated]);
  res.json(shaped);
});

router.delete("/hse/scheduled-waste/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [deleted] = await db
    .delete(hseScheduledWasteTable)
    .where(eq(hseScheduledWasteTable.id, id))
    .returning();
  if (!deleted) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  // Photo rows cascade. The image files are deliberately left on disk, same as
  // the other attachment modules here.
  res.json({ ok: true });
});

/* ── Signature assignment ─────────────────────────────────────────────── */

/**
 * Sign the record as the signed-in user.
 *
 * The name and position are snapshotted from the session rather than joined
 * live, so a signed form keeps saying what it said when it was signed — the
 * same rule the Job Completion Ticket follows. The signature *image* is not
 * copied: it is served from `/api/signatures/user/:id/file`, so replacing your
 * signature updates it everywhere, which is the behaviour people expect when
 * they re-upload a better scan.
 *
 * Signing is not restricted beyond the module gate. Assigning a signature is
 * the ordinary act of completing this form, and the row records exactly who
 * did it.
 */
router.post("/hse/scheduled-waste/:id/sign", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const user = req.user!;
  const [updated] = await db
    .update(hseScheduledWasteTable)
    .set({
      signedByUserId: user.id,
      signedByName: `${user.firstName} ${user.lastName}`.trim(),
      signedByPosition: user.position ?? null,
      signedAt: new Date(),
    })
    .where(eq(hseScheduledWasteTable.id, id))
    .returning();
  if (!updated) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  const [shaped] = await withPhotos([updated]);
  res.json(shaped);
});

/** Withdraw a signature — signed in error, or the record has since changed. */
router.delete("/hse/scheduled-waste/:id/sign", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hseScheduledWasteTable)
    .where(eq(hseScheduledWasteTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  // Your own signature, or an HSE super admin clearing someone else's. Anyone
  // else removing a signature would be editing a record of who approved what.
  const user = req.user!;
  const isOwn = existing.signedByUserId === user.id;
  const isHseSuperAdmin =
    user.role === "super_admin" || user.role === "hse_super_admin";
  if (!isOwn && !isHseSuperAdmin) {
    res.status(403).json({
      error:
        "Only the person who signed, or an HSE super admin, can remove a signature.",
    });
    return;
  }
  const [updated] = await db
    .update(hseScheduledWasteTable)
    .set({
      signedByUserId: null,
      signedByName: null,
      signedByPosition: null,
      signedAt: null,
    })
    .where(eq(hseScheduledWasteTable.id, id))
    .returning();
  const [shaped] = await withPhotos([updated]);
  res.json(shaped);
});

/* ── Photographs ──────────────────────────────────────────────────────── */

router.post(
  "/hse/scheduled-waste/:id/photos",
  handleUpload,
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [record] = await db
      .select()
      .from(hseScheduledWasteTable)
      .where(eq(hseScheduledWasteTable.id, id));
    if (!record) {
      res.status(404).json({ error: "Record not found" });
      return;
    }
    const files = (req.files as Express.Multer.File[]) ?? [];
    if (files.length === 0) {
      res.status(400).json({ error: "No files uploaded" });
      return;
    }

    // Checked against what is already stored, not just this request, so
    // uploading one at a time cannot get past the limit.
    const existing = await db
      .select({ id: hseScheduledWastePhotosTable.id })
      .from(hseScheduledWastePhotosTable)
      .where(eq(hseScheduledWastePhotosTable.wasteId, id));
    const room = MAX_PHOTOS_PER_RECORD - existing.length;
    if (files.length > room) {
      res.status(400).json({
        error:
          room <= 0
            ? `This record already has the maximum of ${MAX_PHOTOS_PER_RECORD} photos. Remove one first.`
            : `Only ${room} more photo${room === 1 ? "" : "s"} can be added — the maximum is ${MAX_PHOTOS_PER_RECORD}.`,
      });
      return;
    }
    const rows = await db
      .insert(hseScheduledWastePhotosTable)
      .values(
        files.map((f) => ({
          wasteId: id,
          fileName: f.filename,
          originalName: f.originalname,
          mimeType: f.mimetype,
          fileSize: f.size,
        })),
      )
      .returning();
    res.status(201).json(rows);
  },
);

router.delete(
  "/hse/scheduled-waste/photos/:id",
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [deleted] = await db
      .delete(hseScheduledWastePhotosTable)
      .where(eq(hseScheduledWastePhotosTable.id, id))
      .returning();
    if (!deleted) {
      res.status(404).json({ error: "Photo not found" });
      return;
    }
    res.json({ ok: true });
  },
);

router.get(
  "/hse/scheduled-waste/photos/:id/file",
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [row] = await db
      .select()
      .from(hseScheduledWastePhotosTable)
      .where(eq(hseScheduledWastePhotosTable.id, id));
    if (!row) {
      res.status(404).json({ error: "Photo not found" });
      return;
    }
    const filePath = path.join(UPLOADS_DIR, row.fileName);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: "File missing on disk" });
      return;
    }
    if (row.mimeType) res.type(row.mimeType);
    res.sendFile(filePath);
  },
);

/** Same rules as the toolbox reference number — see that route. */
router.patch(
  "/hse/scheduled-waste/:id/ref-no",
  requireHseSuperAdmin,
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const refNo =
      typeof req.body?.refNo === "string" ? req.body.refNo.trim() : "";
    const [updated] = await db
      .update(hseScheduledWasteTable)
      .set({ refNo: refNo || null })
      .where(eq(hseScheduledWasteTable.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Record not found" });
      return;
    }
    res.json(updated);
  },
);

export default router;
