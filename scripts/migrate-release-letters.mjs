import fs from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../lib/db/package.json", import.meta.url));
const { Client } = require("pg");
const url = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error("Database connection is not configured");
const client = new Client({ connectionString: url, connectionTimeoutMillis: 10000 });
try {
  await client.connect();
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(784930122)");
  await client.query(await fs.readFile(new URL("../lib/db/migrations/001_release_letters.sql", import.meta.url), "utf8"));
  await client.query(await fs.readFile(new URL("../lib/db/migrations/002_release_letter_details.sql", import.meta.url), "utf8"));
  await client.query(await fs.readFile(new URL("../lib/db/migrations/003_release_letter_approvers.sql", import.meta.url), "utf8"));
  await client.query(await fs.readFile(new URL("../lib/db/migrations/004_release_letter_soft_delete.sql", import.meta.url), "utf8"));
  await client.query("COMMIT");
  console.log("Release Letter additive migration applied successfully.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Release Letter migration failed; transaction rolled back.");
  process.exitCode = 1;
} finally {
  await client.end();
}
