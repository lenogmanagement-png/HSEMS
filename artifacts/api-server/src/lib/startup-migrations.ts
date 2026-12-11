import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
export const startupMigrations = ["005_ppe_evaluation_version", "006_ppe_submission_retries", "007_release_letter_signed_revisions", "008_release_letter_account_linking", "009_incident_soft_deletion", "010_site_inspection_project_title", "011_hse_training", "012_hse_training_qr_attendance", "013_hse_training_attendance_import", "014_hse_training_import_previews", "015_hse_training_participant_types", "016_hse_ppe_stock_adjustments", "017_hse_ppe_qr_collection", "018_hse_ppe_adjustment_constraints", "020_hse_matrix_phase1", "021_hse_matrix_frequency_validation", "022_hse_training_vendor_participant", "023_hse_toolbox_photo_files", "024_hse_pims_reminders", "025_hse_pims_reminder_history_index", "026_tutorial_progress"] as const;
const migrationsDirectory = existsSync(new URL("./migrations/",import.meta.url))
  ? new URL("./migrations/",import.meta.url) : new URL("../../../../lib/db/migrations/",import.meta.url);

// Uses the same pool as application requests. Serializes concurrent deployments,
// commits all pending DDL atomically, and refuses to serve on migration failure.
export async function applyStartupMigrations(pool: Pick<Pool, "connect">) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '30s'");
    await client.query("SET LOCAL statement_timeout = '60s'");
    await client.query("SELECT pg_advisory_xact_lock(784930122)");
    await client.query(`CREATE TABLE IF NOT EXISTS hse_application_migrations (
      name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    for (const name of startupMigrations) {
      const sql = await readFile(new URL(`${name}.sql`,migrationsDirectory),"utf8");
      const hash = createHash("sha256").update(sql).digest("hex");
      const previous = await client.query("SELECT sha256 FROM hse_application_migrations WHERE name=$1", [name]);
      if (previous.rowCount) {
        if (previous.rows[0].sha256 !== hash) throw new Error(`Recorded migration checksum mismatch: ${name}`);
        continue;
      }
      await client.query(sql);
      await client.query("INSERT INTO hse_application_migrations(name,sha256) VALUES($1,$2)", [name, hash]);
    }
    // Detect incompatible pre-existing objects rather than silently marking them ready.
    const column = await client.query(`SELECT a.atttypid='integer'::regtype AND NOT a.attnotnull AND d.oid IS NULL AS valid
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
      WHERE a.attrelid='ppe_inspection_items'::regclass AND a.attname='evaluation_version' AND NOT a.attisdropped`);
    if (!column.rows[0]?.valid) throw new Error("Incompatible PPE evaluation version column");
    const expectedTables: Record<string, Record<string,string>> = {
      hse_manpower: { pims_expiry_date: "date" },
      hse_pims_reminder_settings: { id: "integer", enabled: "boolean" },
      hse_pims_reminder_recipients: { id: "integer", phone: "text", wants_whatsapp: "boolean", whatsapp_opted_in_at: "timestamp with time zone" },
      hse_pims_reminder_history: { manpower_id: "integer", expiry_date: "date", recipient_id: "integer", milestone: "integer", status: "text" },
      hse_toolbox_photo_files: { photo_id: "integer", content: "bytea" },
      hse_matrix_job_categories: { id: "uuid", name: "text", version: "integer", archived_at: "timestamp with time zone" },
      hse_matrix_positions: { id: "uuid", category_id: "uuid", name: "text", version: "integer", archived_at: "timestamp with time zone" },
      hse_matrix_training_types: { id: "uuid", name: "text", frequency_value: "numeric", frequency_unit: "text", remarks: "text" },
      hse_matrix_requirements: { position_id: "uuid", training_type_id: "uuid", updated_by: "integer" },
      hse_ppe_qr_config: { id: "integer", token: "text", active: "boolean", public_url: "text", verified_at: "timestamp with time zone" },
      hse_ppe_qr_requests: { id: "uuid", reference: "text", submission_id: "uuid", identity_encrypted: "text", phone_encrypted: "text", status: "text", manpower_id: "integer" },
      hse_ppe_qr_lines: { request_id: "uuid", item_id: "integer", quantity: "integer" },
      hse_ppe_qr_audit: { id: "integer", action: "text", request_id: "uuid" },
      hse_ppe_qr_rate_limits: { key: "text", attempts: "integer", expires_at: "timestamp with time zone" },
      hse_ppe_issuance: { qr_request_id: "uuid", issuance_reference: "text", issuance_method: "text", issued_at: "timestamp with time zone", confirmed_by: "integer" },
      hse_ppe_items: { stock_revision: "bigint" },
      hse_ppe_adjustments: { id: "integer", item_id: "integer", location_id: "integer", previous_quantity: "integer", new_quantity: "integer", difference: "integer", reason: "text", adjusted_by: "integer", adjusted_by_name: "text", adjusted_at: "timestamp with time zone", request_id: "uuid", expected_revision: "text" },
      hse_training_registration: { session_id: "uuid", token: "text", attendance_open: "boolean" },
      hse_training_attendance: { id: "uuid", session_id: "uuid", identification: "text", status: "text", manpower_id: "integer" },
      hse_training_attendance_audit: { id: "uuid", session_id: "uuid", attendance_id: "uuid", actor_id: "integer", after: "jsonb" },
      hse_training_attendance_import_previews: { proof_hash: "text", session_id: "uuid", actor_id: "integer", file_hash: "text", expires_at: "timestamp with time zone" },
      hse_training_attendance_rate_limits: { key: "text", attempts: "integer", expires_at: "timestamp with time zone" },
      hse_training_sessions: { id: "uuid", reference_no: "text", training_date: "date", version: "integer", archived_at: "timestamp with time zone" },
      hse_training_audit: { id: "uuid", session_id: "uuid", actor_id: "integer", after: "jsonb" },
      inspection_schedule: { project_title: "text" },
      incident_register: { deleted_at: "timestamp with time zone", deleted_by: "integer" },
      incident_deletion_audit: { id: "bigint", incident_id: "integer", reference_no: "text", deleted_at: "timestamp with time zone", user_id: "integer", username: "text", action: "text" },
      ppe_inspection_submissions: { actor_id: "integer",submission_id: "uuid",payload_hash: "text",inspection_id: "integer",created_at: "timestamp with time zone" },
      hse_release_letter_signed_revisions: { id: "integer",letter_id: "integer",revision: "integer",pdf: "bytea",sha256: "text",original_sha256: "text",authorization_reference: "text",reason: "text",signature_sha256: "text",signatory_name: "text",signatory_position: "text",created_by: "integer",created_at: "timestamp with time zone" },
      hse_release_letter_account_links: { token_hash: "text",approver_id: "integer",approver_version: "integer",requested_by: "integer",claimed_by: "integer",expires_at: "timestamp with time zone",completed_at: "timestamp with time zone",created_at: "timestamp with time zone" },
      tutorial_progress: { user_id: "integer", lesson_id: "text", completed_at: "timestamp with time zone" },
      hse_release_letter_account_link_audit: { id: "bigint",approver_id: "integer",actor_id: "integer",previous_user_id: "integer",linked_user_id: "integer",action: "text",created_at: "timestamp with time zone" },
    };
    for (const [table,columns] of Object.entries(expectedTables)) {
      const actual = await client.query(`SELECT attname,format_type(atttypid,atttypmod) AS type FROM pg_attribute
        WHERE attrelid=to_regclass($1) AND attnum>0 AND NOT attisdropped`,[table]);
      for (const [name,type] of Object.entries(columns)) {
        if (!actual.rows.some(c => c.attname===name && c.type===type)) throw new Error(`Incompatible migration schema: ${table}.${name}`);
      }
    }
    const keys: [string,string,string[]][] = [
      ["hse_matrix_job_categories","p",["id"]],
      ["hse_matrix_positions","p",["id"]],
      ["hse_matrix_training_types","p",["id"]],
      ["hse_matrix_requirements","p",["position_id","training_type_id"]],
      ["hse_ppe_qr_requests","u",["submission_id"]],
      ["hse_ppe_qr_requests","u",["reference"]],
      ["hse_ppe_qr_lines","p",["request_id","item_id"]],
      ["hse_ppe_adjustments","p",["id"]],
      ["hse_ppe_adjustments","u",["request_id"]],
      ["hse_training_registration","p",["session_id"]],
      ["hse_training_registration","u",["token"]],
      ["hse_training_attendance","u",["session_id","identification"]],
      ["hse_training_attendance_audit","p",["id"]],
      ["incident_deletion_audit","p",["id"]],
      ["incident_deletion_audit","u",["incident_id"]],
      ["ppe_inspection_submissions","p",["actor_id","submission_id"]],
      ["hse_release_letter_signed_revisions","p",["id"]],
      ["hse_release_letter_signed_revisions","u",["letter_id","revision"]],
      ["hse_release_letter_account_links","p",["token_hash"]],
      ["hse_release_letter_account_link_audit","p",["id"]],
      ["tutorial_progress","p",["user_id","lesson_id"]],
    ];
    for (const [table,type,columns] of keys) {
      const constraints = await client.query(`SELECT ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(n,i)
        JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.n ORDER BY k.i) AS columns
        FROM pg_constraint c WHERE c.conrelid=to_regclass($1) AND c.contype=$2`,[table,type]);
      if (!constraints.rows.some(c => JSON.stringify(c.columns)===JSON.stringify(columns))) throw new Error(`Missing migration key: ${table}`);
    }
    const trigger = await client.query(`SELECT 1 FROM pg_trigger WHERE tgrelid='hse_release_letter_signed_revisions'::regclass
      AND tgname='release_letter_revision_immutable' AND tgenabled IN ('O','A')
      AND tgfoid='hse_release_letter_revision_immutable()'::regprocedure AND tgtype=27`);
    if (!trigger.rowCount) throw new Error("Signed revision immutability trigger is unavailable");
    const incidentAuditTrigger = await client.query(`SELECT 1 FROM pg_trigger WHERE tgrelid='incident_deletion_audit'::regclass
      AND tgname='incident_deletion_audit_immutable' AND tgenabled IN ('O','A')
      AND tgfoid='incident_deletion_audit_immutable()'::regprocedure AND tgtype=58`);
    if (!incidentAuditTrigger.rowCount) throw new Error("Incident deletion audit immutability trigger is unavailable");
    const trainingAuditTrigger = await client.query(`SELECT 1 FROM pg_trigger WHERE tgrelid='hse_training_attendance_audit'::regclass
      AND tgname='hse_training_attendance_audit_immutable' AND tgenabled IN ('O','A')
      AND tgfoid='hse_training_attendance_audit_immutable()'::regprocedure AND tgtype=58`);
    if (!trainingAuditTrigger.rowCount) throw new Error("Training attendance audit protection is unavailable");
    for (const [table, name, fn, type] of [
      ["hse_ppe_qr_audit", "ppe_qr_audit_immutable", "hse_ppe_qr_immutable()", 58],
      ["hse_ppe_qr_lines", "ppe_qr_lines_immutable", "hse_ppe_qr_immutable()", 58],
      ["hse_ppe_qr_requests", "ppe_qr_request_protected", "hse_ppe_qr_protect_request()", 27],
      ["hse_ppe_qr_requests", "ppe_qr_request_no_truncate", "hse_ppe_qr_immutable()", 34],
      ["hse_ppe_issuance", "ppe_qr_issuance_protected", "hse_ppe_qr_protect_issuance()", 27],
      ["hse_ppe_issuance", "ppe_qr_issuance_no_truncate", "hse_ppe_qr_protect_truncate()", 34],
      ["hse_ppe_receipts", "hse_ppe_receipt_revision", "hse_ppe_bump_stock_revision()", 31],
      ["hse_ppe_issuance", "hse_ppe_issue_revision", "hse_ppe_bump_stock_revision()", 31],
      ["hse_ppe_adjustments", "hse_ppe_adjustment_revision", "hse_ppe_bump_stock_revision()", 7],
      ["hse_ppe_adjustments", "hse_ppe_adjustment_immutable", "hse_ppe_preserve_adjustment()", 27],
      ["hse_ppe_adjustments", "hse_ppe_adjustment_no_truncate", "hse_ppe_preserve_adjustment()", 34],
    ] as const) {
      const protection = await client.query(`SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass($1)
        AND tgname=$2 AND tgfoid=to_regprocedure($3) AND tgtype=$4 AND tgenabled IN ('O','A')`, [table,name,fn,type]);
      if (!protection.rowCount) throw new Error(`PPE stock protection unavailable: ${name}`);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
