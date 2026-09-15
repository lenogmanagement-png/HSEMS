import {
  pgTable,
  serial,
  integer,
  text,
  date,
  boolean,
  timestamp,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * HSE meetings, their attendance, and the parking lot of items raised in them.
 *
 * A meeting is a distinct run, not a rolling list: each one has its own date,
 * its own attendance and its own parking lot, and closing it promotes the
 * items that were actually discussed into the master Open Action Item list.
 * Keeping them separate is what makes "who was in the meeting where this was
 * raised" answerable later.
 *
 * Attendance snapshots the person's name and position rather than only
 * pointing at their user record. A minute of a meeting is a historical
 * document — someone changing job title next year must not rewrite who
 * attended as what.
 */

export const MEETING_STATUSES = ["open", "closed"] as const;
export const ATTENDANCE_STATUSES = ["present", "late", "absent"] as const;
/** Same three-tier scale the rest of the HSE module uses. */
export const ACTION_PRIORITIES = ["low", "medium", "high"] as const;

export const hseMeetingsTable = pgTable("hse_meetings", {
  id: serial("id").primaryKey(),

  meetingDate: date("meeting_date").notNull(),
  meetingTime: text("meeting_time"),
  title: text("title"),
  /** Where it was held. Printed on the report; free text, like the title. */
  location: text("location"),

  /**
   * Overridden reference number for the meeting report — the same arrangement
   * as toolbox meetings and inspections: null means the derived number is
   * used (see meetingRefNo in hse-meetings-api), and only an HSE super admin
   * can set it. One meeting produces one report, so the meeting is what
   * carries the number rather than a separate report record.
   */
  refNo: text("ref_no"),

  /**
   * "open" while the meeting is being filled in, "closed" once it has been
   * closed out. Closure is the step that promotes discussed parking lot items
   * into open_action_items, so it happens once and is recorded here.
   */
  status: text("status").notNull().default("open"),
  closedAt: timestamp("closed_at", { withTimezone: true }),

  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const hseMeetingAttendanceTable = pgTable("hse_meeting_attendance", {
  id: serial("id").primaryKey(),
  meetingId: integer("meeting_id")
    .notNull()
    .references(() => hseMeetingsTable.id, { onDelete: "cascade" }),

  /**
   * The account the attendee was picked from. Plain integer with no foreign
   * key, matching how users.reportingManagerId is held: deleting an account
   * must not delete or block the meeting records that mention it.
   */
  userId: integer("user_id"),
  /** Snapshotted at the time — see the note above the table. */
  name: text("name").notNull(),
  position: text("position"),

  attendanceStatus: text("attendance_status").notNull().default("present"),

  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const hseParkingLotItemsTable = pgTable("hse_parking_lot_items", {
  id: serial("id").primaryKey(),
  meetingId: integer("meeting_id")
    .notNull()
    .references(() => hseMeetingsTable.id, { onDelete: "cascade" }),

  /**
   * What the item is, in a few words. Added after the fact — the parking lot
   * originally carried only a description — so it stays nullable and the
   * description is still what everything falls back to. `description` is now
   * the detail: what was actually discussed and decided.
   */
  title: text("title"),
  description: text("description").notNull(),
  assigneeUserId: integer("assignee_user_id"),
  /**
   * A typed assignee, for the people who have no account here — most project
   * team members don't. Sits alongside `assigneeUserId` rather than replacing
   * it: picking a staff account still records the account, which is what lets
   * the master list resolve a current name.
   */
  assigneeName: text("assignee_name"),
  assignedBy: text("assigned_by"),
  priority: text("priority").notNull().default("medium"),
  dueDate: date("due_date"),

  /** Ticked once the item has actually been discussed in the meeting. */
  discussed: boolean("discussed").notNull().default(false),

  /**
   * The action item this was promoted into at closure. Set once, and checked
   * before promoting, so closing a meeting twice cannot duplicate its items.
   */
  promotedActionItemId: integer("promoted_action_item_id"),

  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertHseMeetingSchema = createInsertSchema(hseMeetingsTable)
  .omit({ id: true, status: true, closedAt: true, createdAt: true, updatedAt: true });

export const insertHseMeetingAttendanceSchema = createInsertSchema(
  hseMeetingAttendanceTable,
)
  .omit({ id: true, createdAt: true })
  .extend({
    name: z.string().min(1, "Name is required"),
    attendanceStatus: z.enum(ATTENDANCE_STATUSES),
  });

export const insertHseParkingLotItemSchema = createInsertSchema(
  hseParkingLotItemsTable,
)
  .omit({ id: true, promotedActionItemId: true, createdAt: true, updatedAt: true })
  .extend({
    description: z.string().min(1, "Description is required"),
    priority: z.enum(ACTION_PRIORITIES),
  });

export type HseMeeting = typeof hseMeetingsTable.$inferSelect;
export type HseMeetingAttendance = typeof hseMeetingAttendanceTable.$inferSelect;
export type HseParkingLotItem = typeof hseParkingLotItemsTable.$inferSelect;
