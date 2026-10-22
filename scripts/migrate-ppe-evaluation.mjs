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
  await client.query("SET LOCAL lock_timeout = '5s'");
  await client.query(await fs.readFile(new URL("../lib/db/migrations/005_ppe_evaluation_version.sql", import.meta.url), "utf8"));
  await client.query("COMMIT");
  console.log("PPE evaluation metadata column ready; historical responses/results were not updated.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("PPE evaluation migration failed; transaction rolled back.");
  process.exitCode = 1;
} finally {
  await client.end();
}
