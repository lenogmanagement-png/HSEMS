import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../lib/db/package.json", import.meta.url));
const { Client } = require("pg");
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const value = (key) => args[args.indexOf(key) + 1];
const url = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error("Database connection is not configured");
const client = new Client({ connectionString: url, connectionTimeoutMillis: 10000 });
const root = fileURLToPath(new URL("../", import.meta.url));

async function inspectRetrySchema() {
  const table = (await client.query("SELECT to_regclass('ppe_inspection_submissions') IS NOT NULL AS present")).rows[0];
  if (!table.present) return { present: false, valid: false, problems: [] };
  const columns = (await client.query(`SELECT a.attname, format_type(a.atttypid,a.atttypmod) AS type, a.attnotnull,
    pg_get_expr(d.adbin,d.adrelid) AS default_value
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE a.attrelid=to_regclass('ppe_inspection_submissions')
      AND a.attnum>0 AND NOT a.attisdropped`)).rows;
  const expected = { actor_id: "integer", submission_id: "uuid", payload_hash: "text",
    inspection_id: "integer", created_at: "timestamp with time zone" };
  const problems = Object.entries(expected).filter(([name, type]) =>
    !columns.some(column => column.attname === name && column.type === type && column.attnotnull))
    .map(([name]) => `Missing or incompatible retry column: ${name}`);
  if (!columns.some(column => column.attname === 'created_at' && column.default_value !== null)) {
    problems.push("Missing retry creation timestamp default");
  }
  const keys = (await client.query(`SELECT c.contype,c.confrelid=to_regclass('inspection_schedule') AS inspection_target,
    c.confdeltype,c.convalidated,
    ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(n,i)
      JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.n ORDER BY k.i) AS columns,
    ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(n,i)
      JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.n ORDER BY k.i) AS referenced_columns
    FROM pg_constraint c WHERE c.conrelid=to_regclass('ppe_inspection_submissions')`)).rows;
  if (!keys.some(key => key.contype === 'p' && JSON.stringify(key.columns) === '["actor_id","submission_id"]')) {
    problems.push("Missing actor/submission primary key");
  }
  if (!keys.some(key => key.contype === 'f' && key.inspection_target && key.confdeltype === 'c' && key.convalidated &&
      JSON.stringify(key.columns) === '["inspection_id"]' && JSON.stringify(key.referenced_columns) === '["id"]')) {
    problems.push("Missing inspection foreign key with ON DELETE CASCADE");
  }
  return { present: true, valid: problems.length === 0, problems };
}

async function inspect() {
  const target = (await client.query(`SELECT current_database() AS database,
    current_schema() AS schema, current_user AS role, pg_is_in_recovery() AS replica`)).rows[0];
  const connection = new URL(url);
  const fingerprint = createHash("sha256").update(JSON.stringify({
    host: connection.searchParams.get("host") || connection.hostname,
    port: connection.port || "5432", ...target,
  })).digest("hex");
  const columns = (await client.query(`SELECT a.atttypid='integer'::regtype AS integer_type,
    NOT a.attnotnull AS nullable, pg_get_expr(d.adbin,d.adrelid) AS default_value
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE a.attrelid=to_regclass('ppe_inspection_items')
      AND a.attname='evaluation_version' AND NOT a.attisdropped`)).rows;
  const counts = (await client.query(`SELECT
    (SELECT count(*)::int FROM ppe_inspection_items) AS answers,
    (SELECT count(*)::int FROM ppe_inspection_manpower) AS workers,
    (SELECT count(*)::int FROM inspection_schedule WHERE inspection_type='PPE Inspection') AS inspections,
    to_regclass('ppe_inspection_submissions') IS NOT NULL AS retry_receipts_ready`)).rows[0];
  return { host: connection.hostname, database: target.database, schema: target.schema,
    replica: target.replica, fingerprint, evaluation_column: columns[0] || null, ...counts,
    retry_schema: await inspectRetrySchema() };
}

try {
  await client.connect();
  await client.query("BEGIN READ ONLY");
  const before = await inspect();
  await client.query("COMMIT");
  console.log(JSON.stringify({ mode: apply ? "preflight" : "inspect-only", ...before }));
  if (apply) {
    if (!args.includes("--expected-target") || value("--expected-target") !== before.fingerprint) {
      throw new Error("Target fingerprint must match the verified intended database; run --inspect first.");
    }
    if (before.replica) throw new Error("Cannot migrate a read-only replica.");
    if (before.evaluation_column && (!before.evaluation_column.integer_type ||
        !before.evaluation_column.nullable || before.evaluation_column.default_value !== null)) {
      throw new Error("Existing evaluation_version has an unexpected type/default/nullability. No automatic changes made.");
    }
    if (!args.includes("--evaluation-only") && before.retry_schema.present && !before.retry_schema.valid) {
      throw new Error(`Existing PPE retry table is incompatible; no migration applied. ${before.retry_schema.problems.join('; ')}`);
    }
    if (!args.includes("--backup-dir")) throw new Error("--backup-dir outside the repository is required.");
    const backupDir = path.resolve(value("--backup-dir"));
    const relative = path.relative(root, backupDir);
    if (!relative.startsWith(`..${path.sep}`) && relative !== "..") {
      throw new Error("Database backups must be outside the repository.");
    }
    process.umask(0o077);
    await fs.mkdir(backupDir, { recursive: true, mode: 0o700 });
    const backup = path.join(backupDir, `ppe-pre-migration-${Date.now()}-${randomUUID()}.dump`);
    // Credentials stay in the child environment, never arguments or logs.
    const connection = new URL(url);
    const backupEnv = {
      ...process.env,
      PGHOST: connection.searchParams.get("host") || connection.hostname,
      PGPORT: connection.port || "5432",
      PGDATABASE: decodeURIComponent(connection.pathname.slice(1)),
      PGUSER: decodeURIComponent(connection.username) || process.env.PGUSER,
      PGPASSWORD: decodeURIComponent(connection.password),
      PGCONNECT_TIMEOUT: "10",
    };
    for (const [parameter, variable] of Object.entries({ sslmode: "PGSSLMODE",
      sslrootcert: "PGSSLROOTCERT", sslcert: "PGSSLCERT", sslkey: "PGSSLKEY", options: "PGOPTIONS" })) {
      if (connection.searchParams.has(parameter)) backupEnv[variable] = connection.searchParams.get(parameter);
    }
    const dumped = spawnSync("pg_dump", ["--format=custom", "--file", backup], {
      env: backupEnv, encoding: "utf8", timeout: 300000,
    });
    if (dumped.status !== 0) throw new Error("Full database backup failed; no migration applied.");
    await fs.chmod(backup, 0o600);
    const verified = spawnSync("pg_restore", ["--list", backup], { encoding: "utf8", timeout: 30000 });
    if (verified.status !== 0) throw new Error("Backup archive validation failed; no migration applied.");
    const checksum = createHash("sha256").update(await fs.readFile(backup)).digest("hex");
    console.log(JSON.stringify({ recovery_backup: backup, sha256: checksum,
      archive_readable: true, restore_tested: false }));
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '30s'");
    // Match the deployment startup lock so manual and startup migrations cannot race.
    await client.query("SELECT pg_advisory_xact_lock(784930122)");
    await client.query(await fs.readFile(new URL("../lib/db/migrations/005_ppe_evaluation_version.sql", import.meta.url), "utf8"));
    if (!args.includes("--evaluation-only")) {
      await client.query(await fs.readFile(new URL("../lib/db/migrations/006_ppe_submission_retries.sql", import.meta.url), "utf8"));
    }
    const after = await inspect();
    if (!after.evaluation_column?.integer_type || !after.evaluation_column.nullable ||
        after.evaluation_column.default_value !== null) throw new Error("Schema verification failed.");
    if (!args.includes("--evaluation-only") && !after.retry_schema.valid) {
      throw new Error("PPE retry schema verification failed; transaction rolled back.");
    }
    await client.query("COMMIT");
    console.log(JSON.stringify({ mode: "applied", ...after,
      historical_rows_updated: false, recovery_backup: backup }));
  }
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  // Never print the connection string or failed SQL/parameters.
  console.error(error instanceof Error ? error.message.replaceAll(url, "[database]") : "PPE migration failed.");
  process.exitCode = 1;
} finally {
  await client.end();
}
