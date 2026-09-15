import { pgTable, serial, text, integer, date, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { hseLocationsTable } from "./hseReference";

/**
 * HIRARC risk register — Hazard Identification, Risk Assessment and Risk Control.
 *
 * `likelihood` and `severity` are each 1–5 and their product is the risk
 * score. The resulting band (Low / Medium / High / Critical) is **not stored**:
 * it is computed on every read from the two numbers, exactly like HSE's
 * `pimsValidity` and open-action-item `overdue`. Storing it would let the band
 * drift out of step with the numbers it is supposed to summarise the moment
 * someone edits one without the other.
 *
 * Rows are never deleted; a control that is no longer relevant is set to
 * `status = "closed"` so the assessment history survives an audit.
 */
export const hseRiskRegisterTable = pgTable("hse_risk_register", {
  id: serial("id").primaryKey(),
  /** Human reference, e.g. "HR-001". Unique so it can be cited in a report. */
  ref: text("ref").notNull().unique(),
  /**
   * Which kind of assessment this entry is. Both HIRARC and JHSA identify a
   * hazard, score it and record controls, so they share this table and differ
   * only by the method that produced them — one register, filtered two ways,
   * rather than two tables that would have to be kept identical.
   *
   * Additive with a default, per the repo's preference over in-place changes:
   * every existing row is a HIRARC entry, which is what this register held
   * before the split.
   */
  assessmentType: text("assessment_type").notNull().default("hirarc"),
  locationId: integer("location_id").references(() => hseLocationsTable.id, {
    onDelete: "set null",
  }),
  activity: text("activity").notNull(),
  hazard: text("hazard").notNull(),
  /** Who or what is harmed — people, environment, asset, reputation. */
  affects: text("affects"),
  likelihood: integer("likelihood").notNull(), // 1–5
  severity: integer("severity").notNull(), // 1–5
  existingControls: text("existing_controls"),
  additionalControls: text("additional_controls"),
  /**
   * Residual likelihood/severity after the additional controls are in place.
   * Nullable — an assessment that has not been re-scored yet is normal, and a
   * null here is meaningfully different from "no reduction achieved".
   */
  residualLikelihood: integer("residual_likelihood"),
  residualSeverity: integer("residual_severity"),
  owner: text("owner"),
  reviewDate: date("review_date"),
  status: text("status").notNull().default("active"), // active | closed
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** HIRARC and JHSA — the two assessment methods this register records. */
export const RISK_ASSESSMENT_TYPES = ["hirarc", "jhsa"] as const;
export type RiskAssessmentType = (typeof RISK_ASSESSMENT_TYPES)[number];

export const insertHseRiskSchema = createInsertSchema(hseRiskRegisterTable, {
  assessmentType: (s) => s.refine(
    (v): v is RiskAssessmentType =>
      (RISK_ASSESSMENT_TYPES as readonly string[]).includes(v),
    { message: `assessmentType must be one of: ${RISK_ASSESSMENT_TYPES.join(", ")}` },
  ),
});
export type HseRisk = typeof hseRiskRegisterTable.$inferSelect;

/**
 * Risk banding, shared by the API and the frontend so one definition drives
 * both. Thresholds match the source register: score >= 10 reads High there
 * (4x3 and 2x5 are both High, 3x3 and 4x2 both Medium).
 */
export function riskBand(likelihood: number, severity: number): {
  score: number;
  band: "Low" | "Medium" | "High" | "Critical";
} {
  const score = likelihood * severity;
  const band =
    score >= 20 ? "Critical" : score >= 10 ? "High" : score >= 5 ? "Medium" : "Low";
  return { score, band };
}
