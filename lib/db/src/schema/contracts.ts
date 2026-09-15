import { boolean, integer, pgTable, serial, text } from "drizzle-orm/pg-core";

/**
 * Read-only snapshot of ODOS contracts — only the columns HSE reads.
 *
 * Column names and types match ODOS's `contracts` table exactly, so the
 * exported CSV loads straight in and existing ids keep resolving. Rows are
 * replaced by re-running the import, never edited here.
 * `parentContractId === null` means a master contract; non-null is an SRF.
 */
export const contractsTable = pgTable("contracts", {
  id: serial("id").primaryKey(),
  parentContractId: integer("parent_contract_id"),
  plant: text("plant"),
  ctrNumber: text("ctr_number"),
  client: text("client"),
  contractStartDate: text("contract_start_date"),
  contractEndDate: text("contract_end_date"),
  description: text("description"),
  cancelled: boolean("cancelled").notNull().default(false),
});

export type Contract = typeof contractsTable.$inferSelect;
