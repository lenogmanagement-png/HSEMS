import {
  pgTable,
  text,
  serial,
  integer,
  boolean,
  date,
  timestamp,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { hseLocationsTable } from "./hseReference";
import { optionalDateInput } from "./fields";

// This is a documentation record, transcribed from a physical UAUC form
// into the system by whichever HSE user has it in hand. No submitter
// restriction beyond HSE module access itself, and no linkage to the
// hse_manpower registry — company/reporter are free text.
//
// status: "open" | "closed" — closing sets dateReportClosed.
//
// classification: "unsafe_act" | "unsafe_condition" | "safe_act" — the
// three-way split the UAUC Summary dashboard's classification donut and
// KPI tiles are built on. checklistCategory (PPE, Housekeeping,
// Ergonomics, etc.) drives the "Top Checklist Categories" chart. Both
// added after the fact; existing rows will have neither set until
// backfilled, which the dashboard should treat as "uncategorized" rather
// than erroring.
export const uaucReportsTable = pgTable("uauc_reports", {
  id: serial("id").primaryKey(),

  observationDate: date("observation_date").notNull(),
  company: text("company").notNull(),
  reporter: text("reporter").notNull(),
  activityDuringObservation: text("activity_during_observation").notNull(),
  location: text("location").notNull(),

  /**
   * The spot within the location — a line, a level, a room. Free text on
   * purpose: the Location Register names sites, and what sits inside a site
   * is neither worth registering nor stable enough to pick from a list.
   *
   * Nullable and additive; every row recorded before it existed keeps working
   * with the location alone.
   */
  subLocation: text("sub_location"),
  observation: text("observation").notNull(), // description of the unsafe act / unsafe condition itself

  classification: text("classification"), // "unsafe_act" | "unsafe_condition" | "safe_act"
  checklistCategory: text("checklist_category"),

  /**
   * caseSpecific — the work category the observation sits in (Scaffolding,
   * Working at Height, Permit to Work, …).
   * gaps — the specific control found missing (TAG, SPILL KIT, WAH TRAINING, …).
   *
   * Both plain text rather than enums: the option lists are presentation
   * choices that are expected to grow, and a text column absorbs a new entry
   * without a schema push. The lists the form offers live client-side in
   * artifacts/data-app/src/lib/uauc-api.ts. Nullable and additive — existing
   * rows keep working with neither set.
   */
  caseSpecific: text("case_specific"),
  gaps: text("gaps"),

  stopWork: boolean("stop_work").notNull().default(false),
  correctiveActionImmediate: text("corrective_action_immediate"),

  status: text("status").notNull().default("open"), // "open" | "closed"
  dateReportClosed: date("date_report_closed"),

  /**

   * Site this record belongs to. Nullable and additive: the free-text

   * location column beside it (where there is one) keeps working untouched,

   * so existing rows behave exactly as before and can be matched to a site

   * over time. Reads should prefer the joined location where this is set.

   */

  locationId: integer("location_id").references(() => hseLocationsTable.id, {

    onDelete: "set null",

  }),


  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const UAUC_CLASSIFICATIONS = [
  "unsafe_act",
  "unsafe_condition",
  "safe_act",
] as const;
export const UAUC_CHECKLIST_CATEGORIES = [
  "PPE",
  "Workplace / Layout",
  "Good Observation",
  "Good Attitude",
  "Unsafe Behaviour",
  "Attitude",
  "Ergonomics",
  "Housekeeping",
  "Equipment & Tool",
  "Chemical Management",
] as const;

export const insertUaucReportSchema = createInsertSchema(uaucReportsTable)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    status: z.enum(["open", "closed"]),
    classification: z.enum(UAUC_CLASSIFICATIONS).optional().nullable(),
    checklistCategory: z.string().optional().nullable(),
    // The form sends "" for an open report, which reaches Postgres as an
    // invalid date literal — see optionalDateInput. The superRefine below
    // still catches a closed report with no date, since null is falsy too.
    dateReportClosed: optionalDateInput,
  })
  .superRefine((val, ctx) => {
    if (val.status === "closed" && !val.dateReportClosed) {
      ctx.addIssue({
        code: "custom",
        path: ["dateReportClosed"],
        message: "Date report closed is required when status is closed",
      });
    }
  });

export type InsertUaucReport = z.infer<typeof insertUaucReportSchema>;
export type UaucReport = typeof uaucReportsTable.$inferSelect;
