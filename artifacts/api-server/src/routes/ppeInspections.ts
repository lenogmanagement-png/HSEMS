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
  ppeInspectionManpowerTable,
  ppeInspectionItemsTable,
  PPE_COMPLIANCE,
} from "@workspace/db";
import { requireOperationOrSuperAdmin } from "../middlewares/auth";
import { uploadDir } from "../lib/paths";

const UPLOADS_DIR = uploadDir("uploads-ppe");

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  },
});

/** 5MB per snapshot, as specified for this form. */
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const upload = multer({ storage, limits: { fileSize: MAX_FILE_SIZE } });

function handleUpload(req: any, res: any, next: any) {
  upload.single("file")(req, res, (err: any) => {
    if (err) {
      if (err.code === "LIMIT_FILE_SIZE") {
        res.status(400).json({ error: "Each snapshot must be 5MB or smaller" });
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

const ppeFormSchema = z.object({
  inspectionDate: z.string().min(1),
  inspectionTime: z.string().optional().nullable(),
  area: z.string().optional().nullable(),
  location: z.string().optional().nullable(),
  ledBy: z.string().optional().nullable(),
  manpower: z
    .array(
      z.object({
        name: z.string().min(1, "Each person needs a name"),
        nric: z.string().min(1, "Each person needs an NRIC"),
        position: z.string().optional().nullable(),
        items: z.array(
          z.object({
            itemKey: z.string().min(1),
            compliance: z.enum(PPE_COMPLIANCE),
            remark: z.string().optional().nullable(),
          }),
        ),
      }),
    )
    .min(1, "Record at least one person"),
});

/**
 * Creates a PPE inspection whole: the inspection_schedule row plus every
 * person and every answer, in one request.
 *
 * The work activity, finding and result are derived here rather than typed —
 * for a PPE inspection they are a restatement of the checklist, and deriving
 * them means the register's Pass/Fail column can never disagree with the
 * answers underneath it.
 *
 * Snapshots are uploaded afterwards against the returned item ids: they are
 * binary and only exist for the non-compliant items, so bundling them into
 * this call would mean multipart-encoding the entire form.
 */
router.post("/hse/inspections/ppe", async (req, res): Promise<void> => {
  const parsed = ppeFormSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.errors.map((e) => e.message).join("; ") });
    return;
  }
  const form = parsed.data;

  const totalItems = form.manpower.reduce((n, m) => n + m.items.length, 0);
  const nonCompliant = form.manpower.reduce(
    (n, m) => n + m.items.filter((i) => i.compliance === "no").length,
    0,
  );
  const people = form.manpower.length;

  const inspectionValues = {
    // No contract: the register records site inspections, not contract-scoped
    // ones. The column stays nullable for the rows written while it existed.
    contractId: null,
    inspectionDate: form.inspectionDate,
    inspectionTime: form.inspectionTime ?? null,
    area: form.area ?? null,
    inspectionType: "PPE Inspection",
    type: "routine",
    workActivity: "PPE Inspection",
    location: form.location ?? null,
    ledBy: form.ledBy ?? null,
    inspectedBy: form.ledBy ?? null,
    finding:
      nonCompliant === 0
        ? `No non-compliance. ${totalItems} items checked across ${people} personnel.`
        : `${nonCompliant} non-compliance${nonCompliant === 1 ? "" : "s"} out of ${totalItems} items checked across ${people} personnel.`,
    result: nonCompliant === 0 ? "pass" : "fail",
  };

  const validated = insertInspectionScheduleSchema.safeParse(inspectionValues);
  if (!validated.success) {
    res.status(400).json({ error: validated.error.message });
    return;
  }

  const [inspection] = await db
    .insert(inspectionScheduleTable)
    .values({ ...validated.data, caseStatus: nonCompliant === 0 ? null : "open" })
    .returning();

  // Written per person so each one's answers are inserted together and the
  // returned ids line up with the order the client submitted.
  const savedManpower = [];
  for (const [index, person] of form.manpower.entries()) {
    const [row] = await db
      .insert(ppeInspectionManpowerTable)
      .values({
        inspectionId: inspection.id,
        name: person.name,
        nric: person.nric,
        position: person.position?.trim() || null,
        sortOrder: index,
      })
      .returning();

    const items = person.items.length
      ? await db
          .insert(ppeInspectionItemsTable)
          .values(
            person.items.map((i) => ({
              manpowerId: row.id,
              itemKey: i.itemKey,
              compliance: i.compliance,
              remark: i.remark?.trim() || null,
            })),
          )
          .returning()
      : [];

    savedManpower.push({ ...row, items });
  }

  res.status(201).json({ ...inspection, manpower: savedManpower });
});

/** Full checklist for one inspection, for reading a saved form back. */
router.get("/hse/inspections/:id/ppe", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const people = await db
    .select()
    .from(ppeInspectionManpowerTable)
    .where(eq(ppeInspectionManpowerTable.inspectionId, id))
    .orderBy(asc(ppeInspectionManpowerTable.sortOrder));

  if (people.length === 0) {
    res.json([]);
    return;
  }
  const items = await db
    .select()
    .from(ppeInspectionItemsTable)
    .where(
      inArray(
        ppeInspectionItemsTable.manpowerId,
        people.map((p) => p.id),
      ),
    );

  res.json(
    people.map((p) => ({
      ...p,
      items: items.filter((i) => i.manpowerId === p.id),
    })),
  );
});

/**
 * Attaches the snapshot for one non-compliant item. One per item, so a second
 * upload replaces the first — the old file is deliberately left on disk rather
 * than deleted, matching how the toolbox photos behave.
 */
router.post(
  "/hse/inspections/ppe-items/:itemId/photo",
  handleUpload,
  async (req, res): Promise<void> => {
    const itemId = Number(req.params.itemId);
    if (!Number.isInteger(itemId)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const file = req.file as Express.Multer.File | undefined;
    if (!file) {
      res.status(400).json({ error: "No file uploaded" });
      return;
    }
    const [updated] = await db
      .update(ppeInspectionItemsTable)
      .set({
        photoFileName: file.filename,
        photoOriginalName: file.originalname,
        photoMimeType: file.mimetype,
        photoFileSize: file.size,
      })
      .where(eq(ppeInspectionItemsTable.id, itemId))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Checklist item not found" });
      return;
    }
    res.status(201).json(updated);
  },
);

router.get(
  "/hse/inspections/ppe-items/:itemId/photo",
  async (req, res): Promise<void> => {
    const itemId = Number(req.params.itemId);
    if (!Number.isInteger(itemId)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [row] = await db
      .select()
      .from(ppeInspectionItemsTable)
      .where(eq(ppeInspectionItemsTable.id, itemId));
    if (!row?.photoFileName) {
      res.status(404).json({ error: "No snapshot for this item" });
      return;
    }
    const filePath = path.join(UPLOADS_DIR, row.photoFileName);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: "File missing on disk" });
      return;
    }
    if (row.photoMimeType) res.type(row.photoMimeType);
    res.sendFile(filePath);
  },
);

export default router;
