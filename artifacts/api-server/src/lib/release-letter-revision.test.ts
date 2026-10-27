import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import pg from "pg";
import { PDFDocument } from "pdf-lib";
import { ARTIFACT_ROOT } from "./paths";
import { OfficialTemplateProvider, renderReleaseLetter } from "./release-letter-pdf";
import { releaseDocument } from "./release-letter-document";
import { signatureIdentities } from "./release-letter-signatures";
import { ReleaseLetterService, type ReleaseActor } from "./release-letter-service";

const adminActor: ReleaseActor = { id: 801, firstName: "Synthetic", lastName: "Revision Admin", role: "hse_super_admin", status: "approved", companyType: "lenog", department: "Operation", moduleAccess: ["hse"], moduleViewOnly: [] };
const consent = { reference: "SYNTHETIC TEST AUTHORIZATION — NOT REAL CONSENT", confirmed: true };

test("existing issued originals: four signed revisions preserve original bytes, historical fields and exports", async () => {
  const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
  assert.ok(connectionString);
  const schema = `release_revision_test_${randomBytes(8).toString("hex")}`;
  const admin = new pg.Pool({ connectionString }); let pool: pg.Pool | undefined;
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    pool = new pg.Pool({ connectionString, options: `-c search_path=${schema},pg_catalog` });
    for (const migration of ["001_release_letters.sql", "002_release_letter_details.sql", "007_release_letter_signed_revisions.sql"]) await pool.query(await fs.readFile(path.resolve(ARTIFACT_ROOT, "../../lib/db/migrations", migration), "utf8"));
    await pool.query("INSERT INTO hse_release_letter_counters(series,value) VALUES('SYNTHETIC-PRESERVATION',42)");
    const provider = new OfficialTemplateProvider(); const service = new ReleaseLetterService(pool, provider);
    const output = path.join(ARTIFACT_ROOT, ".cache/release-letter-revisions"); await fs.mkdir(output, { recursive: true });
    for (const [index, identity] of signatureIdentities.entries()) for (const count of [1, 2]) {
      const document = releaseDocument({ runningNumber: `SYNTHETIC/REV/${index}/${count}`, approverName: identity.name, approverPosition: identity.position, approverRecordId: null, letterDate: "2026-01-04", effectiveDate: "2026-01-05", effectivePeriodDays: 10, manpower: Array.from({ length: count }, (_, i) => ({ sourceId: null, fullName: `SYNTHETIC HISTORICAL WORKER ${i + 1}`, icNumber: `TEST-IC-${i}`, position: "TEST ONLY" })) });
      const bundle = await provider.get(document.template);
      const original = await renderReleaseLetter(bundle, document, document.runningNumber);
      const inserted: pg.QueryResult<{ id: number; version: number }> = await pool.query(`INSERT INTO hse_release_letters(document,reference,status,created_by,approved_by,approved_at,issued_by,issued_at,template_snapshot,template_pdf,issued_pdf)
        VALUES($1,$2,'Issued',802,803,'2026-01-04T01:00:00Z',804,'2026-01-04T02:00:00Z',$3,$4,$5) RETURNING *`, [JSON.stringify(document),document.runningNumber,JSON.stringify(bundle.snapshot),bundle.pdf,original]);
      const row: { id: number; version: number } = inserted.rows[0];
      const request = { version: row.version, expectedRevision: 0, reason: "Add authorized signature to retained historical PDF", signatureAuthorization: consent };
      await assert.rejects(service.generateSignedRevision({ ...adminActor, role: "user" }, row.id, request), /HSE super admin/);
      await assert.rejects(service.generateSignedRevision(adminActor, row.id, { ...request, signatureAuthorization: { ...consent, confirmed: false } }));
      await assert.rejects(service.generateSignedRevision(adminActor, row.id, { ...request, signatureAuthorization: undefined }));
      await assert.rejects(service.generateSignedRevision(adminActor, row.id, { ...request, version: 999 }), /changed/);
      const concurrent: PromiseSettledResult<unknown>[] = await Promise.allSettled([service.generateSignedRevision(adminActor, row.id, request), service.generateSignedRevision(adminActor, row.id, request)]);
      assert.equal(concurrent.filter(r => r.status === "fulfilled").length, 1);
      assert.equal(concurrent.filter(r => r.status === "rejected").length, 1);
      const saved: { id: number; revision: number; created_by: number; authorization_reference: string; signatory_name: string; pdf: Buffer } = (await pool.query("SELECT * FROM hse_release_letter_signed_revisions WHERE letter_id=$1", [row.id])).rows[0];
      assert.equal(saved.revision, 1); assert.equal(saved.created_by, adminActor.id);
      assert.equal(saved.authorization_reference, consent.reference);
      assert.equal(saved.signatory_name, identity.name);
      assert.deepEqual((await pool.query("SELECT * FROM hse_release_letters WHERE id=$1", [row.id])).rows[0], row, "Every original letter field remains unchanged");
      for (const purpose of ["preview", "download", "print"] as const) {
        assert.deepEqual((await service.pdf(adminActor, row.id, purpose)).bytes, original);
        const exported = await service.pdf(adminActor, row.id, purpose, 1);
        assert.deepEqual(exported.bytes, saved.pdf); assert.match(exported.filename, /SIGNED-REV-1/);
      }
      const words = (bytes: Buffer) => execFileSync("pdftotext", ["-bbox", "-", "-"], { input: bytes }).toString().match(/<word[^>]*>[^<]*<\/word>/g)!;
      const originalWords = words(original); const revisionWords = new Set(words(saved.pdf));
      originalWords.forEach(word => assert.ok(revisionWords.has(word), word));
      assert.equal((await PDFDocument.load(original)).getPageCount(), (await PDFDocument.load(saved.pdf)).getPageCount());
      const images = execFileSync("pdfimages", ["-list", "-"], { input: saved.pdf }).toString();
      assert.match(images, index === 0 ? /346\s+128/ : /445\s+296/);
      const text = execFileSync("pdftotext", ["-", "-"], { input: saved.pdf }).toString();
      assert.match(text, /SIGNED REVISION 1/); assert.match(text, /04\/01\/2026/);
      assert.ok(text.includes(identity.name));
      const audit = (await service.detail(adminActor, row.id)).audit;
      assert.equal(audit.filter(e => e.event === "Signed Revision Generated").length, 1);
      assert.equal(audit.find(e => e.event === "Signed Revision Generated")!.details.authorizationReference, consent.reference);
      await fs.writeFile(path.join(output, `${index === 0 ? "dwayne" : "faiq"}-template-${count}-original.pdf`), original);
      await fs.writeFile(path.join(output, `${index === 0 ? "dwayne" : "faiq"}-template-${count}-signed-rev-1.pdf`), saved.pdf);
      await assert.rejects(pool.query("UPDATE hse_release_letter_signed_revisions SET reason='tamper' WHERE id=$1", [saved.id]), /immutable/);
      await assert.rejects(pool.query("DELETE FROM hse_release_letter_signed_revisions WHERE id=$1", [saved.id]), /immutable/);
      const next = await service.generateSignedRevision(adminActor, row.id, { ...request, expectedRevision: 1 });
      assert.equal(next.revision, 2);
      const nextImages = execFileSync("pdfimages", ["-list", "-"], { input: (await service.pdf(adminActor, row.id, "preview", 2)).bytes }).toString();
      assert.equal(nextImages.split("\n").filter(line => /^\s+\d+\s+\d+\s+image/.test(line)).length, 2, "Each revision derives from original, never stacks signatures");
      await assert.rejects(service.pdf(adminActor, row.id, "preview", 999), /not found/);
      await pool.query("UPDATE hse_release_letters SET status='Voided',void_reason='Synthetic test' WHERE id=$1", [row.id]);
      await assert.rejects(service.generateSignedRevision(adminActor, row.id, { ...request, expectedRevision: 2 }), /Only an issued letter/);
      const voided = await service.pdf(adminActor, row.id, "print", 1);
      assert.match(execFileSync("pdftotext", ["-raw", "-", "-"], { input: voided.bytes }).toString(), /VOIDED/);
      assert.deepEqual((await pool.query("SELECT pdf FROM hse_release_letter_signed_revisions WHERE id=$1", [saved.id])).rows[0].pdf, saved.pdf);
    }
    // Repeat the production migration with populated historical letters,
    // PDFs, audit entries, running-number counters and signed revisions.
    const preservationTables = ["hse_release_letters", "hse_release_letter_audit", "hse_release_letter_counters", "hse_release_letter_signed_revisions"];
    const snapshot = async () => Promise.all(preservationTables.map(async name => (await pool!.query(`SELECT * FROM ${name} ORDER BY 1`)).rows));
    const beforeRepeat = await snapshot();
    const migration007 = await fs.readFile(path.resolve(ARTIFACT_ROOT, "../../lib/db/migrations/007_release_letter_signed_revisions.sql"), "utf8");
    for (let repeat = 0; repeat < 2; repeat++) {
      const client = await pool.connect();
      try { await client.query("BEGIN"); await client.query("SELECT pg_advisory_xact_lock(784930122)"); await client.query(migration007); await client.query("COMMIT"); }
      catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
      assert.deepEqual(await snapshot(), beforeRepeat, "Repeated 007 preserves all historical records, PDF bytes, counters, audit and signed revisions");
    }
    await assert.rejects(pool.query("UPDATE hse_release_letter_signed_revisions SET reason='tamper after repeat'"), /immutable/);
  } finally { await pool?.end(); await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await admin.end(); }
});

test("revision locator fails closed for missing, mismatched or corrupt original signature sections", async () => {
  const { renderSignedRevision } = await import("./release-letter-revision");
  const { loadReleaseSignature } = await import("./release-letter-signatures");
  const identity = signatureIdentities[0];
  const document = releaseDocument({ approverName: identity.name, approverPosition: identity.position, letterDate: "2026-01-01", effectiveDate: "2026-01-02", effectivePeriodDays: 1, manpower: [{ fullName: "SYNTHETIC", icNumber: "TEST", position: "TEST" }] });
  const signature = await loadReleaseSignature(document);
  const blank = await PDFDocument.create(); blank.addPage([595.28, 841.89]);
  await assert.rejects(renderSignedRevision(Buffer.from(await blank.save()), document, signature, 1, new Date()), /could not be located/);
  await assert.rejects(renderSignedRevision(Buffer.from("corrupt PDF"), document, signature, 1, new Date()), /could not be safely read/);
});
