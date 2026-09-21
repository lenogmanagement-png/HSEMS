import { Router, type IRouter, type RequestHandler } from "express";
import { desc, eq } from "drizzle-orm";
import type { PgColumn, PgTableWithColumns } from "drizzle-orm/pg-core";
import type { ZodType } from "zod/v4";
import {
  db,
  hseSwContractorsTable,
  hseSwInventoryTable,
  hseSwInspectionsTable,
  hseSwPersonnelTable,
  hseSwIncidentsTable,
  hseSwActionsTable,
  insertHseSwContractorSchema,
  insertHseSwInventorySchema,
  insertHseSwInspectionSchema,
  insertHseSwPersonnelSchema,
  insertHseSwIncidentSchema,
  insertHseSwActionSchema,
} from "@workspace/db";
import {
  requireOperationOrSuperAdmin,
  requireHseSuperAdmin,
} from "../middlewares/auth";

/**
 * Scheduled Waste registers — see lib/db/src/schema/hseSwRegisters.ts.
 *
 * Six plain registers with identical CRUD, so one factory rather than six
 * copies. PATCH merges onto the stored row before validating, same
 * convention as the rest of the API, so a partial update still has to leave
 * a valid record behind.
 *
 * Deleting an incident or an action is HSE-super-admin only, the same rule as
 * UAUC and Open Action Items: those are the documentation trail that a
 * finding or a spill ever happened. Closing one is a status change anyone
 * with the module can make.
 */

const router: IRouter = Router();

/** "Quantity must be a number in kg" rather than the raw zod issue JSON — it
    is shown to the user as-is in the save toast. */
function describe(error: { issues: { path: PropertyKey[]; message: string }[] }) {
  return error.issues
    .map((i) => (i.path.length ? `${String(i.path[0])}: ${i.message}` : i.message))
    .join("; ");
}

router.use("/hse/sw", requireOperationOrSuperAdmin);

type AnyTable = PgTableWithColumns<any> & { id: PgColumn };

function register(
  path: string,
  table: AnyTable,
  schema: ZodType<Record<string, unknown>>,
  orderBy: PgColumn,
  opts: { deleteGuard?: RequestHandler } = {},
) {
  const base = `/hse/sw/${path}`;

  const parseId = (raw: unknown): number | null => {
    const id = Number(raw);
    return Number.isInteger(id) ? id : null;
  };

  router.get(base, async (_req, res): Promise<void> => {
    const rows = await db
      .select()
      .from(table)
      .orderBy(desc(orderBy), desc(table.id));
    res.json(rows);
  });

  router.post(base, async (req, res): Promise<void> => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: describe(parsed.error) });
      return;
    }
    const [created] = await db.insert(table).values(parsed.data).returning();
    res.status(201).json(created);
  });

  router.patch(`${base}/:id`, async (req, res): Promise<void> => {
    const id = parseId(req.params.id);
    if (id == null) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [existing] = await db.select().from(table).where(eq(table.id, id));
    if (!existing) {
      res.status(404).json({ error: "Record not found" });
      return;
    }
    const { id: _id, createdAt: _c, updatedAt: _u, ...stored } = existing;
    const parsed = schema.safeParse({ ...stored, ...req.body });
    if (!parsed.success) {
      res.status(400).json({ error: describe(parsed.error) });
      return;
    }
    const [updated] = await db
      .update(table)
      .set(parsed.data)
      .where(eq(table.id, id))
      .returning();
    res.json(updated);
  });

  const guards = opts.deleteGuard ? [opts.deleteGuard] : [];
  router.delete(`${base}/:id`, ...guards, async (req, res): Promise<void> => {
    const id = parseId(req.params.id);
    if (id == null) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [deleted] = await db
      .delete(table)
      .where(eq(table.id, id))
      .returning();
    if (!deleted) {
      res.status(404).json({ error: "Record not found" });
      return;
    }
    res.json({ ok: true });
  });
}

register(
  "contractors",
  hseSwContractorsTable,
  insertHseSwContractorSchema,
  hseSwContractorsTable.createdAt,
);
register(
  "inventory",
  hseSwInventoryTable,
  insertHseSwInventorySchema,
  hseSwInventoryTable.generationDate,
);
register(
  "inspections",
  hseSwInspectionsTable,
  insertHseSwInspectionSchema,
  hseSwInspectionsTable.inspectionDate,
);
register(
  "personnel",
  hseSwPersonnelTable,
  insertHseSwPersonnelSchema,
  hseSwPersonnelTable.createdAt,
);
register(
  "incidents",
  hseSwIncidentsTable,
  insertHseSwIncidentSchema,
  hseSwIncidentsTable.incidentDate,
  { deleteGuard: requireHseSuperAdmin },
);
register(
  "actions",
  hseSwActionsTable,
  insertHseSwActionSchema,
  hseSwActionsTable.raisedDate,
  { deleteGuard: requireHseSuperAdmin },
);

export default router;
