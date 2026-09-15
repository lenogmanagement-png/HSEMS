import { Router, type IRouter } from "express";
import { eq, desc } from "drizzle-orm";
import {
  db,
  hseAwarenessProgramsTable,
  insertHseAwarenessProgramSchema,
} from "@workspace/db";
import {
  requireOperationOrSuperAdmin,
  requireHseSuperAdmin,
} from "../middlewares/auth";

const router: IRouter = Router();

router.use("/hse/awareness-programs", requireOperationOrSuperAdmin);

router.get("/hse/awareness-programs", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(hseAwarenessProgramsTable)
    .orderBy(desc(hseAwarenessProgramsTable.programDate));
  res.json(rows);
});

// numeric columns want strings on the way in; the insert schema coerces the
// incoming values to numbers for validation, so convert back before writing.
function toRow(data: Record<string, unknown>) {
  return {
    ...data,
    budgetValue: data.budgetValue == null ? null : String(data.budgetValue),
  };
}

router.post("/hse/awareness-programs", async (req, res): Promise<void> => {
  const parsed = insertHseAwarenessProgramSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [created] = await db
    .insert(hseAwarenessProgramsTable)
    .values(toRow(parsed.data) as any)
    .returning();
  res.status(201).json(created);
});

router.patch("/hse/awareness-programs/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hseAwarenessProgramsTable)
    .where(eq(hseAwarenessProgramsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  const merged = { ...existing, ...req.body };
  const parsed = insertHseAwarenessProgramSchema.safeParse(merged);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [updated] = await db
    .update(hseAwarenessProgramsTable)
    .set(toRow(parsed.data) as any)
    .where(eq(hseAwarenessProgramsTable.id, id))
    .returning();
  res.json(updated);
});

// Same reasoning as the UAUC register: a program summary is a record, so
// removal is for genuine mistakes only and stops at the two super admin roles.
router.delete(
  "/hse/awareness-programs/:id",
  requireHseSuperAdmin,
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [deleted] = await db
      .delete(hseAwarenessProgramsTable)
      .where(eq(hseAwarenessProgramsTable.id, id))
      .returning();
    if (!deleted) {
      res.status(404).json({ error: "Record not found" });
      return;
    }
    res.json({ ok: true });
  },
);

export default router;
