import { pgTable, serial, integer, text, jsonb, timestamp, customType, check, index, foreignKey, unique } from "drizzle-orm/pg-core";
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

// Separately retained immutable documents; never replace issuedPdf on the parent.
export const hseReleaseLetterSignedRevisionsTable = pgTable("hse_release_letter_signed_revisions", {
  id: serial("id").primaryKey(),
  letterId: integer("letter_id").notNull().references(() => hseReleaseLettersTable.id),
  revision: integer("revision").notNull(),
  pdf: binary("pdf").notNull(),
  sha256: text("sha256").notNull(),
  originalSha256: text("original_sha256").notNull(),
  authorizationReference: text("authorization_reference").notNull(),
  reason: text("reason").notNull(),
  signatureSha256: text("signature_sha256").notNull(),
  signatoryName: text("signatory_name").notNull(),
  signatoryPosition: text("signatory_position").notNull(),
  createdBy: integer("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  unique("hse_release_letter_signed_revisions_letter_id_revision_key").on(table.letterId, table.revision),
  check("hse_release_letter_signed_revisions_revision_check", sql`${table.revision} > 0`),
  check("hse_release_letter_signed_revisions_sha256_check", sql`${table.sha256} ~ '^[a-f0-9]{64}$'`),
  check("hse_release_letter_signed_revisions_original_sha256_check", sql`${table.originalSha256} ~ '^[a-f0-9]{64}$'`),
  check("hse_release_letter_signed_revisions_signature_sha256_check", sql`${table.signatureSha256} ~ '^[a-f0-9]{64}$'`),
  check("hse_release_letter_signed_revisions_authorization_reference_check", sql`length(trim(${table.authorizationReference})) BETWEEN 3 AND 500`),
  check("hse_release_letter_signed_revisions_reason_check", sql`length(trim(${table.reason})) BETWEEN 3 AND 2000`),
]);
