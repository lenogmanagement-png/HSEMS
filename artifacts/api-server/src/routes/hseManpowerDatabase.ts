import { Router, type IRouter, type Response } from "express";
import { eq, desc, sql, isNull, isNotNull } from "drizzle-orm";
import {
  db,
  hseManpowerDatabaseTable,
  insertHseManpowerDatabaseSchema,
} from "@workspace/db";
import {
  requireOperationOrSuperAdmin,
  requireHseSuperAdmin,
} from "../middlewares/auth";
import { logger } from "../lib/logger";

/**
 * Manpower Database — the same surface as routes/hseManpower.ts over its own
 * table. Nothing here is read by routes/hseDashboard.ts, by design: this
 * module is not linked to any dashboard.
 */
const router: IRouter = Router();

router.use("/hse/manpower-database", requireOperationOrSuperAdmin);

// PIMS validity is the earliest of these five specific dates only —
// the other five certificate dates are independent and never roll in.
const PIMS_FIELDS = ["ogspValidity", "cidbValidity", "medicalValidity", "eVettingValidity", "safetyBriefingValidity"] as const;

function withPimsValidity<T extends Record<string, unknown>>(row: T): T & { pimsValidity: string | null } {
  const dates = PIMS_FIELDS.map((f) => row[f] as string | null).filter((d): d is string => Boolean(d));
  const pimsValidity = dates.length === PIMS_FIELDS.length
    ? dates.reduce((earliest, d) => (d < earliest ? d : earliest))
    : null; // incomplete — one or more of the five required dates is missing
  return { ...row, pimsValidity };
}

/** Verify the hse_manpower_database table exists; return a graceful 503 if not. */
async function ensureTable(res: Response): Promise<boolean> {
  try {
    await db.execute(sql`SELECT 1 FROM hse_manpower_database LIMIT 1`);
    return true;
  } catch (err: any) {
    if (err?.code === "42P01") { // relation does not exist
      logger.warn("hse_manpower_database table missing — schema not yet applied to this database");
      res.status(503).json({ error: "HSE module not ready. Please re-publish the app." });
      return false;
    }
    throw err;
  }
}

// Active records only unless asked otherwise — archived people stay out of
// the list they were archived from.
router.get("/hse/manpower-database", async (req, res): Promise<void> => {
  if (!(await ensureTable(res))) return;
  const archived = String(req.query.archived ?? "");
  const scope =
    archived === "1" || archived === "true"
      ? isNotNull(hseManpowerDatabaseTable.archivedAt)
      : archived === "all"
        ? undefined
        : isNull(hseManpowerDatabaseTable.archivedAt);
  const rows = await db
    .select()
    .from(hseManpowerDatabaseTable)
    .where(scope)
    .orderBy(desc(hseManpowerDatabaseTable.createdAt));
  res.json(rows.map(withPimsValidity));
});

router.get("/hse/manpower-database/:id", async (req, res): Promise<void> => {
  if (!(await ensureTable(res))) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [row] = await db
    .select()
    .from(hseManpowerDatabaseTable)
    .where(eq(hseManpowerDatabaseTable.id, id));
  if (!row) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  res.json(withPimsValidity(row));
});

router.post("/hse/manpower-database", async (req, res): Promise<void> => {
  if (!(await ensureTable(res))) return;
  const parsed = insertHseManpowerDatabaseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [created] = await db.insert(hseManpowerDatabaseTable).values(parsed.data).returning();
  res.status(201).json(withPimsValidity(created));
});

router.patch("/hse/manpower-database/:id", async (req, res): Promise<void> => {
  if (!(await ensureTable(res))) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }

  const [existing] = await db
    .select()
    .from(hseManpowerDatabaseTable)
    .where(eq(hseManpowerDatabaseTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Record not found" });
    return;
  }

  const merged = { ...existing, ...req.body };
  const parsed = insertHseManpowerDatabaseSchema.safeParse(merged);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const [updated] = await db
    .update(hseManpowerDatabaseTable)
    .set(parsed.data)
    .where(eq(hseManpowerDatabaseTable.id, id))
    .returning();
  res.json(withPimsValidity(updated));
});

/**
 * Archive and unarchive — the only writers of `archivedAt`, so a create or
 * update body can never flip a record out of the list as a side effect.
 */
async function setArchived(req: any, res: Response, value: Date | null): Promise<void> {
  if (!(await ensureTable(res))) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [updated] = await db
    .update(hseManpowerDatabaseTable)
    .set({ archivedAt: value })
    .where(eq(hseManpowerDatabaseTable.id, id))
    .returning();
  if (!updated) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  res.json(withPimsValidity(updated));
}

router.post("/hse/manpower-database/:id/archive", (req, res) => setArchived(req, res, new Date()));
router.post("/hse/manpower-database/:id/unarchive", (req, res) => setArchived(req, res, null));

/**
 * Permanent removal, on the same two gates as the monitoring module: HSE
 * super admin only, and only for a record that is already archived — so
 * removal is always the second decision about someone, never the first.
 */
router.delete(
  "/hse/manpower-database/:id",
  requireHseSuperAdmin,
  async (req, res): Promise<void> => {
    if (!(await ensureTable(res))) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [existing] = await db
      .select()
      .from(hseManpowerDatabaseTable)
      .where(eq(hseManpowerDatabaseTable.id, id));
    if (!existing) {
      res.status(404).json({ error: "Record not found" });
      return;
    }
    if (!existing.archivedAt) {
      res.status(409).json({
        error:
          "Only archived records can be deleted. Archive this person first — that keeps their certificate history and can be undone.",
      });
      return;
    }
    await db.delete(hseManpowerDatabaseTable).where(eq(hseManpowerDatabaseTable.id, id));
    res.status(204).end();
  },
);

export default router;
