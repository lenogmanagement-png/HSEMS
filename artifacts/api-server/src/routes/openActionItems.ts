import { Router, type IRouter } from "express";
import { eq, desc, inArray } from "drizzle-orm";
import { db, openActionItemsTable, insertOpenActionItemSchema, inspectionScheduleTable, bocReportsTable, usersTable } from "@workspace/db";
import {
  requireOperationOrSuperAdmin,
  requireHseSuperAdmin,
} from "../middlewares/auth";

const router: IRouter = Router();

router.use("/hse/open-action-items", requireOperationOrSuperAdmin);

/**
 * Overdue is derived per read, never stored. The effective due date is the
 * item's own `dueDate`, falling back to the corrective date for items created
 * before that column existed; an item with neither cannot be overdue.
 */
function withOverdue<T extends {
  status: string;
  dueDate: string | null;
  correctiveActionDueDate: string | null;
  preventiveActionDueDate: string | null;
}>(row: T) {
  const today = new Date().toISOString().slice(0, 10);
  const effectiveDue = row.dueDate ?? row.correctiveActionDueDate;
  const overdue =
    row.status === "open" &&
    ((effectiveDue != null && effectiveDue < today) ||
      (row.preventiveActionDueDate != null && row.preventiveActionDueDate < today));
  return { ...row, overdue };
}

type AssigneeEntry = { userId: number | null; name: string | null };

/**
 * Resolves assignee names in one query rather than joining, so an item whose
 * assignee account was deleted still lists — it simply has no name to show.
 *
 * Emits two fields. `assigneeNames` is every assignee, in order, and is what
 * the list renders. `assigneeName` is the first of them and exists only so
 * the single-assignee consumers that predate multi-assign — the name filter,
 * the unassigned KPI, the meeting report — keep working untouched.
 *
 * An item written before the `assignees` column existed has it null, and
 * falls back to the one assignee it always had.
 */
async function withAssignees<T extends {
  assigneeUserId: number | null;
  assignees?: AssigneeEntry[] | null;
  pic?: string | null;
}>(rows: T[]) {
  // Every account referenced anywhere — the legacy single field and each
  // entry of the list — resolved in one query.
  const ids = [
    ...new Set(
      rows.flatMap((r) => [
        r.assigneeUserId,
        ...(r.assignees ?? []).map((a) => a?.userId ?? null),
      ]).filter((v): v is number => v != null),
    ),
  ];
  const byId = new Map<number, string>();
  if (ids.length > 0) {
    const users = await db
      .select({ id: usersTable.id, firstName: usersTable.firstName, lastName: usersTable.lastName })
      .from(usersTable)
      .where(inArray(usersTable.id, ids));
    for (const u of users) byId.set(u.id, `${u.firstName} ${u.lastName}`.trim());
  }

  // A typed assignee — someone with no account here, which is most of a
  // project team — carries its own name. Resolving the account name first and
  // falling back to the typed one means both kinds reach the list, the filter
  // and the report through one field.
  const nameOf = (userId: number | null, typed: string | null | undefined) =>
    (userId != null ? byId.get(userId) : null) ?? typed?.trim() ?? null;

  return rows.map((r) => {
    const list = r.assignees ?? null;
    const assigneeNames =
      list && list.length > 0
        ? list.map((a) => nameOf(a?.userId ?? null, a?.name)).filter((n): n is string => !!n)
        : [nameOf(r.assigneeUserId, r.pic)].filter((n): n is string => !!n);
    return { ...r, assigneeNames, assigneeName: assigneeNames[0] ?? null };
  });
}

/**
 * Keeps the legacy single-assignee pair pointing at the first entry of the
 * list. Written on every create and edit that supplies `assignees`, so the
 * two can never drift apart and disagree about who owns the item.
 */
function syncPrimaryAssignee(values: Record<string, unknown>): void {
  if (!("assignees" in values)) return;
  const list = values.assignees as AssigneeEntry[] | null | undefined;
  const first = list && list.length > 0 ? list[0] : null;
  values.assigneeUserId = first?.userId ?? null;
  values.pic = first?.userId != null ? null : (first?.name?.trim() || null);
}

router.get("/hse/open-action-items", async (_req, res): Promise<void> => {
  const rows = await db.select().from(openActionItemsTable).orderBy(desc(openActionItemsTable.createdAt));
  res.json(await withAssignees(rows.map(withOverdue)));
});

// Manual entries only — inspection and BOC sourced items are created
// through their own routes (auto-export on fail, explicit action for BOC).
router.post("/hse/open-action-items", async (req, res): Promise<void> => {
  const parsed = insertOpenActionItemSchema.safeParse({ ...req.body, sourceType: "manual" });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const createValues: Record<string, unknown> = { ...parsed.data };
  syncPrimaryAssignee(createValues);
  const [created] = await db.insert(openActionItemsTable).values(createValues as any).returning();
  const [shaped] = await withAssignees([withOverdue(created)]);
  res.status(201).json(shaped);
});

router.patch("/hse/open-action-items/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db.select().from(openActionItemsTable).where(eq(openActionItemsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  // Editing does not touch sourceType/sourceInspectionId/sourceBocId —
  // only the case management fields (title, description, corrective/
  // preventive action and due dates) are editable after creation.
  const merged = {
    ...existing,
    ...req.body,
    sourceType: existing.sourceType,
    sourceInspectionId: existing.sourceInspectionId,
    sourceBocId: existing.sourceBocId,
  };
  const parsed = insertOpenActionItemSchema.safeParse(merged);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  // previousStatus is derived, never accepted: it records what currentStatus
  // held immediately before this change, so the pair can only ever describe a
  // transition that actually happened. Unchanged status leaves it alone.
  const statusChanged = parsed.data.currentStatus !== existing.currentStatus;
  const values: Record<string, unknown> = { ...parsed.data };
  // Only when the caller actually sent a list — a PATCH of some other field
  // merges `existing` in above, and must not be read as a re-assignment.
  if ("assignees" in req.body) syncPrimaryAssignee(values);
  if (statusChanged) {
    values.previousStatus = existing.currentStatus;
    // "complete" is the lifecycle reaching its end, which is the same event
    // the open/closed flag and the inspection/BOC cascade already track —
    // so completing an item closes it, rather than leaving two disagreeing
    // notions of done.
    if (parsed.data.currentStatus === "complete" && existing.status !== "closed") {
      values.status = "closed";
      values.closedAt = new Date();
    }
    if (parsed.data.currentStatus !== "complete" && existing.status === "closed") {
      values.status = "open";
      values.closedAt = null;
    }
  } else {
    values.previousStatus = existing.previousStatus;
  }

  const [updated] = await db
    .update(openActionItemsTable)
    .set(values)
    .where(eq(openActionItemsTable.id, id))
    .returning();

  if (statusChanged && updated.status === "closed") {
    await cascadeClose(updated, updated.closedAt ?? new Date());
  }

  const [shaped] = await withAssignees([withOverdue(updated)]);
  res.json(shaped);
});

/** Closes the source record an item came from, if any. */
async function cascadeClose(
  item: { sourceType: string; sourceInspectionId: number | null; sourceBocId: number | null },
  closedAt: Date,
) {
  if (item.sourceType === "inspection" && item.sourceInspectionId) {
    await db
      .update(inspectionScheduleTable)
      .set({ caseStatus: "closed", caseClosedAt: closedAt })
      .where(eq(inspectionScheduleTable.id, item.sourceInspectionId));
  }
  if (item.sourceType === "boc" && item.sourceBocId) {
    await db
      .update(bocReportsTable)
      .set({ caseStatus: "closed", caseClosedAt: closedAt })
      .where(eq(bocReportsTable.id, item.sourceBocId));
  }
}

// Closing is always manual, never automatic on due dates passing.
// Cascades back to the source inspection or BOC record, if any.
router.patch("/hse/open-action-items/:id/close", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db.select().from(openActionItemsTable).where(eq(openActionItemsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Record not found" });
    return;
  }

  const closedAt = new Date();
  const [updated] = await db
    .update(openActionItemsTable)
    .set({
      status: "closed",
      closedAt,
      // Keep the lifecycle in step: an item closed here is complete.
      previousStatus: existing.currentStatus,
      currentStatus: "complete",
    })
    .where(eq(openActionItemsTable.id, id))
    .returning();

  await cascadeClose(existing, closedAt);

  const [shaped] = await withAssignees([withOverdue(updated)]);
  res.json(shaped);
});

/**
 * Removing an action item, as opposed to completing it.
 *
 * The master list is a documentation trail like the UAUC register: closing an
 * item records that the action was carried out, and that is what everyone
 * holding the HSE module gets. Deleting one erases the fact that the action
 * was ever raised, so it stops at the two super admin roles — the same line
 * `DELETE /hse/uauc/:id` draws, enforced by the same middleware on top of the
 * module check the whole router already sits behind.
 *
 * The source record is deliberately left alone. An item auto-exported from a
 * failed inspection describes that inspection; deleting a duplicate or a test
 * row must not silently mark the inspection's case closed, and the reverse
 * cascade already exists — deleting the inspection removes its item. For a
 * BOC, removing the item releases the one-item-per-BOC guard, so a wrongly
 * entered action can simply be raised again.
 */
router.delete("/hse/open-action-items/:id", requireHseSuperAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [deleted] = await db
    .delete(openActionItemsTable)
    .where(eq(openActionItemsTable.id, id))
    .returning();
  if (!deleted) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  res.json({ ok: true });
});

export default router;
