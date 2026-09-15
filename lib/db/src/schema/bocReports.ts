import { pgTable, serial, integer, text, date, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { hseLocationsTable } from "./hseReference";

// Client issued CAPA for HSE non-compliance caught on site — intake
// fields only, exactly as specified. No points/merit-demerit scale is
// stored here, per an explicit decision — clients define their own
// scale and this system only tracks whether the case is resolved.
//
// caseStatus mirrors inspection_schedule's pattern: null until an Open
// Action Item is created from this record, "open"/"closed" once one
// exists — set from Open Action Item's close action, not directly here.
export const bocReportsTable = pgTable("boc_reports", {
  id: serial("id").primaryKey(),

  bocDate: date("boc_date").notNull(),
  workerName: text("worker_name").notNull(),
  workerIc: text("worker_ic").notNull(),
  area: text("area").notNull(),
  unit: text("unit").notNull(),
  location: text("location").notNull(),
  bocTime: text("boc_time").notNull(), // "HH:MM", stored as text to match how the client's own BOC forms record it

  behaviour: text("behaviour").notNull(), // "desired" | "undesired"
  category: text("category").notNull(),

  /**
   * rate — the client's severity call on the observation: Low, Moderate,
   * Minor, Major. Text rather than an enum for the same reason as the
   * category lists elsewhere in HSE: the scale is the client's and may
   * change without a schema push.
   * findings — what was actually observed.
   * action — what PCM asked of the worker or personnel on the spot.
   *
   * All nullable and additive; records made before these existed keep working.
   */
  rate: text("rate"),
  findings: text("findings"),
  action: text("action"),

  // Set to "open" the moment a BOC is recorded — a BOC *is* an open case, and
  // waiting for someone to raise an action item left every new record showing
  // no status at all. Closed either by closing a linked Open Action Item
  // (cascade, see routes/openActionItems.ts) or directly from the register.
  // Rows predating this default still read null and are treated as open.
  caseStatus: text("case_status"),
  caseClosedAt: timestamp("case_closed_at", { withTimezone: true }),

  /**

   * Site this record belongs to. Nullable and additive: the free-text

   * location column beside it (where there is one) keeps working untouched,

   * so existing rows behave exactly as before and can be matched to a site

   * over time. Reads should prefer the joined location where this is set.

   */

  locationId: integer("location_id").references(() => hseLocationsTable.id, {

    onDelete: "set null",

  }),


  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const BOC_CATEGORIES = [
  "General HSE", "PPE", "WAH", "PTW", "Regulatory Non-Compliance",
  "HSE Incident Investigation", "Behaviour Safety", "Prohibited items",
  "Ignition Source Control", "Process Safety",
] as const;

export const BOC_RATES = ["Low", "Moderate", "Minor", "Major"] as const;

export const insertBocReportSchema = createInsertSchema(bocReportsTable)
  .omit({ id: true, caseStatus: true, caseClosedAt: true, createdAt: true, updatedAt: true })
  .extend({
    behaviour: z.enum(["desired", "undesired"]),
    category: z.enum(BOC_CATEGORIES),
    rate: z.enum(BOC_RATES).optional().nullable(),
  });

export type InsertBocReport = z.infer<typeof insertBocReportSchema>;
export type BocReport = typeof bocReportsTable.$inferSelect;
