import { Router, type IRouter } from "express";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import {
  db,
  safeManhoursProjectsTable,
  safeManhoursTable,
  insertExternalProjectSchema,
} from "@workspace/db";
import {
  requireOperationOrSuperAdmin,
  canDeleteHseRecord,
} from "../middlewares/auth";

/**
 * External Project Register — HSE's own list of projects that have no Contract
 * Management record, and which stand in for a master contract everywhere
 * inside HSE (the Safe Manhours grid, Manpower Entry Monitoring's contract
 * picker).
 *
 * Rows live in `safe_manhours_projects` with a null `contractId` — see that
 * schema for why the register shares the grid's table rather than owning one.
 * Every read and write here filters on that null: a row that annotates a
 * Contract Management contract is not a register entry and must never be
 * editable, or renamable, through this module.
 */
const router: IRouter = Router();

router.use("/hse/external-projects", requireOperationOrSuperAdmin);

/**
 * Reading is open to the whole module. The register is reference data —
 * Manpower Entry Monitoring and Safe Manhours are unusable without it — and
 * restricting the list would only mean an empty contract picker for everyone
 * but two people.
 */
const isRegisterEntry = isNull(safeManhoursProjectsTable.contractId);

/**
 * The register is what identifies a project, so only an HSE super admin may
 * change it. Deliberately its own gate rather than `requireHseSuperAdmin`,
 * whose message speaks about deleting HSE records.
 */
function mayEditRegister(req: any, res: any): boolean {
  if (!canDeleteHseRecord(req.user!)) {
    res.status(403).json({
      error:
        "Registering or editing an external project is restricted to HSE super admins.",
    });
    return false;
  }
  return true;
}

router.get("/hse/external-projects", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(safeManhoursProjectsTable)
    .where(isRegisterEntry)
    .orderBy(asc(safeManhoursProjectsTable.name));
  res.json(rows);
});

router.post("/hse/external-projects", async (req, res): Promise<void> => {
  if (!mayEditRegister(req, res)) return;
  const parsed = insertExternalProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [created] = await db
    .insert(safeManhoursProjectsTable)
    // contractId is pinned, never taken from the body — a register entry that
    // claimed a contract id would collide with that contract's annotation row
    // and start overwriting Operation's side of the grid.
    .values({ ...parsed.data, contractId: null })
    .returning();
  res.status(201).json(created);
});

router.patch("/hse/external-projects/:id", async (req, res): Promise<void> => {
  if (!mayEditRegister(req, res)) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(safeManhoursProjectsTable)
    .where(and(eq(safeManhoursProjectsTable.id, id), isRegisterEntry));
  if (!existing) {
    res.status(404).json({ error: "Project not found" });
    return;
  }
  // Merged before validating, so a partial edit still passes the whole-record
  // rules — the same shape the contract PATCH handlers use.
  const parsed = insertExternalProjectSchema.safeParse({
    ...existing,
    ...req.body,
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [updated] = await db
    .update(safeManhoursProjectsTable)
    .set({ ...parsed.data, contractId: null, updatedAt: sql`now()` })
    .where(eq(safeManhoursProjectsTable.id, id))
    .returning();
  res.json(updated);
});

router.delete("/hse/external-projects/:id", async (req, res): Promise<void> => {
  if (!mayEditRegister(req, res)) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  // Manhours reference the project by id with no foreign key, so deleting a
  // project that has figures against it would strand them: they would vanish
  // from the grid and still count nowhere. Refused rather than cascaded —
  // losing safety statistics is not something to do as a side effect.
  //
  // A nil figure is not a statistic to protect, though. Every cell typed on
  // the grid writes a row, a 0 included, so counting rows meant a project
  // someone had zeroed out could never be deleted — the refusal insisted
  // there were figures recorded when every one of them was nil.
  const [{ count } = { count: 0 }] = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(safeManhoursTable)
    .where(
      and(
        eq(safeManhoursTable.projectId, id),
        sql`${safeManhoursTable.manhours} <> 0`,
      ),
    );
  if (count > 0) {
    res.status(409).json({
      error: `This project has ${count} manhours ${
        count === 1 ? "entry" : "entries"
      } recorded against it. Set those figures to 0 on the grid first — a nil figure no longer holds a row here — or set the project's status to Cancelled or Completed instead.`,
    });
    return;
  }
  // The zeros go with it. They carry no figure, and left behind they would
  // be rows pointing at a project that no longer exists.
  await db
    .delete(safeManhoursTable)
    .where(eq(safeManhoursTable.projectId, id));
  const [deleted] = await db
    .delete(safeManhoursProjectsTable)
    .where(and(eq(safeManhoursProjectsTable.id, id), isRegisterEntry))
    .returning();
  if (!deleted) {
    res.status(404).json({ error: "Project not found" });
    return;
  }
  res.json({ ok: true });
});

export default router;
