import { Router, type IRouter, type Response } from "express";
import { eq, desc, sql, isNull, isNotNull } from "drizzle-orm";
import { db, hseManpowerTable, insertHseManpowerSchema } from "@workspace/db";
import {
  requireOperationOrSuperAdmin,
  requireHseSuperAdmin,
} from "../middlewares/auth";
import { logger } from "../lib/logger";

const router: IRouter = Router();

router.use("/hse/manpower", requireOperationOrSuperAdmin);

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

/** Verify the hse_manpower table exists; return a graceful 503 if not. */
async function ensureTable(res: Response): Promise<boolean> {
  try {
    await db.execute(sql`SELECT 1 FROM hse_manpower LIMIT 1`);
    return true;
  } catch (err: any) {
    if (err?.code === "42P01") { // relation does not exist
      logger.warn("hse_manpower table missing — schema not yet applied to this database");
      res.status(503).json({ error: "HSE module not ready. Please re-publish the app." });
      return false;
    }
    throw err;
  }
}

// The roster means the *active* roster: archived people are excluded unless
// asked for by name, so nothing that stopped being the user's concern can
// quietly go on counting towards readiness.
router.get("/hse/manpower", async (req, res): Promise<void> => {
  if (!(await ensureTable(res))) return;
  const archived = String(req.query.archived ?? "");
  const scope =
    archived === "1" || archived === "true"
      ? isNotNull(hseManpowerTable.archivedAt)
      : archived === "all"
        ? undefined
        : isNull(hseManpowerTable.archivedAt);
  const rows = await db
    .select()
    .from(hseManpowerTable)
    .where(scope)
    .orderBy(desc(hseManpowerTable.createdAt));
  res.json(rows.map(withPimsValidity));
});

router.get("/hse/manpower/:id", async (req, res): Promise<void> => {
  if (!(await ensureTable(res))) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [row] = await db.select().from(hseManpowerTable).where(eq(hseManpowerTable.id, id));
  if (!row) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  res.json(withPimsValidity(row));
});

router.post("/hse/manpower", async (req, res): Promise<void> => {
  if (!(await ensureTable(res))) return;
  const parsed = insertHseManpowerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [created] = await db.insert(hseManpowerTable).values(parsed.data).returning();
  res.status(201).json(withPimsValidity(created));
});

router.patch("/hse/manpower/:id", async (req, res): Promise<void> => {
  if (!(await ensureTable(res))) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }

  const [existing] = await db.select().from(hseManpowerTable).where(eq(hseManpowerTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Record not found" });
    return;
  }

  const merged = { ...existing, ...req.body };
  const parsed = insertHseManpowerSchema.safeParse(merged);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const [updated] = await db
    .update(hseManpowerTable)
    .set(parsed.data)
    .where(eq(hseManpowerTable.id, id))
    .returning();
  res.json(withPimsValidity(updated));
});

/**
 * Archive and unarchive. These are the only writers of `archivedAt` — the
 * insert schema omits it — so a create or update body can never flip a
 * record out of the roster as a side effect.
 */
async function setArchived(req: any, res: Response, value: Date | null): Promise<void> {
  if (!(await ensureTable(res))) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [updated] = await db
    .update(hseManpowerTable)
    .set({ archivedAt: value })
    .where(eq(hseManpowerTable.id, id))
    .returning();
  if (!updated) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  res.json(withPimsValidity(updated));
}

router.post("/hse/manpower/:id/archive", (req, res) => setArchived(req, res, new Date()));
router.post("/hse/manpower/:id/unarchive", (req, res) => setArchived(req, res, null));

/**
 * Permanent removal, and the only way a manpower record ever leaves the
 * database.
 *
 * Two gates, both deliberate. Only an HSE super admin may call it, because
 * this destroys the person's certificate history rather than hiding it — the
 * same line `canDeleteHseRecord` draws everywhere else in the module. And the
 * record must already be archived, so removal is always the second decision
 * about someone rather than the first: archive takes them off the roster
 * reversibly, and only from there can they be deleted outright.
 */
router.delete(
  "/hse/manpower/:id",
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
      .from(hseManpowerTable)
      .where(eq(hseManpowerTable.id, id));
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
    await db.delete(hseManpowerTable).where(eq(hseManpowerTable.id, id));
    res.status(204).end();
  },
);

export default router;
