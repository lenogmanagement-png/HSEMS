import { Router, type IRouter } from "express";
import { eq, desc, asc, inArray, and, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  hseMeetingsTable,
  hseMeetingAttendanceTable,
  hseParkingLotItemsTable,
  openActionItemsTable,
  usersTable,
  ATTENDANCE_STATUSES,
  ACTION_PRIORITIES,
} from "@workspace/db";
import {
  requireOperationOrSuperAdmin,
  requireHseSuperAdmin,
} from "../middlewares/auth";

const router: IRouter = Router();

router.use("/hse/meetings", requireOperationOrSuperAdmin);

/**
 * The people who can be picked as an attendee or an assignee: every approved
 * account. Deliberately not narrowed to HSE module holders — people from
 * other departments attend HSE meetings and get actions out of them.
 *
 * Only the fields the pickers need. Position comes along so selecting a name
 * fills the position beside it without a second lookup.
 */
router.get("/hse/meetings/people", async (_req, res): Promise<void> => {
  const rows = await db
    .select({
      id: usersTable.id,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      position: usersTable.position,
      department: usersTable.department,
    })
    .from(usersTable)
    .where(eq(usersTable.status, "approved"))
    .orderBy(asc(usersTable.firstName));
  res.json(
    rows.map((u) => ({
      id: u.id,
      name: `${u.firstName} ${u.lastName}`.trim(),
      position: u.position,
      department: u.department,
    })),
  );
});

/** Meetings with their attendance and parking lot, newest first. */
async function withDetails(meetings: (typeof hseMeetingsTable.$inferSelect)[]) {
  if (meetings.length === 0) return [];
  const ids = meetings.map((m) => m.id);
  const [attendance, items] = await Promise.all([
    db
      .select()
      .from(hseMeetingAttendanceTable)
      .where(inArray(hseMeetingAttendanceTable.meetingId, ids))
      .orderBy(asc(hseMeetingAttendanceTable.id)),
    db
      .select()
      .from(hseParkingLotItemsTable)
      .where(inArray(hseParkingLotItemsTable.meetingId, ids))
      .orderBy(asc(hseParkingLotItemsTable.id)),
  ]);
  return meetings.map((m) => ({
    ...m,
    attendance: attendance.filter((a) => a.meetingId === m.id),
    items: items.filter((i) => i.meetingId === m.id),
  }));
}

router.get("/hse/meetings", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(hseMeetingsTable)
    .orderBy(desc(hseMeetingsTable.meetingDate), desc(hseMeetingsTable.id));
  res.json(await withDetails(rows));
});

const meetingSchema = z.object({
  meetingDate: z.string().min(1),
  meetingTime: z.string().optional().nullable(),
  title: z.string().optional().nullable(),
  location: z.string().optional().nullable(),
});

const nullIfBlank = (v: string | null | undefined) => v?.trim() || null;

router.post("/hse/meetings", async (req, res): Promise<void> => {
  const parsed = meetingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [created] = await db
    .insert(hseMeetingsTable)
    .values({
      meetingDate: parsed.data.meetingDate,
      meetingTime: nullIfBlank(parsed.data.meetingTime),
      title: nullIfBlank(parsed.data.title),
      location: nullIfBlank(parsed.data.location),
    })
    .returning();
  res.status(201).json({ ...created, attendance: [], items: [] });
});

/**
 * Edits the meeting's own details. Separate from closure, and allowed on a
 * closed meeting too: the report prints these, and a mistyped location is
 * exactly the kind of thing noticed once the report is in front of someone.
 */
router.patch("/hse/meetings/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hseMeetingsTable)
    .where(eq(hseMeetingsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Meeting not found" });
    return;
  }
  const parsed = meetingSchema.safeParse({ ...existing, ...req.body });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [updated] = await db
    .update(hseMeetingsTable)
    .set({
      meetingDate: parsed.data.meetingDate,
      meetingTime: nullIfBlank(parsed.data.meetingTime),
      title: nullIfBlank(parsed.data.title),
      location: nullIfBlank(parsed.data.location),
    })
    .where(eq(hseMeetingsTable.id, id))
    .returning();
  res.json(updated);
});

/**
 * Removes a meeting outright, with its attendance and parking lot (both
 * cascade on the foreign key).
 *
 * Restricted to HSE super admins, and refused once the meeting has produced
 * action items: those are the master record of work someone owes, and they
 * name this meeting as where they came from. Deleting the meeting under them
 * would leave the trail pointing at nothing — the same reason a UAUC report
 * can only be deleted by these two roles.
 */
router.delete(
  "/hse/meetings/:id",
  requireHseSuperAdmin,
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const promoted = await db
      .select({ id: openActionItemsTable.id })
      .from(openActionItemsTable)
      .where(eq(openActionItemsTable.sourceMeetingId, id));
    if (promoted.length > 0) {
      res.status(409).json({
        error: `This meeting has produced ${promoted.length} action item${
          promoted.length === 1 ? "" : "s"
        } in the master list. Delete those first if the meeting really should not exist.`,
      });
      return;
    }
    const [deleted] = await db
      .delete(hseMeetingsTable)
      .where(eq(hseMeetingsTable.id, id))
      .returning();
    if (!deleted) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }
    res.json({ ok: true });
  },
);

/**
 * Overrides the report's reference number. Same arrangement as the toolbox
 * meeting's: an empty string clears the override and the derived number takes
 * over again, and only an HSE super admin may set it.
 */
router.patch(
  "/hse/meetings/:id/ref-no",
  requireHseSuperAdmin,
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const refNo = typeof req.body?.refNo === "string" ? req.body.refNo.trim() : "";
    const [updated] = await db
      .update(hseMeetingsTable)
      .set({ refNo: refNo || null })
      .where(eq(hseMeetingsTable.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }
    res.json(updated);
  },
);

/**
 * Replaces the whole attendance list for a meeting. The list is edited as a
 * table — rows added, changed and removed together — so sending it whole is
 * both simpler and free of the ordering problems a per-row diff would have.
 */
const attendanceSchema = z.object({
  attendance: z.array(
    z.object({
      userId: z.number().int().nullable().optional(),
      name: z.string().min(1, "Each attendee needs a name"),
      position: z.string().optional().nullable(),
      attendanceStatus: z.enum(ATTENDANCE_STATUSES),
    }),
  ),
});

router.put("/hse/meetings/:id/attendance", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const parsed = attendanceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.errors.map((e) => e.message).join("; ") });
    return;
  }
  await db
    .delete(hseMeetingAttendanceTable)
    .where(eq(hseMeetingAttendanceTable.meetingId, id));
  const rows = parsed.data.attendance.length
    ? await db
        .insert(hseMeetingAttendanceTable)
        .values(
          parsed.data.attendance.map((a) => ({
            meetingId: id,
            userId: a.userId ?? null,
            name: a.name,
            position: a.position ?? null,
            attendanceStatus: a.attendanceStatus,
          })),
        )
        .returning()
    : [];
  res.json(rows);
});

const parkingLotSchema = z.object({
  description: z.string().min(1, "Description is required"),
  assigneeUserId: z.number().int().nullable().optional(),
  title: z.string().optional().nullable(),
  assigneeName: z.string().optional().nullable(),
  assignedBy: z.string().optional().nullable(),
  priority: z.enum(ACTION_PRIORITIES),
  dueDate: z.string().optional().nullable(),
  discussed: z.boolean().optional(),
});

router.post("/hse/meetings/:id/items", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const parsed = parkingLotSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.errors.map((e) => e.message).join("; ") });
    return;
  }
  const [created] = await db
    .insert(hseParkingLotItemsTable)
    .values({
      meetingId: id,
      title: nullIfBlank(parsed.data.title),
      description: parsed.data.description,
      assigneeUserId: parsed.data.assigneeUserId ?? null,
      assigneeName: nullIfBlank(parsed.data.assigneeName),
      assignedBy: nullIfBlank(parsed.data.assignedBy),
      priority: parsed.data.priority,
      dueDate: parsed.data.dueDate || null,
      discussed: parsed.data.discussed ?? false,
    })
    .returning();
  res.status(201).json(created);
});

router.patch("/hse/meetings/items/:itemId", async (req, res): Promise<void> => {
  const itemId = Number(req.params.itemId);
  if (!Number.isInteger(itemId)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db
    .select()
    .from(hseParkingLotItemsTable)
    .where(eq(hseParkingLotItemsTable.id, itemId));
  if (!existing) {
    res.status(404).json({ error: "Item not found" });
    return;
  }
  const parsed = parkingLotSchema.safeParse({ ...existing, ...req.body });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.errors.map((e) => e.message).join("; ") });
    return;
  }
  const [updated] = await db
    .update(hseParkingLotItemsTable)
    .set({
      title: nullIfBlank(parsed.data.title),
      description: parsed.data.description,
      assigneeUserId: parsed.data.assigneeUserId ?? null,
      assigneeName: nullIfBlank(parsed.data.assigneeName),
      assignedBy: nullIfBlank(parsed.data.assignedBy),
      priority: parsed.data.priority,
      dueDate: parsed.data.dueDate || null,
      discussed: parsed.data.discussed ?? false,
    })
    .where(eq(hseParkingLotItemsTable.id, itemId))
    .returning();
  res.json(updated);
});

router.delete("/hse/meetings/items/:itemId", async (req, res): Promise<void> => {
  const itemId = Number(req.params.itemId);
  if (!Number.isInteger(itemId)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  await db
    .delete(hseParkingLotItemsTable)
    .where(eq(hseParkingLotItemsTable.id, itemId));
  res.status(204).end();
});

/**
 * Meeting closure: every discussed parking lot item becomes an entry in the
 * master Open Action Item list.
 *
 * Only items marked discussed are promoted — the rest stay in the parking lot
 * as a record of what was raised but not reached. Promotion is guarded by
 * `promotedActionItemId`, so closing an already-closed meeting is a no-op
 * rather than a way to duplicate every item.
 */
router.post("/hse/meetings/:id/close", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [meeting] = await db
    .select()
    .from(hseMeetingsTable)
    .where(eq(hseMeetingsTable.id, id));
  if (!meeting) {
    res.status(404).json({ error: "Meeting not found" });
    return;
  }

  const toPromote = await db
    .select()
    .from(hseParkingLotItemsTable)
    .where(
      and(
        eq(hseParkingLotItemsTable.meetingId, id),
        eq(hseParkingLotItemsTable.discussed, true),
        isNull(hseParkingLotItemsTable.promotedActionItemId),
      ),
    );

  for (const item of toPromote) {
    const [created] = await db
      .insert(openActionItemsTable)
      .values({
        sourceType: "parking_lot",
        sourceMeetingId: meeting.id,
        sourceParkingLotItemId: item.id,
        // The item's own title where it has one, falling back to the
        // description for the items raised before the parking lot had a title
        // field. `title` is non-null on the master list, so it always gets
        // something.
        title: (item.title?.trim() || item.description).slice(0, 200),
        description: item.description,
        itemAction: item.description,
        assigneeUserId: item.assigneeUserId,
        // A typed assignee has no account to resolve a name from, so it is
        // carried as the PIC — which is what the master list falls back to.
        pic: item.assigneeName?.trim() || null,
        priority: item.priority,
        currentStatus: "yet_to_start",
        dueDate: item.dueDate,
        remark: item.assignedBy ? `Assigned by ${item.assignedBy}` : null,
      })
      .returning();
    await db
      .update(hseParkingLotItemsTable)
      .set({ promotedActionItemId: created.id })
      .where(eq(hseParkingLotItemsTable.id, item.id));
  }

  const [closed] = await db
    .update(hseMeetingsTable)
    .set({ status: "closed", closedAt: new Date() })
    .where(eq(hseMeetingsTable.id, id))
    .returning();

  res.json({ ...closed, promoted: toPromote.length });
});

export default router;
