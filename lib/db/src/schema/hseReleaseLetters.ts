import { pgTable, serial, integer, text, jsonb, timestamp, customType, check, index, foreignKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const binary = customType<{ data: Buffer }>({ dataType: () => "bytea" });

// Personnel are historical snapshots, not joins: changing the roster must
// never rewrite an approved or issued letter. ICs are excluded from list and
// audit responses; full documents require HSE edit access.
export const hseReleaseLettersTable = pgTable("hse_release_letters", {
  id: serial("id").primaryKey(),
  version: integer("version").notNull().default(1),
  status: text("status").notNull().default("Draft"),
  reference: text("reference").unique("hse_release_letters_reference_key"),
  document: jsonb("document").notNull(),
  templateSnapshot: jsonb("template_snapshot"),
  templatePdf: binary("template_pdf"),
  issuedPdf: binary("issued_pdf"),
  createdBy: integer("created_by").notNull(),
  approvedBy: integer("approved_by"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  issuedBy: integer("issued_by"),
  issuedAt: timestamp("issued_at", { withTimezone: true }),
  voidReason: text("void_reason"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  deletedBy: integer("deleted_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  check("release_letter_soft_delete", sql`(${table.deletedAt} IS NULL AND ${table.deletedBy} IS NULL) OR (${table.deletedAt} IS NOT NULL AND ${table.deletedBy} IS NOT NULL AND ${table.status} IN ('Draft','Voided'))`),
  index("hse_release_letters_active_date_idx").on(table.createdAt.desc(), table.id.desc()).where(sql`${table.deletedAt} IS NULL`),
  check("hse_release_letters_version_check", sql`${table.version} > 0`),
  check("hse_release_letters_status_check", sql`${table.status} IN ('Draft','Pending Approval','Approved','Issued','Voided')`),
  check("release_letter_issuance", sql`(${table.issuedAt} IS NULL AND ${table.issuedPdf} IS NULL AND ${table.status} <> 'Issued') OR (${table.reference} IS NOT NULL AND ${table.issuedAt} IS NOT NULL AND ${table.issuedPdf} IS NOT NULL AND ${table.status} IN ('Issued','Voided'))`),
  check("release_letter_approval", sql`${table.status} NOT IN ('Approved','Issued') OR (${table.approvedBy} IS NOT NULL AND ${table.approvedAt} IS NOT NULL AND ${table.templateSnapshot} IS NOT NULL AND ${table.templatePdf} IS NOT NULL)`),
  index("hse_release_letters_status_date_idx").on(table.status, table.createdAt.desc()),
]);

export const hseReleaseLetterCountersTable = pgTable("hse_release_letter_counters", {
  series: text("series").primaryKey(),
  value: integer("value").notNull(),
}, table => [check("hse_release_letter_counters_value_check", sql`${table.value} > 0`)]);

export const hseReleaseLetterAuditTable = pgTable("hse_release_letter_audit", {
  id: serial("id").primaryKey(),
  letterId: integer("letter_id").notNull(),
  actorId: integer("actor_id").notNull(),
  actorName: text("actor_name").notNull(),
  event: text("event").notNull(),
  details: jsonb("details").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  foreignKey({ name: "hse_release_letter_audit_letter_id_fkey", columns: [table.letterId], foreignColumns: [hseReleaseLettersTable.id] }),
  index("hse_release_letter_audit_letter_idx").on(table.letterId, table.id),
]);
