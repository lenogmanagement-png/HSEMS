import { Router, type IRouter } from "express";
import { eq, asc, count } from "drizzle-orm";
import {
  db,
  hseLocationsTable,
  hseProjectsTable,
  safeManhoursProjectsTable,
  insertHseLocationSchema,
  insertHseProjectSchema,
} from "@workspace/db";
import { requireOperationOrSuperAdmin } from "../middlewares/auth";

const router: IRouter = Router();

router.use("/hse/locations", requireOperationOrSuperAdmin);
router.use("/hse/projects", requireOperationOrSuperAdmin);

router.get("/hse/locations", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(hseLocationsTable)
    .orderBy(asc(hseLocationsTable.sortOrder), asc(hseLocationsTable.name));
  res.json(rows);
});

router.post("/hse/locations", async (req, res): Promise<void> => {
  const parsed = insertHseLocationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const [created] = await db
      .insert(hseLocationsTable)
      .values(parsed.data)
      .returning();
    res.status(201).json(created);
  } catch (err: any) {
    if (err?.cause?.code === "23505" || err?.code === "23505") {
      res.status(409).json({ error: "A location with that name already exists." });
      return;
    }
    throw err;
  }
});

router.patch("/hse/locations/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hseLocationsTable)
    .where(eq(hseLocationsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Location not found" });
    return;
  }
  const parsed = insertHseLocationSchema.safeParse({ ...existing, ...req.body });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [updated] = await db
    .update(hseLocationsTable)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(hseLocationsTable.id, id))
    .returning();
  res.json(updated);
});

/**
 * Retiring a site.
 *
 * Refused while anything still points at it. Deleting would cascade its
 * projects away and quietly detach every contract sitting on that site,
 * which is a reporting change disguised as a tidy-up — the register carries
 * an `active` flag for the "we do not work there any more" case, and that is
 * what a retired site should get instead.
 */
router.delete("/hse/locations/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [attached] = await db
    .select({ n: count() })
    .from(safeManhoursProjectsTable)
    .where(eq(safeManhoursProjectsTable.locationId, id));
  const [projects] = await db
    .select({ n: count() })
    .from(hseProjectsTable)
    .where(eq(hseProjectsTable.locationId, id));
  const inUse = (attached?.n ?? 0) + (projects?.n ?? 0);
  if (inUse > 0) {
    res.status(409).json({
      error: `This site is attached to ${inUse} record${inUse === 1 ? "" : "s"}. Detach them first, or mark the site inactive instead of deleting it.`,
    });
    return;
  }
  const [deleted] = await db
    .delete(hseLocationsTable)
    .where(eq(hseLocationsTable.id, id))
    .returning();
  if (!deleted) {
    res.status(404).json({ error: "Location not found" });
    return;
  }
  res.json({ ok: true });
});

/**
 * Projects, optionally narrowed to one site. The dashboard's project filter
 * only offers the projects belonging to the selected location, so it always
 * calls this with `locationId` set.
 */
router.get("/hse/projects", async (req, res): Promise<void> => {
  const locationId = Number(req.query["locationId"]);
  const q = db
    .select()
    .from(hseProjectsTable)
    .orderBy(asc(hseProjectsTable.name));
  const rows = Number.isInteger(locationId)
    ? await q.where(eq(hseProjectsTable.locationId, locationId))
    : await q;
  res.json(rows);
});

router.post("/hse/projects", async (req, res): Promise<void> => {
  const parsed = insertHseProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [created] = await db
    .insert(hseProjectsTable)
    .values(parsed.data)
    .returning();
  res.status(201).json(created);
});

export default router;
