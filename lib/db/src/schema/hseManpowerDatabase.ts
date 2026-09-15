import { pgTable, text, serial, integer, date, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Manpower Database — the HSE Admin sub-module that mirrors Manpower Plant
 * Entry Monitoring field for field, but keeps its own records.
 *
 * Deliberately a separate table rather than a second view over
 * `hse_manpower`: nothing here feeds the HSE dashboard, so its rows must not
 * be able to reach the readiness rollups in routes/hseDashboard.ts, which
 * query `hse_manpower` by name. Keeping the two apart is what makes that
 * guarantee structural instead of a filter someone can forget.
 *
 * Every column rule from `hse_manpower` applies unchanged here — see
 * schema/hseManpower.ts for the specification/PIMS semantics; PIMS validity
 * is likewise derived on read, never stored.
 */
export const hseManpowerDatabaseTable = pgTable("hse_manpower_database", {
  id: serial("id").primaryKey(),

  /** Link to the canonical `employees` record. Nullable — see hseManpower.ts. */
  // Was a foreign key to ODOS's employees table; HSEMS holds no employee
  // records, so this is kept only as the ODOS id for reference.
  employeeId: integer("employee_id"),

  name: text("name").notNull(),
  nric: text("nric").notNull(),
  phone: text("phone").notNull(),
  contractAttachedTo: text("contract_attached_to"), // free text, not a foreign key
  position: text("position").notNull(),

  specification: text("specification").notNull(), // plant_entry | wah | confined_space | all

  ogspValidity: date("ogsp_validity"),
  cidbValidity: date("cidb_validity"),
  medicalValidity: date("medical_validity"),
  eVettingValidity: date("e_vetting_validity"),
  safetyBriefingValidity: date("safety_briefing_validity"),

  workLeaderValidity: date("work_leader_validity"),
  receivingAuthorityValidity: date("receiving_authority_validity"),
  confinedSpaceValidity: date("confined_space_validity"),
  wahValidity: date("wah_validity"),
  shocValidity: date("shoc_validity"),

  /** Set when the person leaves scope — a reversible hide, not a delete. */
  archivedAt: timestamp("archived_at", { withTimezone: true }),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

const specificationEnum = z.enum(["plant_entry", "wah", "confined_space", "all"]);

export const insertHseManpowerDatabaseSchema = createInsertSchema(hseManpowerDatabaseTable)
  .omit({ id: true, createdAt: true, updatedAt: true, archivedAt: true })
  .extend({ specification: specificationEnum })
  .superRefine((val, ctx) => {
    const requireDate = (field: keyof typeof val, label: string) => {
      if (!val[field]) {
        ctx.addIssue({ code: "custom", path: [field], message: `${label} validity date is required for this specification` });
      }
    };
    if (val.specification === "wah" || val.specification === "all") {
      requireDate("wahValidity", "WAH");
    }
    if (val.specification === "confined_space" || val.specification === "all") {
      requireDate("confinedSpaceValidity", "Confined Space");
    }
    if (val.specification === "all") {
      requireDate("workLeaderValidity", "Work Leader");
      requireDate("receivingAuthorityValidity", "Receiving Authority");
      requireDate("shocValidity", "SHOC");
    }
  });

export type InsertHseManpowerDatabase = z.infer<typeof insertHseManpowerDatabaseSchema>;
export type HseManpowerDatabase = typeof hseManpowerDatabaseTable.$inferSelect;
