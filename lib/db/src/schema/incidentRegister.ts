import { pgTable, serial, bigserial, integer, text, date, timestamp, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { hseLocationsTable } from "./hseReference";

// General-purpose HSE case register. Feeds two dashboards (HSE General
// Indicator and Incident Reporting) from one table, filtered differently —
// deliberately not split into per-type tables, since the dashboards treat
// every incidentType as one register with different lenses on top.
//
// incidentType covers every case category shown across both dashboards,
// including ones that are actually good news when the count is zero
// (fatality, fire/explosion) — the count itself, not a status, is what's
// tracked; a record only exists here when something happened.
//
// severity: "low" | "medium" | "high" — the original three-tier scale, now a
// derived band of severityScore (1-5) rather than something the form asks for
// directly. See the severityScore comment below.
//
// referenceNo is free text, not auto-numbered — the existing screenshots
// show formats like "NM-2023-001", but the exact numbering convention
// wasn't specified, so this stays manually entered for now rather than
// guessing at a scheme.
export const incidentRegisterTable = pgTable("incident_register", {
  id: serial("id").primaryKey(),

  referenceNo: text("reference_no"),
  incidentDate: date("incident_date").notNull(),
  incidentType: text("incident_type").notNull(),
  location: text("location").notNull(),
  severity: text("severity").notNull().default("low"),

  /**
   * Severity on the 1-5 HIRARC scale, which is what the form now asks for and
   * what the incident risk matrix plots.
   *
   * Additive rather than a retype of `severity` above: that column holds
   * "low"/"medium"/"high" on live records, and turning it into an integer is a
   * drop-and-recreate to drizzle-kit — a production data event for a field that
   * can be expressed alongside instead. `severity` is kept in sync as the
   * three-tier band of this score (see `severityBandOf`) so everything still
   * reading the text column — search, the HSE General Indicator — keeps
   * working. Nullable because records made before the scale existed have no
   * score; reads fall back to the band mapping in `severityScoreOf`.
   */
  severityScore: integer("severity_score"),

  description: text("description").notNull(),
  investigator: text("investigator"),

  correctiveAction: text("corrective_action"),

  /**
   * The rest of the physical incident report form. All nullable and additive:
   * records made before these existed keep working untouched, and the two
   * dashboards fed by this table read only date/type/severity/status, so none
   * of them is affected by a gap here.
   *
   * incidentTime is text, not a `time` column — it is transcribed as written
   * on the form ("0930", "9.30 am"), the same choice the toolbox meeting
   * record makes, and nothing computes with it.
   *
   * propertyInvolved and injuries answer the form's "if yes, please state"
   * questions: null or blank means no, any text is the answer.
   */
  projectName: text("project_name"),
  incidentTime: text("incident_time"),
  immediateAction: text("immediate_action"),
  preventiveAction: text("preventive_action"),
  personnelInvolved: text("personnel_involved"),
  activityPerformed: text("activity_performed"),
  propertyInvolved: text("property_involved"),
  injuries: text("injuries"),

  status: text("status").notNull().default("open"), // "open" | "closed"
  closedAt: timestamp("closed_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  deletedBy: integer("deleted_by"),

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

export const INCIDENT_TYPES = [
  "first_aid_case",
  "medical_treatment_case",
  "lost_time_injury",
  "fatality",
  "fire_explosion",
  "loss_of_containment",
  "spill",
  "asset_damage",
  "zero_rules_violation",
  "regulatory_non_compliance",
  "occupational_disease",
  "security_infringement",
  "near_miss",
] as const;

// No public mutation API; database triggers protect append-only history.
export const incidentDeletionAuditTable = pgTable("incident_deletion_audit", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  incidentId: integer("incident_id").notNull().references(() => incidentRegisterTable.id).unique(),
  referenceNo: text("reference_no").notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }).notNull(),
  userId: integer("user_id").notNull(),
  username: text("username").notNull(),
  action: text("action").notNull(),
}, table => [check("incident_deletion_audit_action_check", sql`${table.action} = 'INCIDENT_DELETED'`)]);

/**
 * The 1-5 severity scale, worst last, as printed on the incident report form.
 * The labels are the scale — a bare number in a dropdown tells an investigator
 * nothing about where the line between 3 and 4 is.
 */
export const INCIDENT_SEVERITY_SCORES = [1, 2, 3, 4, 5] as const;

export const INCIDENT_SEVERITY_LABELS: Record<number, string> = {
  1: "1 — Negligible (no treatment needed)",
  2: "2 — Minor (first aid only)",
  3: "3 — Moderate (medical treatment, no lost time)",
  4: "4 — Major (lost time or disabling injury)",
  5: "5 — Catastrophic (fatality or permanent disability)",
};

/**
 * The legacy three-tier band a 1-5 score falls in, which is what the `severity`
 * text column keeps holding.
 */
export function severityBandOf(score: number): "low" | "medium" | "high" {
  if (score >= 4) return "high";
  if (score === 3) return "medium";
  return "low";
}

/**
 * The score to read for a record, scored or not.
 *
 * A record made before the 1-5 scale existed is placed at the middle of the
 * band it was filed under rather than dropped from the matrix: "high" is a
 * statement about severity, and a matrix that silently omits the high-severity
 * cases is worse than one that places them approximately. Anything scored
 * since wins over the band.
 */
export function severityScoreOf(row: {
  severityScore?: number | null;
  severity?: string | null;
}): number {
  if (row.severityScore != null) return row.severityScore;
  switch ((row.severity ?? "").toLowerCase()) {
    case "high":
      return 4;
    case "medium":
      return 3;
    default:
      return 2;
  }
}

export const insertIncidentRegisterSchema = createInsertSchema(
  incidentRegisterTable,
)
  .omit({
    id: true,
    status: true,
    closedAt: true,
    deletedAt: true,
    deletedBy: true,
    createdAt: true,
    updatedAt: true,
  })
  .extend({
    incidentType: z.enum(INCIDENT_TYPES),
    /**
     * Optional on the way in: the form sends `severityScore`, and the server
     * derives this band from it (routes/incidentRegister.ts). Still accepted
     * directly so the CSV import, which carries the three-tier word, keeps
     * working untouched.
     */
    severity: z.enum(["low", "medium", "high"]).optional(),
    /**
     * Nullable rather than required: editing a record filed before the scale
     * existed merges the stored row, and that row has no score to merge.
     */
    severityScore: z
      .number()
      .int()
      .min(1)
      .max(5)
      .nullable()
      .optional(),
  });

export type InsertIncidentRegister = z.infer<
  typeof insertIncidentRegisterSchema
>;
export type IncidentRegister = typeof incidentRegisterTable.$inferSelect;
