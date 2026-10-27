// Explicit deployment step; never run automatically on application startup.
import fs from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../lib/db/package.json", import.meta.url));
const { Client } = require("pg");
const client = new Client({ connectionString: process.env.APP_DATABASE_URL || process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
if (!process.env.APP_DATABASE_URL && !process.env.DATABASE_URL) throw new Error("Database connection is not configured");
try {
  await client.connect();
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(784930122)");
  await client.query(await fs.readFile(new URL("../lib/db/migrations/007_release_letter_signed_revisions.sql", import.meta.url), "utf8"));
  await client.query("COMMIT");
  console.log("Release Letter signed revision migration applied; original letters and PDFs unchanged.");
} catch {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Signed revision migration failed; transaction rolled back.");
  process.exitCode = 1;
} finally { await client.end(); }
