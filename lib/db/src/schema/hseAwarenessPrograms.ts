import { pgTable, serial, integer, text, date, numeric, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * HSE awareness programs — campaigns, briefings and events run for the
 * workforce, tracked from proposal through to closure report.
 *
 * Three separate statuses on purpose, because they answer different
 * questions and move independently:
 *  - proposalStatus         — has the proposal been raised and approved?
 *  - closureReportStatus    — has the report been written and accepted?
 *  - programStatus          — where the program itself stands, which is what
 *                             the summary is read for.
 *
 * The program's own dates feed the Monthly Activity Schedule, where an
 * "HSE Awareness Program" entry links back to this module.
 */

export const AWARENESS_DOCUMENT_STATUSES = [
  "Pending",
  "Submitted",
  "Approved",
] as const;

export const AWARENESS_PROGRAM_STATUSES = [
  "Preparation",
  "Ongoing",
  "Pending Proposal",
  "Pending Program Closure Report",
  "Completed",
] as const;

export const hseAwarenessProgramsTable = pgTable("hse_awareness_programs", {
  id: serial("id").primaryKey(),

  programDate: date("program_date").notNull(),
  // Free text, as written on the plan ("0800", "8am – 12pm") — nothing
  // computes with it, same choice as the toolbox meeting record.
  programTime: text("program_time"),
  location: text("location"),
  subLocation: text("sub_location"),
  programTitle: text("program_title").notNull(),

  // numeric, not integer: budgets carry sen. Comes back from Postgres as a
  // string, the same as safe_manhours.
  budgetValue: numeric("budget_value", { precision: 14, scale: 2 }),
  targetParticipants: integer("target_participants"),
  pic: text("pic"),

  proposalStatus: text("proposal_status").notNull().default("Pending"),
  closureReportStatus: text("closure_report_status").notNull().default("Pending"),
  programStatus: text("program_status").notNull().default("Preparation"),

  remark: text("remark"),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertHseAwarenessProgramSchema = createInsertSchema(
  hseAwarenessProgramsTable,
)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    proposalStatus: z.enum(AWARENESS_DOCUMENT_STATUSES),
    closureReportStatus: z.enum(AWARENESS_DOCUMENT_STATUSES),
    programStatus: z.enum(AWARENESS_PROGRAM_STATUSES),
    budgetValue: z.coerce.number().min(0).optional().nullable(),
    targetParticipants: z.coerce.number().int().min(0).optional().nullable(),
  });

export type InsertHseAwarenessProgram = z.infer<
  typeof insertHseAwarenessProgramSchema
>;
export type HseAwarenessProgram = typeof hseAwarenessProgramsTable.$inferSelect;
