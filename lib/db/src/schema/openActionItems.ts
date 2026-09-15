import {
  pgTable,
  serial,
  integer,
  text,
  date,
  jsonb,
  timestamp,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

// sourceType "inspection": auto-created when an inspection is saved
// with result "fail" — corrective/preventive fields are copied in from
// the inspection at creation time, editing here does not write back to
// the inspection record, only closing does (cascade, see routes).
//
// sourceType "boc": created manually from a BOC report via an explicit
// action, not automatically — a BOC record does not carry corrective/
// preventive fields itself, those are entered here at creation time.
//
// sourceType "toolbox_meeting": issues raised during a toolbox meeting.
// Same as "boc" — created manually, not automatically, since a meeting
// doesn't carry corrective/preventive fields itself either. This is what
// the Toolbox Meeting dashboard's "Pending" count is drawn from, rather
// than a separate issues table.
//
// sourceType "manual": no source record at all, entered directly.
//
// Closing is always manual — "someone manually close it" — there is no
// automatic close condition based on due dates passing.
export const openActionItemsTable = pgTable("open_action_items", {
  id: serial("id").primaryKey(),

  sourceType: text("source_type").notNull(), // "inspection" | "boc" | "toolbox_meeting" | "parking_lot" | "manual"
  sourceInspectionId: integer("source_inspection_id"),
  sourceBocId: integer("source_boc_id"),
  sourceToolboxMeetingId: integer("source_toolbox_meeting_id"),

  title: text("title").notNull(),
  description: text("description"),

  /**
   * What has to be done, who owns it, and by when — the three fields an
   * action item actually turns on. `itemAction` and `dueDate` supersede the
   * corrective/preventive pair below, which the form no longer asks for.
   *
   * The old columns are kept and still filled by the inspection and BOC
   * creation paths (those records carry corrective and preventive actions of
   * their own, and the dashboards read them), so nothing already written is
   * lost — but they are no longer required, which is why their NOT NULL is
   * gone. Read `dueDate ?? correctiveActionDueDate` for the effective date.
   */
  itemAction: text("item_action"),
  pic: text("pic"),
  dueDate: date("due_date"),

  /**
   * The master list's own columns. `createdAt` below is the "Time Stamp"
   * shown — the moment the item entered the list — so there is no separate
   * column for it.
   *
   * assigneeUserId points at users.id without a foreign key, matching how the
   * meeting tables hold it: deleting an account must not delete the action
   * items assigned to them.
   *
   * previousStatus is never set by hand. It is filled with whatever
   * currentStatus held immediately before a change, so the pair can only ever
   * describe a transition that actually happened.
   */
  assigneeUserId: integer("assignee_user_id"),

  /**
   * Everyone the item is assigned to, when that is more than one person.
   *
   * An entry is either an account (`userId` set, so the list resolves a
   * current name on every read) or a typed name (`name` set, for the project
   * team members who have no account here) — the same two kinds the single
   * assignee already supported through `assigneeUserId` and `pic`.
   *
   * Additive on purpose. `assigneeUserId`/`pic` are still written with the
   * FIRST entry, so the filters, the unassigned KPI and every dashboard that
   * reads the single field keep working untouched; and an item written before
   * this column existed has `assignees` null, which reads back as exactly the
   * one assignee it always had. Nothing here is a rename or a retype.
   */
  assignees: jsonb("assignees").$type<
    { userId: number | null; name: string | null }[] | null
  >(),

  priority: text("priority").notNull().default("medium"),
  previousStatus: text("previous_status"),
  currentStatus: text("current_status").notNull().default("yet_to_start"),
  remark: text("remark"),

  /** Where a promoted item came from, so the meeting stays traceable. */
  sourceMeetingId: integer("source_meeting_id"),
  sourceParkingLotItemId: integer("source_parking_lot_item_id"),

  correctiveAction: text("corrective_action"),
  correctiveActionDueDate: date("corrective_action_due_date"),
  preventiveAction: text("preventive_action"),
  preventiveActionDueDate: date("preventive_action_due_date"),

  status: text("status").notNull().default("open"), // "open" | "closed"
  closedAt: timestamp("closed_at", { withTimezone: true }),

  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/** The lifecycle the master list tracks, distinct from open/closed below. */
export const ACTION_ITEM_STATUSES = [
  "yet_to_start",
  "in_progress",
  "on_hold",
  "delayed",
  "complete",
] as const;

export const insertOpenActionItemSchema = createInsertSchema(
  openActionItemsTable,
)
  .omit({
    id: true,
    status: true,
    closedAt: true,
    // Server-derived from the previous currentStatus, never accepted from a
    // client — see the note on the column.
    previousStatus: true,
    createdAt: true,
    updatedAt: true,
  })
  .extend({
    sourceType: z.enum([
      "inspection",
      "boc",
      "toolbox_meeting",
      "parking_lot",
      "manual",
    ]),
    priority: z.enum(["low", "medium", "high"]).optional(),
    currentStatus: z.enum(ACTION_ITEM_STATUSES).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.sourceType === "inspection" && !val.sourceInspectionId) {
      ctx.addIssue({
        code: "custom",
        path: ["sourceInspectionId"],
        message: "Required when source type is inspection",
      });
    }
    if (val.sourceType === "boc" && !val.sourceBocId) {
      ctx.addIssue({
        code: "custom",
        path: ["sourceBocId"],
        message: "Required when source type is boc",
      });
    }
    if (val.sourceType === "toolbox_meeting" && !val.sourceToolboxMeetingId) {
      ctx.addIssue({
        code: "custom",
        path: ["sourceToolboxMeetingId"],
        message: "Required when source type is toolbox_meeting",
      });
    }
  });

export type InsertOpenActionItem = z.infer<typeof insertOpenActionItemSchema>;
export type OpenActionItem = typeof openActionItemsTable.$inferSelect;
