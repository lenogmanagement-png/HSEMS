import { pgTable, text, serial, integer, date, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

// specification: "plant_entry" | "wah" | "confined_space" | "all"
//   plant_entry     — no specialty validity dates required
//   wah             — requires wahValidity
//   confined_space  — requires confinedSpaceValidity
//   all             — requires workLeader, receivingAuthority, confinedSpace, wah, shoc
//
// PIMS validity is NOT stored — it is derived as the earliest of
// ogspValidity, cidbValidity, medicalValidity, eVettingValidity,
// safetyBriefingValidity, computed on read so it never goes stale.
//
// workLeaderValidity, receivingAuthorityValidity, confinedSpaceValidity,
// wahValidity, shocValidity are independent certificates — each only
// tracks whether that specific certificate is still usable, they are
// never rolled into the PIMS calculation.

export const hseManpowerTable = pgTable("hse_manpower", {
  /**
   * Link to the canonical `employees` record. Nullable and additive: the
   * name/nric columns beside it keep working untouched, so unlinked rows
   * behave exactly as before. Reads should prefer the joined employee where
   * this is set and fall back to the local columns where it is not.
   */
  // Was a foreign key to ODOS's employees table; HSEMS holds no employee
  // records, so this is kept only as the ODOS id for reference.
  employeeId: integer("employee_id"),

  id: serial("id").primaryKey(),

  name: text("name").notNull(),
  nric: text("nric").notNull(),
  phone: text("phone").notNull(),
  contractAttachedTo: text("contract_attached_to"), // free text, not a foreign key — HSE tracks this independently of Operation's contract records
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

  /**
   * Set when the person leaves the roster's scope. Additive and nullable so
   * every existing row stays active — archiving is a reversible hide, not a
   * delete, and the certificate history is kept for audit either way.
   */
  archivedAt: timestamp("archived_at", { withTimezone: true }),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

const specificationEnum = z.enum(["plant_entry", "wah", "confined_space", "all"]);

export const insertHseManpowerSchema = createInsertSchema(hseManpowerTable)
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

export type InsertHseManpower = z.infer<typeof insertHseManpowerSchema>;
export type HseManpower = typeof hseManpowerTable.$inferSelect;
