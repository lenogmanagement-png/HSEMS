import { pgTable, serial, integer, text, date, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { hseLocationsTable } from "./hseReference";
import { optionalDateInput } from "./fields";

// Planned inspections of work activity on an actual ongoing contract —
// distinct from UAUC, which logs unplanned, random events. contractId
// references the real contracts table, same pattern as safe_manhours.
//
// type: "audit" | "routine" — which the Audit and Inspection dashboard
// distinguishes in its report table. Added after the fact; existing
// rows default to "routine" since that's the more common case, not
// because it's necessarily correct for any specific past record.
//
// result: "pass" | "fail". On fail, corrective action, preventive
// action, and both due dates are required, AND an Open Action Item is
// automatically created referencing this record (sourceType "inspection").
// caseStatus tracks that linkage from this side: "open" while the case
// is unresolved, "closed" once the linked Open Action Item is closed —
// closing happens in Open Action Item and cascades back here, it is
// never set directly from the Inspection Schedule form.
export const inspectionScheduleTable = pgTable("inspection_schedule", {
  id: serial("id").primaryKey(),
  /**
   * Made nullable when HSE MS added the location dimension, for the same
   * reason as `safe_manhours.contract_id`: an inspection happens at a site,
   * and HQ, workshop and shared-facility inspections belong to no contract.
   * Widening to nullable only permits more, so existing contract-scoped rows
   * are unaffected.
   */
  contractId: integer("contract_id"),

  inspectionDate: date("inspection_date").notNull(),
  type: text("type").notNull().default("routine"), // "audit" | "routine"
  /**
   * What was inspected — Toolbox Talk, Site, PPE, Fire Extinguisher, PTW.
   * A separate axis from `type` above, which says whether the visit was an
   * audit or a routine round. Plain text rather than an enum: the list is a
   * presentation choice expected to grow, and a text column absorbs a new
   * entry without a schema push. Nullable and additive — rows recorded
   * before it existed simply have none.
   */
  inspectionType: text("inspection_type"),
  workActivity: text("work_activity").notNull(),
  location: text("location"),

  /**
   * The spot within the location — a unit, a workshop, a bay. Free text on
   * purpose, the same choice `uauc_reports.sub_location` makes: the Location
   * Register names sites, and what sits inside one is neither worth
   * registering nor stable enough to pick from a list.
   *
   * Distinct from `area` above, which is a field on the printed PPE form
   * (F28) rather than a split of Location.
   *
   * Nullable and additive; rows recorded before it existed keep working.
   */
  subLocation: text("sub_location"),

  inspectedBy: text("inspected_by"),
  /**
   * Asked for by the PPE inspection form, which records when the inspection
   * happened and who ran it. Free text time, as written on the form. Nullable
   * and additive — every other inspection type simply leaves them empty.
   */
  inspectionTime: text("inspection_time"),
  /** Site Inspection project/activity title; historical records remain NULL. */
  projectTitle: text("project_title"),
  ledBy: text("led_by"),
  /**
   * The area of the site, printed above Location on LENOG-ISO-HSE-F28. A
   * coarser bearing than `location` rather than a replacement for it — the
   * paper form asks for both. Nullable and additive, like the two above.
   */
  area: text("area"),
  /** Signed off at the foot of the site inspection form. */
  preparedBy: text("prepared_by"),

  /**
   * Reference number printed on the controlled form. Null means "use the
   * derived one" — see hse-form-ref.ts, which composes it from the form code,
   * the record's month and its id. Stored only when an HSE super admin
   * overrides it, so the default costs nothing and an override is explicit
   * and permanent. Never written through the ordinary edit form: the route
   * has its own endpoint behind requireHseSuperAdmin.
   */
  refNo: text("ref_no"),

  finding: text("finding").notNull(),
  result: text("result").notNull(), // "pass" | "fail"

  correctiveActionImmediate: text("corrective_action_immediate"),
  correctiveActionDueDate: date("corrective_action_due_date"),
  preventiveAction: text("preventive_action"),
  preventiveActionDueDate: date("preventive_action_due_date"),

  caseStatus: text("case_status"), // null when result is "pass" — no case exists; "open" | "closed" when "fail"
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

export const insertInspectionScheduleSchema = createInsertSchema(inspectionScheduleTable)
  .omit({ id: true, caseStatus: true, caseClosedAt: true, createdAt: true, updatedAt: true })
  .extend({
    type: z.enum(["audit", "routine"]),
    result: z.enum(["pass", "fail"]),
    // The edit form sends "" for a due date that was never filled in — on a
    // passing inspection that is every save. See optionalDateInput. The
    // "required when Fail" check below is unaffected: null is falsy too.
    correctiveActionDueDate: optionalDateInput,
    preventiveActionDueDate: optionalDateInput,
    // Not nullable in the table, so "" would reach Postgres as a bad date
    // literal rather than a validation error the client can show.
    inspectionDate: z.string().min(1, "Inspection date is required"),
  })
  .superRefine((val, ctx) => {
    // The PPE and Site inspection forms record their non-compliances per
    // checklist item — and the site form carries its own list of audit
    // findings, each with its own corrective action, owner and status.
    // Demanding one corrective and one preventive action for the whole form
    // would be the wrong shape, so the requirement below applies only to the
    // inspection types that carry a single finding.
    if (
      val.inspectionType === "PPE Inspection" ||
      val.inspectionType === "Site Inspection"
    ) {
      return;
    }
    if (val.result === "fail") {
      const need = (field: keyof typeof val, label: string) => {
        if (!val[field]) ctx.addIssue({ code: "custom", path: [field], message: `${label} is required when the result is Fail` });
      };
      need("correctiveActionImmediate", "Corrective action");
      need("correctiveActionDueDate", "Corrective action due date");
      need("preventiveAction", "Preventive action");
      need("preventiveActionDueDate", "Preventive action due date");
    }
  });

export type InsertInspectionSchedule = z.infer<typeof insertInspectionScheduleSchema>;
export type InspectionSchedule = typeof inspectionScheduleTable.$inferSelect;
