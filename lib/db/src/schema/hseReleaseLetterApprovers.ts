import { pgTable, serial, integer, text, boolean, timestamp, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// Explicit userId binds a selected signatory to a portal-linked HSE account.
// The mapping grants no role or module permission; approval checks both.
export const hseReleaseLetterApproversTable = pgTable("hse_release_letter_approvers", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  position: text("position").notNull(),
  userId: integer("user_id"),
  active: boolean("active").notNull().default(true),
  version: integer("version").notNull().default(1),
  updatedBy: integer("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  check("hse_release_letter_approvers_name_check", sql`length(trim(${table.name})) BETWEEN 1 AND 200`),
  check("hse_release_letter_approvers_position_check", sql`length(trim(${table.position})) BETWEEN 1 AND 150`),
  check("hse_release_letter_approvers_version_check", sql`${table.version} > 0`),
]);
