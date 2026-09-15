import {
  pgTable,
  serial,
  integer,
  numeric,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { hseLocationsTable } from "./hseReference";

// One row per contract, month, and workforce type. Re-saving the same
// contract/year/month/workforceType updates that figure in place
// (upsert) — no history is kept, per an explicit "no logging needed"
// decision. contractId references the existing contracts table
// deliberately, unlike hse_manpower, this data is meant to track real,
// existing contracts, not a standalone HSE list.
//
// workforceType: "contract" | "freelance" | "full_time" — the same
// contract's manhours can be split across all three if it has a mix of
// staffing arrangements; added after the fact, existing rows default to
// "contract" since that's the majority case in this app already, not
// because it's necessarily correct for any specific past record.
export const safeManhoursTable = pgTable(
  "safe_manhours",
  {
    id: serial("id").primaryKey(),
    /**
     * Made nullable when HSE MS added the location dimension. Manhours are
     * reported per site, and a site's hours are not always attributable to one
     * contract — HQ and shared facilities have none at all. Widening to
     * nullable only permits more than before, so every existing row and every
     * contract-scoped entry keeps working unchanged.
     */
    contractId: integer("contract_id"),
    /**
     * Set instead of contractId when the hours belong to a contract HSE added
     * directly in this module — see safe_manhours_projects. Exactly one of the
     * two is set; the grid picks the target accordingly on save.
     */
    projectId: integer("project_id"),
    year: integer("year").notNull(),
    month: integer("month").notNull(), // 1–12
    workforceType: text("workforce_type").notNull().default("contract"),
    manhours: numeric("manhours", { precision: 14, scale: 2 }).notNull(),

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
  },
  (table) => ({
    oneEntryPerContractMonthWorkforce: unique().on(
      table.contractId,
      table.year,
      table.month,
      table.workforceType,
    ),
    // Its own unique, because Postgres treats NULLs as distinct: with
    // contractId null on every HSE-added row, the constraint above would let
    // the same project/month/workforce be inserted twice.
    // Column order matches how `drizzle-kit` reads the constraint back from
    // the database (the table's physical order), not how it reads aloud — see
    // the long note on `hr_offer_letters` for why. Declared the natural way,
    // every push proposes re-adding a constraint that is already there and
    // stops on a prompt. The name is pinned for the same reason: it is
    // generated from the column order, and reordering would change it.
    oneEntryPerProjectMonthWorkforce: unique(
      "safe_manhours_project_id_year_month_workforce_type_unique",
    ).on(table.year, table.month, table.workforceType, table.projectId),
  }),
);

export const insertSafeManhoursSchema = createInsertSchema(safeManhoursTable)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    month: z.number().int().min(1).max(12),
    workforceType: z.enum(["contract", "freelance", "full_time"]),
    manhours: z.coerce.number().min(0),
  });

export type InsertSafeManhours = z.infer<typeof insertSafeManhoursSchema>;
export type SafeManhours = typeof safeManhoursTable.$inferSelect;
