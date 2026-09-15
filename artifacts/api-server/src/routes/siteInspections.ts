import { Router, type IRouter } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { eq, inArray, asc } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  inspectionScheduleTable,
  insertInspectionScheduleSchema,
  siteInspectionItemsTable,
  siteInspectionFindingsTable,
  siteInspectionFindingPhotosTable,
  SITE_FINDING_STATUSES,
  SITE_PHOTO_KINDS,
} from "@workspace/db";
import { requireOperationOrSuperAdmin } from "../middlewares/auth";
import { uploadDir } from "../lib/paths";

const UPLOADS_DIR = uploadDir("uploads-site-inspection");

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  },
});

const MAX_FILE_SIZE = 5 * 1024 * 1024;
/** The form gives each half of a finding two picture slots. */
const MAX_PHOTOS_PER_KIND = 2;
const upload = multer({ storage, limits: { fileSize: MAX_FILE_SIZE } });

function handleUpload(req: any, res: any, next: any) {
  upload.array("files")(req, res, (err: any) => {
    if (err) {
      if (err.code === "LIMIT_FILE_SIZE") {
        res.status(400).json({ error: "Each picture must be 5MB or smaller" });
        return;
      }
      res.status(400).json({ error: err.message || "Upload failed" });
      return;
    }
    next();
  });
}

const router: IRouter = Router();

router.use("/hse/inspections", requireOperationOrSuperAdmin);

const siteFormSchema = z.object({
  inspectionDate: z.string().min(1),
  inspectionTime: z.string().optional().nullable(),
  location: z.string().optional().nullable(),
  ledBy: z.string().optional().nullable(),
  preparedBy: z.string().optional().nullable(),
  items: z.array(
    z.object({
      itemKey: z.string().min(1),
      compliance: z.enum(["yes", "no", "na"]),
      remark: z.string().optional().nullable(),
    }),
  ),
  findings: z.array(
    z.object({
      location: z.string().optional().nullable(),
      findingDate: z.string().optional().nullable(),
      finding: z.string().min(1, "Each finding needs a description"),
      issuedBy: z.string().optional().nullable(),
      correctiveAction: z.string().optional().nullable(),
      actionParty: z.string().optional().nullable(),
      status: z.enum(SITE_FINDING_STATUSES),
    }),
  ),
});

/**
 * Creates a site inspection whole: the inspection_schedule row, the worksite
 * checklist, and every audit finding raised during the visit.
 *
 * Work activity, finding summary and pass/fail are derived here rather than
 * typed — as with the PPE form, they restate the checklist, and deriving them
 * keeps the register's result column honest.
 *
 * Pictures are uploaded afterwards against the returned finding ids: they are
 * binary and optional, so bundling them here would mean multipart-encoding
 * the whole form.
 */
router.post("/hse/inspections/site", async (req, res): Promise<void> => {
  const parsed = siteFormSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.errors.map((e) => e.message).join("; ") });
    return;
  }
  const form = parsed.data;

  const nonCompliant = form.items.filter((i) => i.compliance === "no").length;
  const openFindings = form.findings.filter((f) => f.status === "open").length;

  const inspectionValues = {
    contractId: null,
    inspectionDate: form.inspectionDate,
    inspectionTime: form.inspectionTime ?? null,
    inspectionType: "Site Inspection",
    type: "routine",
    workActivity: "Site Inspection",
    location: form.location ?? null,
    ledBy: form.ledBy ?? null,
    inspectedBy: form.ledBy ?? null,
    preparedBy: form.preparedBy ?? null,
    finding:
      nonCompliant === 0 && form.findings.length === 0
        ? `No non-compliance. ${form.items.length} items checked.`
        : `${nonCompliant} non-compliance${nonCompliant === 1 ? "" : "s"} out of ${form.items.length} items checked; ${form.findings.length} audit finding${form.findings.length === 1 ? "" : "s"} raised.`,
    // A finding already closed on the form is not an outstanding issue, so a
    // visit whose findings were all resolved on the spot still passes.
    result: nonCompliant === 0 && openFindings === 0 ? "pass" : "fail",
  };

  const validated = insertInspectionScheduleSchema.safeParse(inspectionValues);
  if (!validated.success) {
    res.status(400).json({ error: validated.error.message });
    return;
  }

  const [inspection] = await db
    .insert(inspectionScheduleTable)
    .values({
      ...validated.data,
      caseStatus: validated.data.result === "pass" ? null : "open",
    })
    .returning();

  if (form.items.length > 0) {
    await db.insert(siteInspectionItemsTable).values(
      form.items.map((i) => ({
        inspectionId: inspection.id,
        itemKey: i.itemKey,
        compliance: i.compliance,
        remark: i.remark?.trim() || null,
      })),
    );
  }

  const findings = form.findings.length
    ? await db
        .insert(siteInspectionFindingsTable)
        .values(
          form.findings.map((f, index) => ({
            inspectionId: inspection.id,
            sortOrder: index,
            location: f.location?.trim() || null,
            findingDate: f.findingDate || null,
            finding: f.finding,
            issuedBy: f.issuedBy?.trim() || null,
            correctiveAction: f.correctiveAction?.trim() || null,
            actionParty: f.actionParty?.trim() || null,
            status: f.status,
          })),
        )
        .returning()
    : [];

  res.status(201).json({ ...inspection, findings });
});

/** Checklist and findings for one inspection, for reading a saved form back. */
router.get("/hse/inspections/:id/site", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [items, findings] = await Promise.all([
    db
      .select()
      .from(siteInspectionItemsTable)
      .where(eq(siteInspectionItemsTable.inspectionId, id)),
    db
      .select()
      .from(siteInspectionFindingsTable)
      .where(eq(siteInspectionFindingsTable.inspectionId, id))
      .orderBy(asc(siteInspectionFindingsTable.sortOrder)),
  ]);

  const photos = findings.length
    ? await db
        .select()
        .from(siteInspectionFindingPhotosTable)
        .where(
          inArray(
            siteInspectionFindingPhotosTable.findingId,
            findings.map((f) => f.id),
          ),
        )
    : [];

  res.json({
    items,
    findings: findings.map((f) => ({
      ...f,
      photos: photos.filter((p) => p.findingId === f.id),
    })),
  });
});

/**
 * Attaches pictures to one half of a finding. The limit is checked against
 * what is already stored, not just this request, so uploading one at a time
 * cannot get past it.
 */
router.post(
  "/hse/inspections/site-findings/:findingId/photos",
  handleUpload,
  async (req, res): Promise<void> => {
    const findingId = Number(req.params.findingId);
    if (!Number.isInteger(findingId)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const kind = String(req.query.kind ?? "finding");
    if (!(SITE_PHOTO_KINDS as readonly string[]).includes(kind)) {
      res.status(400).json({ error: "kind must be 'finding' or 'corrective'" });
      return;
    }
    const files = (req.files as Express.Multer.File[]) ?? [];
    if (files.length === 0) {
      res.status(400).json({ error: "No files uploaded" });
      return;
    }

    const [finding] = await db
      .select({ id: siteInspectionFindingsTable.id })
      .from(siteInspectionFindingsTable)
      .where(eq(siteInspectionFindingsTable.id, findingId));
    if (!finding) {
      res.status(404).json({ error: "Finding not found" });
      return;
    }

    const existing = await db
      .select({ id: siteInspectionFindingPhotosTable.id, kind: siteInspectionFindingPhotosTable.kind })
      .from(siteInspectionFindingPhotosTable)
      .where(eq(siteInspectionFindingPhotosTable.findingId, findingId));
    const room = MAX_PHOTOS_PER_KIND - existing.filter((p) => p.kind === kind).length;
    if (files.length > room) {
      res.status(400).json({
        error:
          room <= 0
            ? `This finding already has the maximum of ${MAX_PHOTOS_PER_KIND} pictures here.`
            : `Only ${room} more picture can be added — the maximum is ${MAX_PHOTOS_PER_KIND}.`,
      });
      return;
    }

    const rows = await db
      .insert(siteInspectionFindingPhotosTable)
      .values(
        files.map((f) => ({
          findingId,
          kind,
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

router.get(
  "/hse/inspections/site-photos/:photoId/file",
  async (req, res): Promise<void> => {
    const photoId = Number(req.params.photoId);
    if (!Number.isInteger(photoId)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [row] = await db
      .select()
      .from(siteInspectionFindingPhotosTable)
      .where(eq(siteInspectionFindingPhotosTable.id, photoId));
    if (!row) {
      res.status(404).json({ error: "Picture not found" });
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

export default router;
