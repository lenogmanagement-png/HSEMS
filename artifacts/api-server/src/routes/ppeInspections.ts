import { Router, type IRouter } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  pool,
  inspectionScheduleTable,
  insertInspectionScheduleSchema,
  ppeInspectionManpowerTable,
  ppeInspectionItemsTable,
  PPE_COMPLIANCE,
  openActionItemsTable,
} from "@workspace/db";
import { requireOperationOrSuperAdmin } from "../middlewares/auth";
import { uploadDir } from "../lib/paths";
import { readPpeChecklist } from "../lib/inspection-checklist-reader";
import { logger } from "../lib/logger";
import { PPE_EVALUATION_VERSION, summarizePpeInspection, requiresPpeRemark, PPE_REQUIRED_REMARK_MESSAGE } from "@workspace/db/ppe-evaluation";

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
  submissionId: z.string().uuid().optional(),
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
          }).superRefine((item, ctx) => {
            if (requiresPpeRemark(item.itemKey, item.compliance) && !item.remark?.trim()) {
              ctx.addIssue({ code: "custom", path: ["remark"], message: `${item.itemKey}: ${PPE_REQUIRED_REMARK_MESSAGE}` });
            }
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
    res.status(400).json({
      error: parsed.error.errors.map((e) => e.message).join("; "),
      issues: parsed.error.errors.map(({ path, message }) => ({ path, message })),
    });
    return;
  }
  const form = parsed.data;
  const { submissionId, ...answers } = form;
  const payloadHash = createHash("sha256").update(JSON.stringify(answers)).digest("hex");
  const actorId = req.user!.id;

  const assessment = summarizePpeInspection(form.manpower);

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
    finding: assessment.finding,
    result: assessment.result,
  };

  const validated = insertInspectionScheduleSchema.safeParse(inspectionValues);
  if (!validated.success) {
    res.status(400).json({ error: validated.error.message });
    return;
  }

  try {
    // Fail before allocating a reference/parent row if the deployed schema is
    // behind the code. Never silently save new answers under legacy semantics.
    const readiness = await pool.query(`
      SELECT EXISTS (
        SELECT 1 FROM pg_attribute a
        LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
        WHERE a.attrelid=to_regclass('ppe_inspection_items')
          AND a.attname='evaluation_version' AND NOT a.attisdropped
          AND a.atttypid='integer'::regtype AND NOT a.attnotnull AND d.oid IS NULL
      ) AS evaluation_ready, to_regclass('ppe_inspection_submissions') IS NOT NULL AS retry_ready
    `);
    if (!readiness.rows[0].evaluation_ready || (submissionId && !readiness.rows[0].retry_ready)) {
      res.status(503).json({
        code: "PPE_SCHEMA_NOT_READY",
        error: "PPE database setup is incomplete. An administrator must apply the PPE migrations to this server's database. Your answers and remarks remain in the form; retry after setup is corrected.",
      });
      return;
    }

  // Metadata, retry receipt and every child write commit or roll back together.
  const saved = await db.transaction(async (tx) => {
    if (submissionId) {
      // Serialize same-key requests across server instances, including requests
      // arriving before the first one commits. The durable receipt survives a
      // process restart or a lost HTTP response.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${actorId}:${submissionId}`}, 0))`);
      const receipt = await tx.execute(sql`
        SELECT payload_hash, inspection_id FROM ppe_inspection_submissions
        WHERE actor_id=${actorId} AND submission_id=${submissionId}::uuid
      `);
      const previous = receipt.rows[0];
      if (previous) {
        if (previous.payload_hash !== payloadHash) {
          return { conflict: Number(previous.inspection_id) };
        }
        const [inspection] = await tx.select().from(inspectionScheduleTable)
          .where(eq(inspectionScheduleTable.id, Number(previous.inspection_id)));
        return { ...inspection, manpower: await readPpeChecklist(pool, inspection.id) };
      }
    }
    const [inspection] = await tx
      .insert(inspectionScheduleTable)
      .values({ ...validated.data, caseStatus: assessment.caseStatus })
      .returning();

    // Written per person so each one's answers are inserted together and the
    // returned ids line up with the order the client submitted.
    const savedManpower = [];
    for (const [index, person] of form.manpower.entries()) {
      const [row] = await tx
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
        ? await tx
            .insert(ppeInspectionItemsTable)
            .values(
              person.items.map((i) => ({
                manpowerId: row.id,
                itemKey: i.itemKey,
                compliance: i.compliance,
                evaluationVersion: PPE_EVALUATION_VERSION,
                remark: i.remark?.trim() || null,
              })),
            )
            .returning()
        : [];

      savedManpower.push({ ...row, items });
    }

    // Match the existing failed-inspection corrective-action workflow. Commit
    // the linked action with the checklist so neither can be left orphaned.
    if (assessment.result === "fail") {
      await tx.insert(openActionItemsTable).values({
        sourceType: "inspection",
        sourceInspectionId: inspection.id,
        title: "Inspection failed — PPE Inspection",
        description: inspection.finding,
      });
    }

    if (submissionId) {
      await tx.execute(sql`
        INSERT INTO ppe_inspection_submissions(actor_id, submission_id, payload_hash, inspection_id)
        VALUES (${actorId}, ${submissionId}::uuid, ${payloadHash}, ${inspection.id})
      `);
    }
    return { ...inspection, manpower: savedManpower };
  });
  if ("conflict" in saved) {
    res.status(409).json({
      code: "PPE_SUBMISSION_ALREADY_SAVED",
      inspectionId: saved.conflict,
      error: `This form was already saved as inspection ${saved.conflict} with different answers. View it in the register before starting another inspection.`,
    });
    return;
  }
  res.status(201).json(saved);
  } catch (error) {
    const cause = error instanceof Error && error.cause ? error.cause : error;
    const code = typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : "unknown";
    // Log the code, not the failed query/params containing manpower/remarks.
    logger.error({ code }, "PPE save could not be confirmed");
    res.status(500).json({
      code: "PPE_SAVE_UNCONFIRMED",
      error: submissionId
        ? "Unable to confirm the PPE save. Your answers and remarks remain in the form. Retry Complete form; the same submission ID prevents duplicate inspections."
        : "Unable to confirm the PPE save. Your answers and remarks remain in the form. Check the register before retrying to avoid a duplicate inspection.",
    });
  }
});

/** Full checklist for one inspection, for reading a saved form back. */
router.get("/hse/inspections/:id/ppe", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  res.json(await readPpeChecklist(pool, id));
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
