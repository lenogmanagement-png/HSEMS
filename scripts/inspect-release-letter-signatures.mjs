// Run in the deployed API environment for direct evidence. Read-only DB transaction;
// emits metadata only, never personnel details, PDF bytes, credentials or images.
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
const require = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url));
const jpeg = require("jpeg-js"); const { Client } = require("pg"); const { PDFDocument, PDFName, PDFRawStream } = require("pdf-lib");
const report = { environment: process.env.NODE_ENV || "unknown", assets: [], converters: {}, records: [] };
for (const filename of ["02 Dwayne_LSB.jpg", "03 Faiq_LSB.jpg"]) {
  try {
    const bytes = await fs.readFile(new URL(`../server/private/release-letter-signatures/${filename}`, import.meta.url));
    const image = jpeg.decode(bytes, { tolerantDecoding: false, maxResolutionInMP: 10, maxMemoryUsageInMB: 64 });
    report.assets.push({ filename, readable: true, width: image.width, height: image.height, sha256: createHash("sha256").update(bytes).digest("hex") });
  } catch { report.assets.push({ filename, readable: false }); }
}
for (const [name, args] of [["lenog-release-libreoffice", ["--version"]], ["lenog-release-pdftotext", ["-v"]]]) {
  try { execFileSync(name, args, { stdio: "ignore", timeout: 15000 }); report.converters[name] = true; }
  catch { report.converters[name] = false; }
}
const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
if (connectionString) {
  const client = new Client({ connectionString, connectionTimeoutMillis: 10000 });
  try {
    await client.connect(); await client.query("BEGIN READ ONLY");
    const schema = (await client.query("SELECT to_regclass('hse_release_letters') IS NOT NULL AS letters, to_regclass('hse_release_letter_signed_revisions') IS NOT NULL AS revisions")).rows[0];
    report.databaseSchema = schema;
    if (schema.letters) for (const reference of ["2026/LSB/HSE/219", "2026/LSB/HSE/221", "2026/LSB/HSE/223", "2026/LSB/HSE/224"]) {
      const row = (await client.query(`SELECT id,reference,status,document->>'approverName' AS signatory,document->>'approverPosition' AS designation,
        template_snapshot->>'format' AS format,template_snapshot->>'version' AS template_version,issued_at,issued_pdf FROM hse_release_letters WHERE reference=$1`, [reference])).rows[0];
      if (!row) { report.records.push({ reference, found: false }); continue; }
      const { issued_pdf, ...metadata } = row;
      const signingAudit = (await client.query("SELECT details->'signature' IS NOT NULL AS signing_recorded FROM hse_release_letter_audit WHERE letter_id=$1 AND event='Issued' ORDER BY id DESC LIMIT 1", [row.id])).rows[0];
      const images = [];
      if (issued_pdf) {
        const pdf = await PDFDocument.load(issued_pdf);
        for (const [, object] of pdf.context.enumerateIndirectObjects()) if (object instanceof PDFRawStream && object.dict.get(PDFName.of("Subtype"))?.toString() === "/Image") {
          images.push({ width: object.dict.get(PDFName.of("Width"))?.toString(), height: object.dict.get(PDFName.of("Height"))?.toString() });
        }
      }
      report.records.push({ ...metadata, found: true, hasStoredOriginal: !!issued_pdf, originalSha256: issued_pdf ? createHash("sha256").update(issued_pdf).digest("hex") : null, signingAuthorizationRecorded: signingAudit?.signing_recorded ?? false, embeddedImages: images, revisions: schema.revisions ? (await client.query("SELECT revision,created_at FROM hse_release_letter_signed_revisions WHERE letter_id=$1 ORDER BY revision", [row.id])).rows : [] });
    }
    await client.query("ROLLBACK");
  } catch { report.databaseInspection = "Unavailable; verify the deployed database connection and schema."; await client.query("ROLLBACK").catch(() => {}); }
  finally { await client.end(); }
} else report.databaseInspection = "No configured database connection.";
console.log(JSON.stringify(report, null, 2));
