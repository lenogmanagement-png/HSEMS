import { pgTable, serial, text, date, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

// Company wide, free text, no recurrence — every entry is typed in
// individually by the user for a specific date. No relationship to
// Inspection Schedule, that is a separate module by design.
/**
 * The modules a weekly activity can be planned against.
 *
 * "meeting" and "other" have no module behind them. The difference is what
 * that absence means: "other" is a free line nobody reports on, while a
 * meeting is a real activity whose outcome matters and simply has nowhere
 * else to be recorded — so it carries `manualStatus` below instead.
 */
export const WEEKLY_ACTIVITY_TYPES = ["toolbox", "inspection", "awareness", "meeting", "other"] as const;
export type WeeklyActivityType = (typeof WEEKLY_ACTIVITY_TYPES)[number];

/** What an HSE super admin may set a meeting to. */
export const WEEKLY_ACTIVITY_MANUAL_STATUSES = ["done", "pending", "missed"] as const;
export type WeeklyActivityManualStatus = (typeof WEEKLY_ACTIVITY_MANUAL_STATUSES)[number];

export const hseWeeklyActivitiesTable = pgTable("hse_weekly_activities", {
  id: serial("id").primaryKey(),
  activityDate: date("activity_date").notNull(),
  /**
   * Which module this planned activity belongs to, so a scheduled entry can
   * point at the record it is meant to produce. "other" keeps the original
   * behaviour — a free-text line with no module behind it — and is the
   * default so every existing row stays valid.
   */
  activityType: text("activity_type").notNull().default("other"),
  activity: text("activity").notNull(),

  /**
   * Detail shown on the calendar entry itself. All nullable and additive —
   * entries made before these existed keep working, they simply show the
   * activity name alone.
   *
   * activityTime is text rather than a `time` column: it is planning shorthand
   * as typed ("0800", "8am", "after lunch"), the same choice the toolbox
   * meeting record makes, and nothing computes with it.
   */
  activityTime: text("activity_time"),
  personInCharge: text("person_in_charge"),
  location: text("location"),

  /**
   * Stated outcome, for the one activity type that has no module to be read
   * from: "done" | "pending" | "missed". Every other type is checked against
   * its own records, which is a fact; this is somebody's word, so only an HSE
   * super admin may set it.
   *
   * Nullable and additive, and deliberately omitted from the insert schema
   * below — the dedicated status route is its only writer, so an ordinary
   * create or edit can never set an outcome as a side effect. Null means
   * nobody has said yet, which reads as pending until the day passes.
   */
  manualStatus: text("manual_status"),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertHseWeeklyActivitySchema = createInsertSchema(hseWeeklyActivitiesTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  // Written only by PATCH /hse/weekly-activities/:id/status — see above.
  manualStatus: true,
});

export const weeklyActivityStatusSchema = z.object({
  status: z.enum(WEEKLY_ACTIVITY_MANUAL_STATUSES),
});

export type InsertHseWeeklyActivity = z.infer<typeof insertHseWeeklyActivitySchema>;
export type HseWeeklyActivity = typeof hseWeeklyActivitiesTable.$inferSelect;
