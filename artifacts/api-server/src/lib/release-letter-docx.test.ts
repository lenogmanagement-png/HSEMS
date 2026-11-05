import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes, createHash } from "node:crypto";
import pg from "pg";
import { ReleaseLetterService, type ReleaseActor } from "./release-letter-service";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import PizZip from "pizzip";
import { PDFDocument } from "pdf-lib";
import { ARTIFACT_ROOT } from "./paths";
import { DRAFT_LABEL, OfficialTemplateProvider, renderReleaseLetter, watermarkIssuedPdf } from "./release-letter-pdf";
import { releaseDocument } from "./release-letter-document";
import { checkConverter } from "./release-letter-docx";

const directory = path.resolve(ARTIFACT_ROOT, "../../server/templates/release-letters");
test("deployment font configuration resolves all original faces without workspace fonts or caches", async () => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "lenog-font-environment-"));
  try {
    const env = { ...process.env, XDG_DATA_HOME: path.join(temporary, "data"), XDG_CONFIG_HOME: path.join(temporary, "config"), XDG_CACHE_HOME: path.join(temporary, "cache") };
    for (const style of ["Regular", "Bold", "Italic", "Bold Italic"]) {
      const match = execFileSync("lenog-release-fc-match", ["-f", "%{family}|%{file}", `Times New Roman:style=${style}`], { env }).toString();
      assert.match(match, /^Times New Roman\|\/nix\/store\//);
      assert.ok(!match.includes("/workspace/.local/"));
    }
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
});
test("uploaded LENOG originals: mapping, untouched package parts, conversion and table expansion", async () => {
  const provider = new OfficialTemplateProvider();
  const output = path.join(ARTIFACT_ROOT, ".cache/release-letter-samples");
  await fs.mkdir(output, { recursive: true });
  for (const count of [1, 2, 35]) {
    const type = count === 1 ? 1 : 2;
    const name = type === 1 ? "single-manpower.docx" : "mulitple-manpower.docx";
    const before = await fs.readFile(path.join(directory, name));
    const bundle = await provider.get(type);
    const original = new PizZip(before); const working = new PizZip(bundle.pdf);
    for (const entry of Object.keys(original.files)) if (entry !== "word/document.xml" && !original.files[entry].dir) assert.deepEqual(working.file(entry)!.asNodeBuffer(), original.file(entry)!.asNodeBuffer(), entry);
    assert.ok(working.file("word/document.xml")!.asText().includes("{approverName}"));
    const document = releaseDocument({ runningNumber: `SAMPLE/2026/${count}`, letterDate: "2026-10-16", effectiveDate: "2026-12-31", effectivePeriodDays: 2, approverName: "SAMPLE APPROVER", approverPosition: "Sample Designation", manpower: Array.from({ length: count }, (_, i) => ({ fullName: `SAMPLE WORKER ${i + 1} & Co`, icNumber: `SAMPLE-IC-${i + 1}`, position: "Sample Technician", sourceId: null })) });
    const pdf = await renderReleaseLetter(bundle, document, document.runningNumber, DRAFT_LABEL);
    const clean = await renderReleaseLetter(bundle, document, document.runningNumber);
    const cleanText = execFileSync("pdftotext", ["-", "-"], { input: clean }).toString();
    assert.doesNotMatch(cleanText, /DRAFT|NOT FOR OFFICIAL USE|VOID/);
    const voidedText = execFileSync("pdftotext", ["-raw", "-", "-"], { input: await watermarkIssuedPdf(clean, "VOIDED") }).toString();
    assert.match(voidedText, /VOIDED/);
    const loaded = await PDFDocument.load(pdf); assert.ok(loaded.getPageCount() >= 1);
    assert.equal(loaded.getPageCount(), (await PDFDocument.load(clean)).getPageCount());
    for (let page = 1; page <= loaded.getPageCount(); page++) {
      const args = ["-r", "72", "-f", String(page), "-l", String(page), "-singlefile", "-"];
      const raster = (bytes: Buffer) => execFileSync("pdftoppm", args, { input: bytes, maxBuffer: 10 * 1024 * 1024 });
      const draftRaster = raster(pdf); const cleanRaster = raster(clean);
      const header = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(draftRaster.toString("latin1"));
      assert.ok(header, "PDF raster must be RGB PPM");
      // Every pixel below the top 20pt margin must be identical to clean output.
      const bodyOffset = header[0].length + Number(header[1]) * 3 * 20;
      assert.deepEqual(draftRaster.subarray(bodyOffset), cleanRaster.subarray(bodyOffset));
      assert.notDeepEqual(draftRaster.subarray(0, bodyOffset), cleanRaster.subarray(0, bodyOffset));
      const pageText = execFileSync("pdftotext", ["-f", String(page), "-l", String(page), "-", "-"], { input: pdf }).toString();
      assert.equal(pageText.trimStart().split("\n")[0], DRAFT_LABEL);
    }
    loaded.getPages().forEach(p => { assert.ok(Math.abs(p.getWidth() - 595.28) < 3); assert.ok(Math.abs(p.getHeight() - 841.89) < 3); });
    if (count === 35) assert.ok(loaded.getPageCount() > 1);
    const extracted = execFileSync("pdftotext", ["-", "-"], { input: pdf }).toString();
    const fonts = execFileSync("pdffonts", ["-"], { input: pdf }).toString();
    assert.match(fonts, /TimesNewRomanPSMT\s+TrueType\s+\S+\s+yes/);
    assert.match(fonts, /TimesNewRomanPS-BoldMT\s+TrueType\s+\S+\s+yes/);
    assert.doesNotMatch(fonts, /LiberationSerif/);
    for (const value of [document.runningNumber, "16/10/2026", "31/12/2026", "01/01/2027", "2 calendar days", "SAMPLE APPROVER", "Sample Designation", `SAMPLE WORKER ${count} & Co`, `SAMPLE-IC-${count}`, "Sample Technician", "Lenog Sdn. Bhd."]) assert.ok(extracted.includes(value), value);
    assert.ok(!extracted.includes("one (1) month"));
    assert.ok(!/\{(?:reference|fullName|approverName)\}/.test(extracted));
    assert.deepEqual(await fs.readFile(path.join(directory, name)), before);
    await fs.writeFile(path.join(output, `${count === 1 ? "single" : count === 2 ? "multiple" : "multiple-35"}-DRAFT.pdf`), pdf);
    await fs.writeFile(path.join(output, `${count === 1 ? "single" : count === 2 ? "multiple" : "multiple-35"}-ISSUED-SAMPLE.pdf`), clean);
  }
});
test("converter rejects font substitution even when LibreOffice is installed", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "lenog-font-rejection-"));
  const previous = process.env.RELEASE_LETTER_FC_MATCH_BIN;
  try {
    const matcher = path.join(directory, "substitute-font");
    await fs.writeFile(matcher, '#!/bin/sh\nprintf "Liberation Serif"\n', { mode: 0o700 });
    process.env.RELEASE_LETTER_FC_MATCH_BIN = matcher;
    await assert.rejects(checkConverter(), /Times New Roman/);
  } finally {
    if (previous === undefined) delete process.env.RELEASE_LETTER_FC_MATCH_BIN;
    else process.env.RELEASE_LETTER_FC_MATCH_BIN = previous;
    await fs.rm(directory, { recursive: true, force: true });
  }
});
test("missing required DOCX names are actionable and never replaced", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "lenog-missing-"));
  try {
    const provider = new OfficialTemplateProvider(directory);
    await assert.rejects(provider.get(1), /single-manpower.docx/);
    await assert.rejects(provider.get(2), /multiple-manpower.docx/);
    assert.equal((await provider.config()).ready, false);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test("DOCX saved records: approval snapshot, regeneration and immutable issued exports", async () => {
  const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
  assert.ok(connectionString, "Development database is required for isolated integration tests");
  const schema = `release_docx_test_${randomBytes(8).toString("hex")}`;
  const admin = new pg.Pool({ connectionString }); let pool: pg.Pool | undefined;
  const author: ReleaseActor = { id: 901, firstName: "Sample", lastName: "Author", role: "hse_super_admin", companyType: "lenog", department: "Operation", status: "approved", moduleAccess: ["hse"], moduleViewOnly: [] };
  const approver: ReleaseActor = { ...author, id: 902, lastName: "Approver" };
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    pool = new pg.Pool({ connectionString, options: `-c search_path=${schema},pg_catalog` });
    for (const name of ["001_release_letters.sql", "002_release_letter_details.sql"]) await pool.query(await fs.readFile(path.resolve(ARTIFACT_ROOT, "../../lib/db/migrations", name), "utf8"));
    await pool.query("CREATE TABLE users(id integer PRIMARY KEY,first_name text,last_name text,company_type text,status text,position text)");
    await pool.query("INSERT INTO users VALUES(903,'Dwayne','Sample','lenog','approved','Sample Manager'),(904,'Faiq','Sample','lenog','approved','Sample Director')");
    await pool.query(await fs.readFile(path.resolve(ARTIFACT_ROOT, "../../lib/db/migrations/003_release_letter_approvers.sql"), "utf8"));
    await pool.query("UPDATE hse_release_letter_approvers SET user_id=902");
    const service = new ReleaseLetterService(pool, new OfficialTemplateProvider());
    assert.equal((await service.config(author)).ready, true);
    for (const signatory of [1, 2]) for (const count of [1, 2]) {
      const override=count === 2;
      const approvalActor=override ? { ...approver,id: 905,role: "super_admin",lastName: "System Administrator" } : approver;
      await pool.query("UPDATE hse_release_letter_approvers SET user_id=$1 WHERE id=$2",[override ? (signatory === 1 ? null : 903) : 902,signatory]);
      const input = { runningNumber: `SAMPLE/DB/${signatory}/${count}`, letterDate: "2026-10-16", effectiveDate: "2026-10-17", effectivePeriodDays: 10, approverRecordId: signatory, manpower: Array.from({ length: count }, (_, i) => ({ fullName: `SAMPLE SAVED WORKER ${i + 1}`, icNumber: `SAMPLE-SAVED-IC-${i + 1}`, position: "Sample Technician", sourceId: null })) };
      let letter = await service.save(author, input);
      assert.equal(letter.document.approverPosition, signatory === 1 ? "Chief Project Officer" : "Assistant Operation Manager");
      const preview = await service.pdf(author, letter.id, "preview");
      await fs.mkdir(path.join(ARTIFACT_ROOT, ".cache/release-letter-samples"), { recursive: true });
      await fs.writeFile(path.join(ARTIFACT_ROOT, ".cache/release-letter-samples", count === 1 ? "approver-dwayne-DRAFT.pdf" : "approver-faiq-DRAFT.pdf"), preview.bytes);
      assert.ok(execFileSync("pdftotext", ["-", "-"], { input: preview.bytes }).toString().includes(`SAMPLE SAVED WORKER ${count}`));
      assert.ok(execFileSync("pdftotext", ["-", "-"], { input: preview.bytes }).toString().includes(DRAFT_LABEL));
      await assert.rejects(service.pdf(author, letter.id, "download"), /after issuance/);
      letter = await service.transition(author, letter.id, "submit", letter.version);
      assert.ok(execFileSync("pdftotext", ["-", "-"], { input: (await service.pdf(author, letter.id, "preview")).bytes }).toString().includes(DRAFT_LABEL));
      const selectedId=override ? (signatory === 1 ? 2 : 1) : signatory;
      const selected=(await service.config(author)).approvers.find(a => a.id===selectedId)!;
      const selectedSignatory={ name: selected.name,position: selected.position,id: selected.userId };
      letter = await service.transition(approvalActor, letter.id, "approve", letter.version,override ? "Administrative document review" : undefined,undefined,override,override ? selectedId : undefined);
      assert.equal(letter.approved_by,approvalActor.id);
      assert.deepEqual({ name: letter.document.approverName,position: letter.document.approverPosition,id: letter.document.approverId },selectedSignatory);
      const storedApproval: pg.QueryResultRow = (await pool.query("SELECT document,approved_at FROM hse_release_letters WHERE id=$1", [letter.id])).rows[0];
      const savedSignature: { imageBase64: string; sha256: string } = storedApproval.document.approvalSignature;
      assert.ok(savedSignature.imageBase64.length > 100);
      assert.equal(createHash("sha256").update(Buffer.from(savedSignature.imageBase64, "base64")).digest("hex"), savedSignature.sha256);
      assert.equal("approvalSignature" in letter.document, false, "private signature bytes must not leave the API");
      const approvalEvent: { signatureSha256: string; approvedAt: string } = (await pool.query("SELECT details FROM hse_release_letter_audit WHERE letter_id=$1 AND event=$2", [letter.id,override ? "Super Admin Approval on Behalf of Selected Signatory" : "Approved"])).rows[0].details;
      assert.equal(approvalEvent.signatureSha256, savedSignature.sha256);
      const expectedSignature=await (await import("./release-letter-signatures")).loadReleaseSignature({ approverName: selected.name,approverPosition: selected.position });
      assert.equal(savedSignature.sha256,expectedSignature.sha256);
      assert.deepEqual(Buffer.from(savedSignature.imageBase64,"base64"),expectedSignature.bytes,"Stored image quality is preserved byte-for-byte");
      assert.equal(new Date(approvalEvent.approvedAt).getTime(), storedApproval.approved_at.getTime());
      const approvedPreview=await service.pdf(author,letter.id,"preview");
      assert.ok(execFileSync("pdftotext", ["-", "-"], { input: approvedPreview.bytes }).toString().includes(DRAFT_LABEL));
      await assert.rejects(service.pdf(author, letter.id, "print"), /after issuance/);
      assert.ok(letter.templateVersion?.startsWith("docx-v1-"));
      // An approved record can render from its saved DOCX even without source templates.
      const unavailable: ReleaseLetterService = new ReleaseLetterService(pool, new OfficialTemplateProvider("/nonexistent-sample-templates"));
      assert.ok((await unavailable.pdf(author, letter.id, "preview")).bytes.length > 1000);
      await assert.rejects(unavailable.transition(approver, letter.id, "issue", letter.version), /Documented signatory authorization/);
      await assert.rejects(unavailable.transition(approver, letter.id, "issue", letter.version, undefined, { reference: "SYNTHETIC-TEST-CONSENT", confirmed: false }), /Documented signatory authorization/);
      letter = await unavailable.transition(approver, letter.id, "issue", letter.version, undefined, { reference: "SYNTHETIC-TEST-CONSENT-NOT-REAL-AUTHORIZATION", confirmed: true });
      const download: { bytes: Buffer; filename: string } = await unavailable.pdf(author, letter.id, "download");
      assert.deepEqual((await unavailable.pdf(author, letter.id, "print")).bytes, download.bytes);
      const extracted = execFileSync("pdftotext", ["-", "-"], { input: download.bytes }).toString();
      assert.ok(extracted.includes(selected.name));
      assert.ok(extracted.includes(selected.position));
      if (override) assert.ok(!extracted.includes(approvalActor.lastName),"System actor is not substituted into the PDF signatory");
      assert.ok(extracted.includes(input.runningNumber));
      assert.ok(extracted.includes(selectedId === 1 ? "Dwayne Marshall Labangka" : "Muhammad Fa'iq Aim Bin Jusnih"));
      assert.ok(extracted.includes(selectedId === 1 ? "Chief Project Officer" : "Assistant Operation Manager"));
      assert.equal(letter.document.approverRecordId, selectedId);
      const issuedAudit: { signature: { authorizationReference: string; signatureSha256: string } } = (await pool.query("SELECT details FROM hse_release_letter_audit WHERE letter_id=$1 AND event='Issued'", [letter.id])).rows[0].details;
      assert.equal(issuedAudit.signature.authorizationReference, "SYNTHETIC-TEST-CONSENT-NOT-REAL-AUTHORIZATION");
      assert.match(issuedAudit.signature.signatureSha256, /^[a-f0-9]{64}$/);
      await fs.writeFile(path.join(ARTIFACT_ROOT, ".cache/release-letter-samples", `signed-${selectedId === 1 ? "dwayne" : "faiq"}-template-${count}.pdf`), download.bytes);
      const images = execFileSync("pdfimages", ["-list", "-"], { input: download.bytes }).toString();
      const imageRows = images.split("\n").filter(line => /^\s+\d+\s+\d+\s+image/.test(line));
      assert.equal(imageRows.length, 2, "Letterhead plus exactly one handwritten signature");
      const dimensions = imageRows[1].trim().split(/\s+/).slice(3, 5).map(Number);
      assert.ok(Math.abs(dimensions[0] / dimensions[1] - (selectedId === 1 ? 346 / 128 : 445 / 296)) < 0.01, "Signature proportions preserved through converter downsampling");
      const unsignedImages = execFileSync("pdfimages", ["-list", "-"], { input: preview.bytes }).toString();
      assert.equal(unsignedImages.split("\n").filter(line => /^\s+\d+\s+\d+\s+image/.test(line)).length, 1, "Draft includes only the original letterhead");
      // Floating signature must preserve every printed word's position exactly.
      const bounds = (bytes: Buffer) => execFileSync("pdftotext", ["-bbox", "-", "-"], { input: bytes }).toString().match(/<word[^>]*>[^<]*<\/word>/g)!.filter(w => !/DRAFT|OFFICIAL|USE|NOT|FOR|–/.test(w));
      assert.deepEqual(bounds(download.bytes), bounds(approvedPreview.bytes));
      assert.ok(!extracted.includes(DRAFT_LABEL));
      assert.equal((await new ReleaseLetterService(pool, new OfficialTemplateProvider()).detail(author, letter.id)).status, "Issued");
      assert.deepEqual((await unavailable.pdf(author, letter.id, "preview")).bytes, download.bytes);
      letter = await service.transition(approver, letter.id, "void", letter.version, "Synthetic PDF marking test");
      for (const purpose of ["preview", "download", "print"] as const) {
        const voided = await service.pdf(author, letter.id, purpose);
        assert.match(execFileSync("pdftotext", ["-raw", "-", "-"], { input: voided.bytes }).toString(), /VOIDED/);
      }
      assert.deepEqual((await pool.query("SELECT issued_pdf FROM hse_release_letters WHERE id=$1", [letter.id])).rows[0].issued_pdf, download.bytes);
    }
    // A configured active signatory with no stored signature remains selectable.
    // Its PDF contains the configured identity without borrowing anybody's image.
    await pool.query("INSERT INTO hse_release_letter_approvers(code,name,position) VALUES('synthetic-jason','Jason Synthetic','Authorized Project Director')");
    const jason=(await service.config(author)).approvers.find(a => a.code==='synthetic-jason')!;
    const adminActor={ ...author,id: 906,firstName: "Adam",lastName: "Fabian",role: "super_admin" };
    let unsigned=await service.save(author,{ runningNumber: "TEST/UNSIGNED/JASON",approverRecordId: 1,letterDate: "2026-11-05",effectiveDate: "2026-11-06",effectivePeriodDays: 1,manpower: [{ fullName: "SYNTHETIC",icNumber: "TEST",position: "Worker" }] });
    unsigned=await service.transition(author,unsigned.id,"submit",unsigned.version);
    unsigned=await service.transition(adminActor,unsigned.id,"approve",unsigned.version,undefined,undefined,true,jason.id);
    assert.equal(unsigned.approved_by,906);
    assert.equal(unsigned.document.approvalSignatureConfigured,false);
    assert.equal(unsigned.document.approverName,jason.name);
    unsigned=await service.transition(adminActor,unsigned.id,"issue",unsigned.version);
    const unsignedPdf=await service.pdf(author,unsigned.id,"download");
    const unsignedText=execFileSync("pdftotext",["-","-"],{ input: unsignedPdf.bytes }).toString();
    assert.ok(unsignedText.includes(jason.name));
    assert.ok(unsignedText.includes(jason.position));
    assert.ok(!unsignedText.includes("Adam Fabian"));
    const unsignedImages=execFileSync("pdfimages",["-list","-"],{ input: unsignedPdf.bytes }).toString().split("\n").filter(line => /^\s+\d+\s+\d+\s+image/.test(line));
    assert.equal(unsignedImages.length,1,"Only the existing letterhead image; no borrowed signature");

  } finally {
    await pool?.end(); await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await admin.end();
  }
});

test("private JPEG configuration validates both exact filenames and rejects missing, corrupt or mismatched mappings", async () => {
  const { loadOptionalReleaseSignature, loadReleaseSignature, signatureIdentities, releaseSignatureConfig } = await import("./release-letter-signatures");
  assert.equal((await releaseSignatureConfig()).ready, true);
  assert.equal(await loadOptionalReleaseSignature({ approverName: "Jason Synthetic",approverPosition: "Authorized Project Director" }),undefined);
  await assert.rejects(loadOptionalReleaseSignature({ approverName: "Renamed",approverPosition: "Changed" },"dwayne-marshall-labangka"),/mapping/);
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "lenog-signature-errors-"));
  try {
    for (const identity of signatureIdentities) {
      const document = { approverName: identity.name, approverPosition: identity.position };
      const signature = await loadReleaseSignature(document);
      assert.equal(signature.filename, identity.filename);
      await assert.rejects(loadReleaseSignature(document, temporary), /missing or unreadable/);
      await fs.writeFile(path.join(temporary, identity.filename), Buffer.from("not a valid jpg"));
      await assert.rejects(loadReleaseSignature(document, temporary), /missing or unreadable/);
      await assert.rejects(renderReleaseLetter(await new OfficialTemplateProvider().get(1), releaseDocument({ letterDate: "2026-10-27", effectiveDate: "2026-10-27", effectivePeriodDays: 1, ...document, manpower: [{ fullName: "SYNTHETIC", icNumber: "TEST", position: "TEST" }] }), "TEST", DRAFT_LABEL, signature), /cannot receive/);
    }
    await assert.rejects(loadReleaseSignature({ approverName: "Unknown", approverPosition: "Chief Project Officer" }), /mapping/);
    await assert.rejects(loadReleaseSignature({ approverName: signatureIdentities[0].name, approverPosition: "Changed designation" }), /mapping/);
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
});
