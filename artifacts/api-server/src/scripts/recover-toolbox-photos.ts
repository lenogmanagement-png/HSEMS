import { readFile } from "node:fs/promises";
import { pool } from "@workspace/db";
import { legacyPhoto, recoverToolboxPhotos } from "../lib/toolbox-photos";

// Default is read-only. Run on the environment holding the original files BEFORE republishing.
try {
  if (process.argv.includes("--apply")) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout = '10s'");
      await client.query("SELECT pg_advisory_xact_lock(784930122)");
      await client.query(await readFile(new URL("../../../../lib/db/migrations/023_hse_toolbox_photo_files.sql", import.meta.url), "utf8"));
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
    console.log(await recoverToolboxPhotos());
  }
  const ready = (await pool.query("SELECT to_regclass('hse_toolbox_photo_files') IS NOT NULL AS ready")).rows[0].ready;
  const rows = (await pool.query(ready
    ? "SELECT p.file_name, f.photo_id IS NOT NULL AS durable FROM hse_toolbox_photos p LEFT JOIN hse_toolbox_photo_files f ON f.photo_id=p.id"
    : "SELECT file_name, false AS durable FROM hse_toolbox_photos")).rows;
  let recoverable = 0;
  for (const row of rows) if (!row.durable && await legacyPhoto(row.file_name)) recoverable++;
  console.log({ storageReady: ready, total: rows.length, durable: rows.filter(r=>r.durable).length, recoverable,
    missing: rows.filter(r=>!r.durable).length - recoverable });
} finally { await pool.end(); }
