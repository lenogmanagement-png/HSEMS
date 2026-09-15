import { Router, type IRouter } from "express";
import { sql, isNull, eq, and } from "drizzle-orm";
import {
  db,
  safeManhoursTable,
  insertSafeManhoursSchema,
  safeManhoursProjectsTable,
  contractsTable,
} from "@workspace/db";
import {
  requireOperationOrSuperAdmin,
  requireHseSuperAdmin,
  canDeleteHseRecord,
} from "../middlewares/auth";

const router: IRouter = Router();

router.use("/hse/safe-manhours", requireOperationOrSuperAdmin);

// Only the fields the grid actually needs — not the full contract record.
// The contract list here is the Contract Management list, not a copy of it —
// same `contracts` table, and restricted the same way that module restricts
// it: master contracts only. `contracts` is self-referencing, so an
// unfiltered select also returns every SRF child (the overwhelming majority
// of the table), which is not what "a contract" means to anyone entering
// manhours. Description comes along so rows read the way they do in Contract
// Management, where it is the primary label and the CTR number the fallback.
router.get("/hse/safe-manhours/contracts", async (_req, res): Promise<void> => {
  const rows = await db
    .select({
      id: contractsTable.id,
      ctrNumber: contractsTable.ctrNumber,
      description: contractsTable.description,
      client: contractsTable.client,
      plant: contractsTable.plant,
      contractStartDate: contractsTable.contractStartDate,
      contractEndDate: contractsTable.contractEndDate,
      cancelled: contractsTable.cancelled,
    })
    .from(contractsTable)
    .where(isNull(contractsTable.parentContractId));
  res.json(rows);
});

router.get("/hse/safe-manhours", async (_req, res): Promise<void> => {
  const rows = await db.select().from(safeManhoursTable);
  res.json(rows);
});

// ── Grid rows: HSE annotations on contracts, plus HSE-added contracts ──

/**
 * Takes a Contract Management contract off the grid, or puts it back.
 *
 * The contract itself is never touched — that record belongs to Operation.
 * What this writes is HSE's own annotation row, which is also what carries
 * the location and remark, so hiding and restoring is one flag on a row that
 * already exists (or is created for the purpose).
 *
 * Refused while the contract has manhours against it: those figures feed the
 * HSE dashboard's incident rates, and a row disappearing from the grid would
 * quietly change them. Clear the figures first, or leave the row and set its
 * status to Cancelled.
 */
router.delete(
  "/hse/safe-manhours/contracts/:contractId",
  requireHseSuperAdmin,
  async (req, res): Promise<void> => {
    const contractId = Number(req.params.contractId);
    if (!Number.isInteger(contractId)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    /**
     * Only a figure that says something blocks this.
     *
     * Every cell typed on the grid writes a row, including a 0 — so counting
     * rows meant a grid someone had zeroed out could never be tidied away,
     * with the message insisting there were figures recorded when every one
     * of them was nil. Zeros are left where they are: hiding a contract is
     * reversible and nothing is stranded by it.
     */
    const [{ count } = { count: 0 }] = await db
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(safeManhoursTable)
      .where(
        and(
          eq(safeManhoursTable.contractId, contractId),
          sql`${safeManhoursTable.manhours} <> 0`,
        ),
      );
    if (count > 0) {
      res.status(409).json({
        error: `This contract has ${count} manhours ${
          count === 1 ? "entry" : "entries"
        } recorded against it. Set those figures to 0 on the grid first — a nil figure no longer holds a row here — or set its status to Cancelled instead of removing it.`,
      });
      return;
    }
    const [existing] = await db
      .select()
      .from(safeManhoursProjectsTable)
      .where(eq(safeManhoursProjectsTable.contractId, contractId));
    if (existing) {
      await db
        .update(safeManhoursProjectsTable)
        .set({ hidden: true, updatedAt: sql`now()` })
        .where(eq(safeManhoursProjectsTable.id, existing.id));
    } else {
      await db
        .insert(safeManhoursProjectsTable)
        .values({ contractId, hidden: true });
    }
    res.json({ ok: true });
  },
);

router.post(
  "/hse/safe-manhours/contracts/:contractId/restore",
  requireHseSuperAdmin,
  async (req, res): Promise<void> => {
    const contractId = Number(req.params.contractId);
    if (!Number.isInteger(contractId)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    await db
      .update(safeManhoursProjectsTable)
      .set({ hidden: false, updatedAt: sql`now()` })
      .where(eq(safeManhoursProjectsTable.contractId, contractId));
    res.json({ ok: true });
  },
);

router.get("/hse/safe-manhours/projects", async (_req, res): Promise<void> => {
  const rows = await db.select().from(safeManhoursProjectsTable);
  res.json(rows);
});

// Creating a contract with no Contract Management record used to be a POST
// here, taking a name and nothing else. It is now the External Project
// Register (routes/hseExternalProjects.ts): the same rows, but registered by
// an HSE super admin with the fields — plant, client, reference, term — that
// let a project stand in for a contract on this grid and in Manpower Entry
// Monitoring. Left out rather than kept as a second, weaker way in.

/**
 * Upserts the annotations for one grid row. A row linked to a contract may
 * not exist yet — the first edit creates it — so this is a single upsert
 * keyed on contractId rather than a PATCH against an id the client can't know.
 *
 * projectStatus is the one field with its own gate: it is HSE's statement of
 * whether the work is running, so only an HSE super admin may set it. Sending
 * it as anyone else is refused outright rather than silently dropped, so the
 * client is never told a change was saved when it wasn't.
 */
router.patch("/hse/safe-manhours/projects", async (req, res): Promise<void> => {
  const { contractId, projectId, ...rest } = req.body ?? {};

  if (rest.projectStatus !== undefined && !canDeleteHseRecord(req.user!)) {
    res.status(403).json({
      error: "Editing the project status is restricted to HSE super admins.",
    });
    return;
  }

  const fields = {
    // The site from the HSE Location Register. `undefined` means the caller
    // did not mention it — a grid cell saving a remark must not detach the
    // location it never sent.
    ...(rest.locationId !== undefined
      ? { locationId: rest.locationId == null ? null : Number(rest.locationId) }
      : {}),
    location: rest.location ?? null,
    subLocation: rest.subLocation ?? null,
    remark: rest.remark ?? null,
    ...(rest.projectStatus !== undefined
      ? { projectStatus: rest.projectStatus }
      : {}),
    updatedAt: sql`now()`,
  };

  if (projectId != null) {
    const [updated] = await db
      .update(safeManhoursProjectsTable)
      .set(fields)
      .where(eq(safeManhoursProjectsTable.id, Number(projectId)))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Row not found" });
      return;
    }
    res.json(updated);
    return;
  }

  if (contractId == null) {
    res.status(400).json({ error: "contractId or projectId is required" });
    return;
  }

  const [saved] = await db
    .insert(safeManhoursProjectsTable)
    .values({ contractId: Number(contractId), ...fields } as any)
    .onConflictDoUpdate({
      target: [safeManhoursProjectsTable.contractId],
      set: fields,
    })
    .returning();
  res.json(saved);
});

// Upsert — saving the same contract/year/month again edits the figure
// in place rather than erroring or creating a duplicate row.
router.post("/hse/safe-manhours", async (req, res): Promise<void> => {
  const parsed = insertSafeManhoursSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  // Drizzle numeric columns expect string values; coerce before insert.
  const values = { ...parsed.data, manhours: String(parsed.data.manhours) };

  // The conflict target has to match a real unique constraint, and the table
  // has two — one keyed on contractId for Contract Management rows, one on
  // projectId for HSE-added ones. Naming the wrong one raises a Postgres
  // error rather than silently inserting a duplicate, so pick by which key
  // this entry actually carries.
  const target =
    values.projectId != null
      ? [
          safeManhoursTable.projectId,
          safeManhoursTable.year,
          safeManhoursTable.month,
          safeManhoursTable.workforceType,
        ]
      : [
          safeManhoursTable.contractId,
          safeManhoursTable.year,
          safeManhoursTable.month,
          safeManhoursTable.workforceType,
        ];

  const [saved] = await db
    .insert(safeManhoursTable)
    .values(values)
    .onConflictDoUpdate({
      target,
      set: { manhours: values.manhours, updatedAt: sql`now()` },
    })
    .returning();

  res.status(200).json(saved);
});

export default router;
