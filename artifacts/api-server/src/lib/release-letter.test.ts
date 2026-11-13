import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import pg from "pg";
import { PDFDocument } from "pdf-lib";
import { ReleaseLetterService, releasePermissions, type ReleaseActor } from "./release-letter-service";
import { releaseDocument, maskIc, type ReleaseLetterInput } from "./release-letter-document";
import { DRAFT_LABEL, OfficialTemplateProvider, renderReleaseLetter, type TemplateBundle, type TemplateProvider } from "./release-letter-pdf";
import { fixture, fixtures } from "./release-letter.fixtures";

const author: ReleaseActor = { id: 101, firstName: "Test", lastName: "Author", role: "user", status: "approved", companyType: "lenog", department: "Operation", moduleAccess: ["hse"], moduleViewOnly: [] };
const approver: ReleaseActor = { ...author, id: 102, role: "hse_super_admin", lastName: "Approver" };
const reader: ReleaseActor = { ...author, id: 103, department: null, moduleViewOnly: ["hse"] };
const outsider: ReleaseActor = { ...author, id: 104, department: "Finance", moduleAccess: [] };
const input = (count = 1): ReleaseLetterInput => ({ approverId: 102, runningNumber: "", approverName: "", approverPosition: "", letterDate: "2026-10-15", effectiveDate: "2026-12-31", effectivePeriodDays: 2, manpower: Array.from({ length: count }, (_, i) => ({ sourceId: null, fullName: `SYNTHETIC PERSON ${i + 1}`, icNumber: `TEST-IC-${i + 1}`, position: "Test Position" })) });

test("release document validation, dates and permissions", () => {
  assert.equal(releaseDocument({ ...input(), runningNumber: " 2026/LSB/HSE/216 " }).runningNumber, "2026/LSB/HSE/216");
  assert.throws(() => releaseDocument({ ...input(), runningNumber: "invalid reference" }));
  assert.throws(() => releaseDocument({ ...input(), approverName: "A".repeat(201) }));
  assert.throws(() => releaseDocument({ ...input(), approverPosition: "A".repeat(151) }));
  const { runningNumber, approverName, approverPosition, approverId, ...legacyInput } = input();
  assert.equal(releaseDocument(legacyInput).approverName, "");
  assert.equal(releaseDocument(input()).validityExpiry, "2027-01-01");
  assert.equal(releaseDocument(input()).template, 1);
  assert.equal(releaseDocument(input(2)).template, 2);
  assert.equal(releaseDocument({ ...input(), effectiveDate: "2028-02-28", effectivePeriodDays: 2 }).validityExpiry, "2028-02-29");
  assert.throws(() => releaseDocument({ ...input(), letterDate: "2026-02-30" }));
  assert.throws(() => releaseDocument({ ...input(), effectivePeriodDays: 0 }));
  assert.throws(() => releaseDocument({ ...input(), manpower: [] }));
  assert.throws(() => releaseDocument({ ...input(), manpower: [input().manpower[0], input().manpower[0]] }));
  assert.equal(releasePermissions(reader).write, false);
  assert.equal(releasePermissions(author).delete, true);
  assert.equal(releasePermissions(author).approve, true);
  assert.equal(releasePermissions(author).administer, false);
  assert.equal(releasePermissions(reader).approve, false);
  assert.equal(releasePermissions(outsider).approve, false);
  assert.equal(releasePermissions(reader).delete, false);
  assert.equal(releasePermissions(outsider).delete, false);
  assert.equal(releasePermissions(outsider).read, false);
  assert.equal(releasePermissions({ ...approver, status: "rejected" }).read, false);
  assert.equal(releasePermissions({ ...approver, id: 0 }).read, false);
  assert.equal(maskIc("1234"), "••••");
  assert.equal(maskIc("X"), "••••");
});

test("both PDF fixtures, A4 pagination and missing originals", async () => {
  const oneBytes = await renderReleaseLetter(await fixture(1), releaseDocument(input()), "TEST-ONLY-2610_001");
  const one = await PDFDocument.load(oneBytes);
  assert.equal(one.getPageCount(), 1); assert.equal(one.getPage(0).getWidth(), 595.28);
  const manyBytes = await renderReleaseLetter(await fixture(2), releaseDocument(input(7)), "TEST-ONLY-2610_002");
  const many = await PDFDocument.load(manyBytes);
  assert.equal(many.getPageCount(), 4); many.getPages().forEach(p => assert.equal(p.getHeight(), 841.89));
  for (const [bytes, reference, count] of [[oneBytes, "TEST-ONLY-2610_001", 1], [manyBytes, "TEST-ONLY-2610_002", 7]] as const) {
    const extracted = spawnSync("pdftotext", ["-", "-"], { input: bytes, encoding: "utf8" });
    assert.equal(extracted.status, 0, "PDF text extraction must succeed");
    assert.ok(extracted.stdout.includes("TEST ONLY - NOT AN OFFICIAL LENOG TEMPLATE"));
    assert.ok(extracted.stdout.includes(reference));
    assert.ok(extracted.stdout.includes("15/10/2026"));
    assert.ok(extracted.stdout.includes("31/12/2026"));
    assert.ok(extracted.stdout.includes("01/01/2027"));
    for (let i = 1; i <= count; i++) assert.ok(extracted.stdout.includes(`SYNTHETIC PERSON ${i}`));
  }
  const missing = new OfficialTemplateProvider("/nonexistent-release-letter-originals");
  assert.equal((await missing.config()).ready, false);
  await assert.rejects(() => missing.get(1));
  const noContinuation = await fixture(2); delete noContinuation.snapshot.continuation; delete noContinuation.snapshot.continuationPage;
  await assert.rejects(() => renderReleaseLetter(noContinuation, releaseDocument(input(3)), null), /continuation/);
  const oldMapping = await fixture(1);
  oldMapping.snapshot.fields = oldMapping.snapshot.fields.filter(f => !f.key.startsWith("approver"));
  await assert.rejects(() => renderReleaseLetter(oldMapping, releaseDocument({ ...input(), approverName: "TEST APPROVER" }), null), /signature section/);
});

test("verified template manifests support and require both signature fields", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "release-template-test-"));
  try {
    const templates: Record<string, TemplateBundle["snapshot"]> = {};
    for (const type of [1, 2] as const) {
      const bundle = await fixture(type);
      const snapshot = { ...bundle.snapshot, pdfFile: `test-${type}.pdf`, sha256: createHash("sha256").update(bundle.pdf).digest("hex") };
      delete snapshot.continuation; delete snapshot.continuationPage;
      templates[String(type)] = snapshot;
      await fs.writeFile(path.join(directory, snapshot.pdfFile), bundle.pdf);
    }
    const manifest = { verifiedBy: "TEST FIXTURE ONLY", verifiedAt: "2026-10-15", referencePrefix: "TEST-ONLY", sequenceMode: "continuous", effectivePeriodConvention: "inclusive_calendar_days", templates };
    const save = () => fs.writeFile(path.join(directory, "manifest.json"), JSON.stringify(manifest));
    await save();
    const provider = new OfficialTemplateProvider(directory);
    assert.equal((await provider.config()).ready, true);
    for (const type of [1, 2] as const) {
      const bytes = await renderReleaseLetter(await provider.get(type), releaseDocument({ ...input(type), approverName: "MANIFEST APPROVER", approverPosition: "MANIFEST MANAGER" }), "2026/LSB/HSE/216");
      const text = spawnSync("pdftotext", ["-", "-"], { input: bytes, encoding: "utf8" });
      assert.equal(text.status, 0);
      assert.ok(text.stdout.includes("MANIFEST APPROVER"));
      assert.ok(text.stdout.includes("MANIFEST MANAGER"));
    }
    templates["2"].fields = templates["2"].fields.filter(f => f.key !== "approverPosition");
    await save();
    assert.equal((await provider.config()).ready, false);
    await assert.rejects(() => provider.get(2), /required letter field/);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("legacy PDF templates mark every draft page at the top and preserve void identification", async () => {
  for (const count of [1, 7]) {
    const document = releaseDocument(input(count));
    const bundle = await fixture(document.template);
    const draft = await renderReleaseLetter(bundle, document, "TEST-PREVIEW", DRAFT_LABEL);
    const pages = (await PDFDocument.load(draft)).getPageCount();
    for (let page = 1; page <= pages; page++) {
      const extracted = spawnSync("pdftotext", ["-f", String(page), "-l", String(page), "-", "-"], { input: draft, encoding: "utf8" });
      assert.equal(extracted.status, 0);
      assert.equal(extracted.stdout.trimStart().split("\n")[0], DRAFT_LABEL);
    }
    const clean = await renderReleaseLetter(bundle, document, "TEST-PREVIEW");
    const cleanText = spawnSync("pdftotext", ["-", "-"], { input: clean, encoding: "utf8" });
    assert.equal(cleanText.status, 0);
    assert.doesNotMatch(cleanText.stdout, /DRAFT|NOT FOR OFFICIAL USE|VOIDED/);
    const voided = await renderReleaseLetter(bundle, document, "TEST-PREVIEW", "VOIDED - NOT ISSUED");
    const voidedText = spawnSync("pdftotext", ["-raw", "-", "-"], { input: voided, encoding: "utf8" });
    assert.equal(voidedText.status, 0);
    assert.match(voidedText.stdout, /VOIDED/);
  }
});

test("migration runner applies 001–004 atomically and preserves existing approvers on repeat", async () => {
  const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
  assert.ok(connectionString, "An isolated test schema requires a configured development PostgreSQL connection");
  const schema = `release_runner_test_${randomBytes(8).toString("hex")}`;
  const admin = new pg.Pool({ connectionString, connectionTimeoutMillis: 10000 });
  let pool: pg.Pool | undefined;
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const scopedUrl = new URL(connectionString);
    scopedUrl.searchParams.set("options", `-c search_path=${schema},pg_catalog`);
    pool = new pg.Pool({ connectionString: scopedUrl.toString(), connectionTimeoutMillis: 10000 });
    const run = () => spawnSync(process.execPath, [new URL("../../../../scripts/migrate-release-letters.mjs", import.meta.url).pathname], {
      env: { ...process.env, APP_DATABASE_URL: scopedUrl.toString(), DATABASE_URL: "postgresql://invalid.invalid/unreachable" },
      encoding: "utf8", timeout: 20000,
    });
    // Force migration 003 to fail after 001/002; newly created module tables
    // must roll back, while the preexisting test-only table is preserved.
    await pool.query("CREATE TABLE hse_release_letter_approvers(code text PRIMARY KEY,name text,position text,user_id integer,CHECK(false))");
    assert.equal(run().status, 1);
    assert.equal((await pool.query("SELECT to_regclass('hse_release_letters') IS NULL AS rolled_back")).rows[0].rolled_back, true);
    await pool.query("DROP TABLE hse_release_letter_approvers");
    // Fresh seeds deliberately have no inferred account identity.
    assert.equal(run().status, 0);
    assert.deepEqual((await pool.query("SELECT user_id FROM hse_release_letter_approvers ORDER BY id")).rows, [{ user_id: null }, { user_id: null }]);
    await pool.query("CREATE TABLE users(id integer PRIMARY KEY,first_name text,last_name text)");
    assert.equal(run().status, 0);
    const seeded = (await pool.query("SELECT code,name,position,active FROM hse_release_letter_approvers ORDER BY id")).rows;
    assert.deepEqual(seeded, [
      { code: "dwayne-marshall-labangka", name: "Dwayne Marshall Labangka", position: "Chief Project Officer", active: true },
      { code: "muhammad-faiq-aim-bin-jusnih", name: "Muhammad Fa'iq Aim Bin Jusnih", position: "Assistant Operation Manager", active: true },
    ]);
    await pool.query("UPDATE hse_release_letter_approvers SET position='Administrator edit',active=false,version=2 WHERE code='dwayne-marshall-labangka'");
    const before = (await pool.query("SELECT * FROM hse_release_letter_approvers ORDER BY id")).rows;
    assert.equal(run().status, 0);
    assert.deepEqual((await pool.query("SELECT * FROM hse_release_letter_approvers ORDER BY id")).rows, before);
  } finally {
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});

test("pre-migration register remains readable and migration enables deletion without losing data", async () => {
  const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
  assert.ok(connectionString);
  const schema = `release_compat_test_${randomBytes(8).toString("hex")}`;
  const admin = new pg.Pool({ connectionString, connectionTimeoutMillis: 10000 });
  let pool: pg.Pool | undefined;
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    pool = new pg.Pool({ connectionString, options: `-c search_path=${schema},pg_catalog` });
    for (const name of ["001_release_letters", "002_release_letter_details"]) await pool.query(await fs.readFile(new URL(`../../../../lib/db/migrations/${name}.sql`, import.meta.url), "utf8"));
    await pool.query("CREATE TABLE users(id integer PRIMARY KEY,first_name text,last_name text)");
    await pool.query(await fs.readFile(new URL("../../../../lib/db/migrations/003_release_letter_approvers.sql", import.meta.url), "utf8"));
    const service = new ReleaseLetterService(pool, fixtures);
    let saved = await service.save(author, { ...input(), runningNumber: "TEST-COMPAT-001" });
    const before = (await pool.query("SELECT * FROM hse_release_letters ORDER BY id")).rows;
    assert.equal((await service.config(approver)).deletionReady, false);
    assert.equal((await service.config(approver)).permissions.delete, false);
    assert.equal((await service.list(author, "TEST-COMPAT-001", "Draft", 1)).total, 1);
    assert.equal((await service.detail(author, saved.id)).reference, "TEST-COMPAT-001");
    assert.ok((await service.pdf(author, saved.id, "preview")).bytes.length);
    await assert.rejects(service.remove(approver, saved.id, saved.version), { status: 503 });
    await assert.rejects(service.restore(approver, saved.id, saved.version), { status: 503 });
    assert.deepEqual((await pool.query("SELECT * FROM hse_release_letters ORDER BY id")).rows, before);
    saved = await service.save(author, { ...input(), runningNumber: "TEST-COMPAT-001" }, saved.id, saved.version);
    saved = await service.transition(author, saved.id, "submit", saved.version);
    saved = await service.transition(approver, saved.id, "approve", saved.version);
    saved = await service.transition(approver, saved.id, "issue", saved.version);
    const issued = (await pool.query("SELECT * FROM hse_release_letters WHERE id=$1", [saved.id])).rows[0];
    await pool.query(await fs.readFile(new URL("../../../../lib/db/migrations/004_release_letter_soft_delete.sql", import.meta.url), "utf8"));
    const after = (await pool.query("SELECT * FROM hse_release_letters WHERE id=$1", [saved.id])).rows[0];
    const { deleted_at, deleted_by, ...originalColumns } = after;
    assert.equal(deleted_at, null); assert.equal(deleted_by, null);
    assert.deepEqual(originalColumns, issued);
    assert.equal((await service.config(approver)).permissions.delete, true);
    assert.equal((await service.list(author, "TEST-COMPAT-001", "Issued", 1)).total, 1);
    saved = await service.transition(approver, saved.id, "void", saved.version, "Compatibility test");
    await service.remove(approver, saved.id, saved.version);
    assert.equal((await service.list(author, "TEST-COMPAT-001", "", 1)).total, 0);
  } finally {
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});

test("PostgreSQL persistence, lifecycle, numbering, audit and IC permissions", async t => {
  const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
  assert.ok(connectionString, "An isolated test schema requires a configured development PostgreSQL connection");
  const schema = `release_test_${randomBytes(8).toString("hex")}`;
  const admin = new pg.Pool({ connectionString, connectionTimeoutMillis: 10000 });
  let pool: pg.Pool | undefined;
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    pool = new pg.Pool({ connectionString, options: `-c search_path=${schema},pg_catalog`, max: 12, connectionTimeoutMillis: 10000 });
    await pool.query(await fs.readFile(new URL("../../../../lib/db/migrations/001_release_letters.sql", import.meta.url), "utf8"));
    await pool.query(await fs.readFile(new URL("../../../../lib/db/migrations/002_release_letter_details.sql", import.meta.url), "utf8"));
    await pool.query("CREATE TABLE hse_manpower_database(id integer PRIMARY KEY,name text,nric text,position text,archived_at timestamptz)");
    await pool.query("INSERT INTO hse_manpower_database VALUES(1,'SYNTHETIC DATABASE PERSON','TEST-SELECTED-IC','Test Position',NULL)");
    await pool.query("CREATE TABLE users(id integer PRIMARY KEY,first_name text,last_name text,company_type text,status text,position text)");
    await pool.query(`INSERT INTO users VALUES(301,'Dwayne Marshall','Labangka','lenog','pending','Account Title'),(302,'Muhammad Fa''iq Aim Bin','Jusnih','other','pending',NULL)`);
    await pool.query(await fs.readFile(new URL("../../../../lib/db/migrations/003_release_letter_approvers.sql", import.meta.url), "utf8"));
    await pool.query(await fs.readFile(new URL("../../../../lib/db/migrations/004_release_letter_soft_delete.sql", import.meta.url), "utf8"));
    await pool.query("CREATE TABLE sso_identities(user_id integer REFERENCES users(id))");
    await pool.query(await fs.readFile(new URL("../../../../lib/db/migrations/008_release_letter_account_linking.sql", import.meta.url), "utf8"));
    await pool.query("UPDATE hse_release_letter_approvers SET user_id=CASE WHEN id=1 THEN 102 ELSE 302 END");
    const service = new ReleaseLetterService(pool, fixtures);
    let letter = await service.save(author, input());
    await t.test("draft persists across service instances and consumes no number", async () => {
      assert.equal(letter.reference, null);
      assert.equal((await pool!.query("SELECT count(*)::int n FROM hse_release_letter_counters")).rows[0].n, 0);
      const reloaded = await new ReleaseLetterService(pool!, fixtures).detail(author, letter.id);
      assert.equal(reloaded.document.manpower[0].icNumber, "TEST-IC-1");
      assert.equal((await service.detail(reader, letter.id)).document.manpower[0].icNumber.includes("TEST-IC-1"), false);
      assert.equal((await service.list(author, "SYNTHETIC", "Draft", 1)).total, 1);
      assert.equal((await service.list(author, "TEST-IC", "", 1)).total, 0);
      assert.equal((await service.manpower(author, "DATABASE"))[0].icNumber, "TEST-SELECTED-IC");
      await assert.rejects(() => service.detail(outsider, letter.id), /permission/);
      await assert.rejects(() => service.manpower(reader, ""), /permission/);
      await assert.rejects(() => service.save(reader, input()), /permission/);
      await assert.rejects(() => service.pdf(reader, letter.id, "preview"), /permission/);
      await assert.rejects(() => service.save(author, { ...input(), manpower: [{ ...input().manpower[0], sourceId: 999 }] }), /no longer exists/);
    });
    await t.test("optimistic editing, approver identity and legal transitions", async () => {
      letter = await service.save(author, input(2), letter.id, letter.version);
      await assert.rejects(() => service.save(author, input(), letter.id, 1), /changed/);
      await assert.rejects(() => service.transition(approver, letter.id, "issue", letter.version), /approved/);
      letter = await service.transition(author, letter.id, "submit", letter.version);
      assert.equal(letter.reference, null);
      await assert.rejects(() => service.save(author, input(), letter.id, letter.version), /Only drafts/);
      await assert.rejects(() => service.transition(author, letter.id, "approve", letter.version), /account ID mismatch/);
      await assert.rejects(() => service.transition({ ...approver, id: author.id }, letter.id, "approve", letter.version), /account ID mismatch/);
      letter = await service.transition(approver, letter.id, "approve", letter.version);
      assert.equal(letter.reference, null);
      letter = await service.transition(approver, letter.id, "return", letter.version, "Test revision");
      assert.equal(letter.templateVersion, null);
      letter = await service.transition(author, letter.id, "submit", letter.version);
      letter = await service.transition(approver, letter.id, "approve", letter.version);
      letter = await service.transition(approver, letter.id, "issue", letter.version);
      assert.equal(letter.reference, "TEST-ONLY-2610_001");
      await assert.rejects(() => service.save(author, input(), letter.id, letter.version), /Only drafts/);
      await assert.rejects(() => service.transition(approver, letter.id, "return", letter.version, "test"), /unissued/);
      const pdf = await service.pdf(author, letter.id, "download");
      assert.equal((await PDFDocument.load(pdf.bytes)).getPageCount(), 1);
      const unavailable = new ReleaseLetterService(pool!, new OfficialTemplateProvider("/missing-originals"));
      assert.deepEqual((await unavailable.pdf(author, letter.id, "download")).bytes, pdf.bytes);
    });
    await t.test("both admin roles approve their own and another employee's submissions", async () => {
      // Model the reported approved Super Admin role; these are synthetic actors,
      // not Mohd Syahmi's LIVE account or letter 223.
      for (const [index, role] of ["super_admin", "hse_super_admin"].entries()) {
        const admin = { ...author, id: 110 + index, firstName: "Synthetic", lastName: role, role, department: "Finance", moduleAccess: [], moduleViewOnly: ["hse"] };
        const permissions = releasePermissions(admin);
        assert.equal(permissions.approve, true);
        assert.equal(permissions.administer, true);
        for (const status of ["pending", "rejected"]) {
          assert.equal(releasePermissions({ ...admin, status }).approve, false);
        }
        let own = await service.save(admin, { ...input(), approverId: admin.id });
        own = await service.transition(admin, own.id, "submit", own.version);
        const ownBefore = await service.detail(admin, own.id);
        assert.equal(ownBefore.approval.allowed, true);
        own = await service.transition(admin, own.id, "approve", own.version, undefined, undefined, role === "super_admin", role === "super_admin" ? 1 : undefined);
        assert.equal(own.status, "Approved");
        assert.equal(own.approved_by, admin.id);

        await pool!.query("UPDATE hse_release_letter_approvers SET user_id=$1 WHERE id=1", [admin.id]);
        let other = await service.save(author, { ...input(), approverRecordId: 1 });
        other = await service.transition(author, other.id, "submit", other.version);
        const pendingBefore = await service.detail(admin, other.id);
        for (const denied of [reader, outsider, { ...admin, status: "pending" }, { ...admin, id: 0 }]) {
          await assert.rejects(service.transition(denied, other.id, "approve", other.version), { status: 403 });
        }
        assert.deepEqual(await service.detail(admin, other.id), pendingBefore);
        const startedAt = Date.now();
        other = await service.transition(admin, other.id, "approve", other.version, undefined, undefined, role === "super_admin", role === "super_admin" ? 1 : undefined);
        assert.equal(other.status, "Approved");
        assert.equal(other.approved_by, admin.id);
        assert.ok(other.approved_at instanceof Date && other.approved_at.getTime() >= startedAt);
        assert.equal(other.document.approverName, "Dwayne Marshall Labangka");
        const history = (await service.detail(admin, other.id)).audit;
        assert.deepEqual(history.slice(0, pendingBefore.audit.length), pendingBefore.audit);
        const approved = history[history.length - 1];
        assert.equal(approved.event, role === "super_admin" ? "Super Admin Approval on Behalf of Selected Signatory" : "Approved");
        assert.equal(approved.actor_id, admin.id);
        assert.equal(approved.actor_name, "Synthetic " + role);
        assert.ok(approved.created_at instanceof Date);
        assert.equal(approved.details.to, "Approved");
        await assert.rejects(service.transition(admin, other.id, "approve", other.version), { status: 409 });
      }
    });
    await pool!.query("UPDATE hse_release_letter_approvers SET user_id=102 WHERE id=1");
    await t.test("system Super Admin overrides only identity checks, preserves signatory and records actual authority", async () => {
      const systemAdmin = { ...author,id: 118,role: "super_admin",firstName: "Actual",lastName: "System Admin" };
      for (const linkedId of [null,302]) {
        await pool!.query("UPDATE hse_release_letter_approvers SET user_id=$1 WHERE id=1",[linkedId]);
        let pending=await service.save(author,{ ...input(),approverRecordId: 1,runningNumber: `TEST/OVERRIDE/${linkedId ?? "MISSING"}` });
        const originalDocument={ ...pending.document };
        pending=await service.transition(author,pending.id,"submit",pending.version);
        const before=await service.detail(systemAdmin,pending.id);
        assert.equal(before.approval.allowed,true);
        assert.equal(before.approval.superAdminOverride,true);
        for (const denied of [approver,{ ...approver,role: "user" },{ ...approver,role: "hr_super_admin" },{ ...approver,role: "dc_super_admin" }]) {
          const detail=await service.detail(denied,pending.id);
          assert.equal(detail.approval.allowed,false);
          assert.match(detail.approval.reason!,linkedId === null ? /no linked/ : /account ID mismatch/);
          await assert.rejects(service.transition(denied,pending.id,"approve",pending.version,"forged override",undefined,true),{ status: 403 });
        }
        for (const status of ["pending","rejected"]) await assert.rejects(service.transition({ ...systemAdmin,status },pending.id,"approve",pending.version,undefined,undefined,true),{ status: 403 });
        await assert.rejects(service.transition(systemAdmin,pending.id,"approve",pending.version),/Confirm.*Super Admin authority/);
        assert.deepEqual((await service.detail(systemAdmin,pending.id)).audit,before.audit);
        await pool!.query("UPDATE hse_release_letter_approvers SET active=false WHERE id=1");
        assert.equal((await service.detail(systemAdmin,pending.id)).approval.allowed,true,"Super Admin can choose another active signatory");
        await assert.rejects(service.transition(systemAdmin,pending.id,"approve",pending.version,undefined,undefined,true,1),{ status: 400 });
        await pool!.query("UPDATE hse_release_letter_approvers SET active=true WHERE id=1");
        const approved=await service.transition(systemAdmin,pending.id,"approve",pending.version,"Verified administrative review",undefined,true,1);
        assert.equal(approved.approved_by,systemAdmin.id);
        assert.deepEqual(approved.document,originalDocument);
        const after=await service.detail(systemAdmin,approved.id);
        assert.deepEqual(after.audit.slice(0,-1),before.audit);
        const event=after.audit.at(-1)!;
        assert.equal(event.event,"Super Admin Approval on Behalf of Selected Signatory");
        assert.equal(event.actor_id,systemAdmin.id);
        assert.equal(event.actor_name,"Actual System Admin");
        assert.equal(event.details.action,event.event);
        assert.equal(event.details.administrativeOverride,true);
        assert.equal(event.details.authenticatedPortalUserId,systemAdmin.id);
        assert.equal(event.details.actualApproverName,"Actual System Admin");
        assert.equal(event.details.approverRecordId,1);
        assert.equal(event.details.selectedApproverUserId,linkedId);
        assert.equal(event.details.approverName,originalDocument.approverName);
        assert.equal(event.details.approverPosition,originalDocument.approverPosition);
        assert.equal(event.details.reference,pending.reference);
        assert.equal(event.details.reason,"Verified administrative review");
        assert.equal(new Date(event.details.approvedAt as string).getTime(),approved.approved_at!.getTime());
        await assert.rejects(service.transition(systemAdmin,approved.id,"approve",approved.version,undefined,undefined,true),{ status: 409 });
      }
      // System Super Admin can approve as creator or latest submitter.
      for (const creatorIsAdmin of [true,false]) {
        const creator=creatorIsAdmin ? systemAdmin : author;
        let own=await service.save(creator,{ ...input(),approverRecordId: 1 });
        own=await service.transition(systemAdmin,own.id,"submit",own.version);
        const before=await service.detail(systemAdmin,own.id);
        assert.equal(before.approval.allowed,true);
        const approved=await service.transition(systemAdmin,own.id,"approve",own.version,undefined,undefined,true,1);
        assert.equal(approved.status,"Approved");
        assert.equal(approved.approved_by,systemAdmin.id);
        assert.equal((await service.detail(systemAdmin,own.id)).audit.at(-1)!.actor_id,systemAdmin.id);
      }
      await pool!.query("UPDATE hse_release_letter_approvers SET user_id=102 WHERE id=1");
    });
    await t.test("Super Admin selects only configured active signatories; ordinary approvers cannot choose on behalf",async () => {
      const systemAdmin={ ...author,id: 119,role: "super_admin",firstName: "Adam",lastName: "Fabian" };
      let pending=await service.save(author,{ ...input(),runningNumber: "TEST/SELECTED/SIGNATORY",approverRecordId: 1 });
      pending=await service.transition(author,pending.id,"submit",pending.version);
      const before=await service.detail(systemAdmin,pending.id);
      await assert.rejects(service.transition(systemAdmin,pending.id,"approve",pending.version,undefined,undefined,true),/Select an active/);
      await assert.rejects(service.transition(systemAdmin,pending.id,"approve",pending.version,undefined,undefined,true,999),/authorized document signatory/);
      await assert.rejects(service.transition(approver,pending.id,"approve",pending.version,undefined,undefined,true,2),{ status: 403 });
      await pool!.query("UPDATE hse_release_letter_approvers SET active=false WHERE id=2");
      await assert.rejects(service.transition(systemAdmin,pending.id,"approve",pending.version,undefined,undefined,true,2),/active authorized/);
      await pool!.query("UPDATE hse_release_letter_approvers SET active=true WHERE id=2");
      assert.deepEqual((await service.detail(systemAdmin,pending.id)).audit,before.audit);
      const selected=(await service.config(author)).approvers.find(a => a.id===2)!;
      const approved=await service.transition(systemAdmin,pending.id,"approve",pending.version,"On behalf of selected signatory",undefined,true,2);
      assert.equal(approved.created_by,pending.created_by);
      assert.equal(approved.reference,pending.reference);
      assert.equal(approved.approved_by,systemAdmin.id);
      assert.deepEqual(approved.document,{ ...pending.document,approverRecordId: selected.id,approverId: selected.userId,approverName: selected.name,approverPosition: selected.position });
      const after=await service.detail(systemAdmin,approved.id);
      assert.equal(after.submitted_by,before.submitted_by);
      assert.deepEqual(after.audit.slice(0,-1),before.audit);
      const audit=after.audit.at(-1)!;
      assert.equal(audit.actor_id,systemAdmin.id);
      assert.equal(audit.actor_name,"Adam Fabian");
      assert.equal(audit.details.approverRecordId,selected.id);
      assert.equal(audit.details.approverName,selected.name);
      assert.equal(audit.details.action,"Super Admin Approval on Behalf of Selected Signatory");
      assert.deepEqual(audit.details.systemApprovalActor,{ userId: systemAdmin.id,name: "Adam Fabian",role: "super_admin" });
      assert.deepEqual(audit.details.documentSignatory,{ approverRecordId: selected.id,linkedPortalUserId: selected.userId,name: selected.name,position: selected.position });
    });
    await t.test("ordinary editor self-approval records the actual actor and rejects inactive and unauthorized approval", async () => {
      const editor = { ...author, id: 105, firstName: "Ordinary", lastName: "Editor", department: "Finance" };
      await pool!.query("UPDATE hse_release_letter_approvers SET user_id=$1 WHERE id=1", [editor.id]);
      let row = await service.save(author, { ...input(), approverRecordId: 1 });
      row = await service.transition(author, row.id, "submit", row.version);
      const before = await service.detail(author, row.id);
      for (const denied of [author, reader, outsider, { ...editor, status: "pending" }, { ...editor, status: "rejected" }, { ...editor, id: 0 }]) {
        await assert.rejects(service.transition(denied, row.id, "approve", row.version), { status: 403 });
      }
      assert.deepEqual(await service.detail(author, row.id), before);
      row = await service.transition(editor, row.id, "approve", row.version);
      assert.equal(row.status, "Approved");
      assert.equal(row.approved_by, editor.id);
      assert.ok(row.approved_at instanceof Date);
      assert.equal(row.document.approverName, "Dwayne Marshall Labangka");
      const approved = (await service.detail(author, row.id)).audit.find(entry => entry.event === "Approved")!;
      assert.equal(approved.actor_id, editor.id);
      assert.equal(approved.actor_name, "Ordinary Editor");
      assert.ok(approved.created_at instanceof Date);
      await assert.rejects(service.transition(editor, row.id, "approve", row.version), { status: 409 });
      for (const action of ["issue", "void", "return"] as const) {
        await assert.rejects(service.transition(editor, row.id, action, row.version, "test"), { status: 403 });
      }
      await assert.rejects(service.manageApprovers(editor), { status: 403 });
      row = await service.transition(approver, row.id, "return", row.version, "Resubmit test");
      row = await service.transition(editor, row.id, "submit", row.version);
      assert.equal((await service.detail(editor, row.id)).submitted_by, editor.id);
      await assert.rejects(service.transition(author, row.id, "approve", row.version), { status: 403 });
      assert.equal((await service.detail(editor, row.id)).approval.allowed, true);
      row = await service.transition(editor, row.id, "approve", row.version);
      assert.equal(row.status, "Approved");
      assert.equal(row.approved_by, editor.id);
      let own = await service.save(editor, { ...input(), approverRecordId: 1, runningNumber: "TEST/SELF/EDITOR" });
      own = await service.transition(editor, own.id, "submit", own.version);
      const ownBefore = await service.detail(editor, own.id);
      assert.equal(ownBefore.approval.allowed, true);
      own = await service.transition(editor, own.id, "approve", own.version);
      assert.equal(own.status, "Approved");
      assert.equal(own.approved_by, editor.id);
      assert.equal(own.reference, "TEST/SELF/EDITOR");
      assert.deepEqual(own.document, ownBefore.document);
      const ownHistory = (await service.detail(editor, own.id)).audit;
      assert.deepEqual(ownHistory.slice(0, ownBefore.audit.length), ownBefore.audit);
      assert.equal(ownHistory.at(-1)!.actor_id, editor.id);
      assert.equal(ownHistory.at(-1)!.event, "Approved");
      assert.equal((await PDFDocument.load((await service.pdf(editor, own.id, "preview")).bytes)).getPageCount(), 1);
      await pool!.query("UPDATE hse_release_letter_approvers SET user_id=102 WHERE id=1");
    });
    await t.test("concurrent issuance allocates unique numbers without duplicate issuance", async () => {
      const approved = await Promise.all(Array.from({ length: 10 }, async () => {
        let row = await service.save(author, input()); row = await service.transition(author, row.id, "submit", row.version); return service.transition(approver, row.id, "approve", row.version);
      }));
      const issued = await Promise.all(approved.map(row => service.transition(approver, row.id, "issue", row.version)));
      assert.equal(new Set(issued.map(row => row.reference)).size, 10);
      assert.equal((await pool!.query("SELECT max(value)::int n FROM hse_release_letter_counters")).rows[0].n, 11);
      let row = await service.save(author, input()); row = await service.transition(author, row.id, "submit", row.version); row = await service.transition(approver, row.id, "approve", row.version);
      const results = await Promise.allSettled([service.transition(approver, row.id, "issue", row.version), service.transition(approver, row.id, "issue", row.version)]);
      assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
      assert.equal((await pool!.query("SELECT max(value)::int n FROM hse_release_letter_counters")).rows[0].n, 12);
    });
    await t.test("void preserves PDF/reference and audit cannot be erased", async () => {
      const original = (await pool!.query("SELECT issued_pdf FROM hse_release_letters WHERE id=$1", [letter.id])).rows[0].issued_pdf;
      await assert.rejects(() => service.transition(approver, letter.id, "void", letter.version, ""), /reason/);
      letter = await service.transition(approver, letter.id, "void", letter.version, "Synthetic test void");
      assert.equal(letter.reference, "TEST-ONLY-2610_001");
      assert.deepEqual((await pool!.query("SELECT issued_pdf FROM hse_release_letters WHERE id=$1", [letter.id])).rows[0].issued_pdf, original);
      assert.ok((await service.pdf(author, letter.id, "download")).filename.includes("VOIDED"));
      const history = (await service.detail(author, letter.id)).audit;
      assert.ok(history.some(event => event.event === "Created")); assert.ok(history.some(event => event.event === "Edited")); assert.ok(history.some(event => event.event === "Voided"));
      assert.ok(!JSON.stringify(history).includes("TEST-IC-1"));
      await assert.rejects(() => pool!.query("DELETE FROM hse_release_letter_audit WHERE letter_id=$1", [letter.id]), /immutable/);
    });
    await t.test("missing official templates block approval without allocating a number", async () => {
      const unavailable = new ReleaseLetterService(pool!, new OfficialTemplateProvider("/missing-originals"));
      let row = await unavailable.save(author, input()); row = await unavailable.transition(author, row.id, "submit", row.version);
      await assert.rejects(() => unavailable.transition(approver, row.id, "approve", row.version), /templates|Templates/);
      assert.equal((await unavailable.detail(author, row.id)).status, "Pending Approval");
      assert.equal((await pool!.query("SELECT max(value)::int n FROM hse_release_letter_counters")).rows[0].n, 12);
    });
    await t.test("failed issuance rolls back counter allocation and keeps approval", async () => {
      let row = await service.save(author, input()); row = await service.transition(author, row.id, "submit", row.version); row = await service.transition(approver, row.id, "approve", row.version);
      await pool!.query("UPDATE hse_release_letters SET template_snapshot=jsonb_set(template_snapshot,'{fields,0,width}','10000'::jsonb) WHERE id=$1", [row.id]);
      await assert.rejects(() => service.transition(approver, row.id, "issue", row.version), /outside/);
      assert.equal((await service.detail(author, row.id)).status, "Approved");
      assert.equal((await pool!.query("SELECT value FROM hse_release_letter_counters WHERE series='TEST-ONLY'")).rows[0].value, 12);
    });
    await t.test("verified monthly sequence resets without duplicate references", async () => {
      const monthly: TemplateProvider = { config: fixtures.config, get: async type => { const bundle = await fixture(type); bundle.snapshot.referencePrefix = "TEST-MONTH"; bundle.snapshot.sequenceMode = "monthly"; return bundle; } };
      const monthlyService = new ReleaseLetterService(pool!, monthly);
      const issue = async (date: string) => { let row = await monthlyService.save(author, { ...input(), letterDate: date }); row = await monthlyService.transition(author, row.id, "submit", row.version); row = await monthlyService.transition(approver, row.id, "approve", row.version); return monthlyService.transition(approver, row.id, "issue", row.version); };
      assert.equal((await issue("2026-10-15")).reference, "TEST-MONTH-2610_001");
      assert.equal((await issue("2026-10-20")).reference, "TEST-MONTH-2610_002");
      assert.equal((await issue("2026-11-01")).reference, "TEST-MONTH-2611_001");
    });
    await t.test("manual reference and approver details persist, edit, preview and issue in both templates", async () => {
      const countersBefore = (await pool!.query("SELECT * FROM hse_release_letter_counters ORDER BY series")).rows;
      for (const count of [1, 3]) {
        const document = { ...input(count), approverId: 109, runningNumber: `2026/LSB/HSE/${215 + count}`, approverName: "SYNTHETIC APPROVER", approverPosition: "HSE Test Manager" };
        let row = await service.save(author, document);
        assert.equal(row.reference, document.runningNumber);
        assert.equal(row.document.template, count === 1 ? 1 : 2);
        assert.equal((await service.list(author, document.runningNumber, "Draft", 1)).letters[0].reference, document.runningNumber);
        row = await service.save(author, { ...document, approverName: "UPDATED APPROVER", approverPosition: "Updated HSE Manager" }, row.id, row.version);
        const reloaded = await new ReleaseLetterService(pool!, fixtures).detail(author, row.id);
        assert.equal(reloaded.document.runningNumber, document.runningNumber);
        assert.equal(reloaded.document.approverName, "UPDATED APPROVER");
        assert.equal(reloaded.document.approverPosition, "Updated HSE Manager");
        const stored = (await pool!.query("SELECT reference,document FROM hse_release_letters WHERE id=$1", [row.id])).rows[0];
        assert.equal(stored.reference, document.runningNumber);
        assert.equal(stored.document.approverName, "UPDATED APPROVER");
        const preview = await service.pdf(author, row.id, "preview");
        row = await service.transition(author, row.id, "submit", row.version);
        row = await service.transition({ ...approver, id: 109 }, row.id, "approve", row.version);
        row = await service.transition(approver, row.id, "issue", row.version);
        assert.equal(row.reference, document.runningNumber);
        for (const pdf of [preview, await service.pdf(author, row.id, "download")]) {
          const extracted = spawnSync("pdftotext", ["-", "-"], { input: pdf.bytes, encoding: "utf8" });
          assert.equal(extracted.status, 0);
          for (const value of [document.runningNumber, "UPDATED APPROVER", "Updated HSE Manager"]) assert.ok(extracted.stdout.includes(value), value);
        }
        await assert.rejects(() => service.save(author, document), /already in use/);
        row = await service.transition(approver, row.id, "void", row.version, "Test reference retention");
        await assert.rejects(() => service.save(author, document), /already in use/);
      }
      assert.deepEqual((await pool!.query("SELECT * FROM hse_release_letter_counters ORDER BY series")).rows, countersBefore);
    });
    await t.test("duplicate draft creates and edits roll back with a conflict, including concurrent saves", async () => {
      const document = { ...input(), runningNumber: "2026/LSB/HSE/999" };
      const results = await Promise.allSettled(Array.from({ length: 5 }, () => service.save(author, document)));
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      for (const result of results) if (result.status === "rejected") assert.equal(result.reason.status, 409);
      const other = await service.save(author, { ...document, runningNumber: "2026/LSB/HSE/1000" });
      await assert.rejects(() => service.save(author, document, other.id, other.version), /already in use/);
      assert.equal((await service.detail(author, other.id)).reference, "2026/LSB/HSE/1000");
      assert.equal((await service.detail(author, other.id)).version, other.version);
      const edited = await service.save(author, { ...document, runningNumber: "2026/LSB/HSE/1001" }, other.id, other.version);
      assert.equal(edited.reference, "2026/LSB/HSE/1001");
      assert.equal((await service.list(author, "2026/LSB/HSE/1000", "", 1)).total, 0);
      const cleared = await service.save(author, { ...document, runningNumber: "" }, edited.id, edited.version);
      assert.equal(cleared.reference, null);
    });
    await t.test("automatic numbering skips manually reserved automatic references", async () => {
      const provider: TemplateProvider = { config: fixtures.config, get: async type => { const bundle = await fixture(type); bundle.snapshot.referencePrefix = "TEST-SKIP"; return bundle; } };
      const skipService = new ReleaseLetterService(pool!, provider);
      const reserved = await skipService.save(author, { ...input(), runningNumber: "TEST-SKIP-2610_001" });
      await skipService.remove(approver, reserved.id, reserved.version);
      let row = await skipService.save(author, input());
      row = await skipService.transition(author, row.id, "submit", row.version);
      row = await skipService.transition(approver, row.id, "approve", row.version);
      row = await skipService.transition(approver, row.id, "issue", row.version);
      assert.equal(row.reference, "TEST-SKIP-2610_002");
    });
    await t.test("configured approver ignores client designation and refreshes before approval", async () => {
      const saved = await service.save(author, { ...input(), approverRecordId: 1, approverName: "spoofed", approverPosition: "spoofed" });
      assert.equal(saved.document.approverName, "Dwayne Marshall Labangka");
      assert.equal(saved.document.approverPosition, "Chief Project Officer");
      const [configured] = await service.manageApprovers(approver);
      await service.updateApprover(approver, configured.id, { name: configured.name, active: configured.active, version: configured.version, position: "Updated Manager" });
      const pending = await service.transition(author, saved.id, "submit", saved.version);
      const approved = await service.transition(approver, pending.id, "approve", pending.version);
      assert.equal(approved.document.approverPosition, "Updated Manager");
      await assert.rejects(service.updateApprover(reader, 1, {}), /super admin/);
      await assert.rejects(service.save(author, { ...input(), approverRecordId: 999 }), /configured/);
      await assert.rejects(service.preview(reader, input()), /permission/);
    });
    await t.test("approver settings reuse users without granting login permissions and preserve saved snapshots", async () => {
      const options = (await service.config(author)).approvers;
      assert.equal(options.length, 2);
      assert.deepEqual(options.map(p => p.userId), [102, 302]);
      const originalUsers = (await pool!.query("SELECT * FROM users ORDER BY id")).rows;
      const saved = await service.save(author, { ...input(), approverRecordId: 2 });
      assert.equal(saved.status, "Draft"); assert.equal(saved.approved_at, null);
      assert.equal(saved.document.approverId, 302);
      assert.equal(saved.document.approverName, "Muhammad Fa'iq Aim Bin Jusnih");
      const configured = options[1];
      const update = { name: configured.name, position: "Revised designation", active: true, version: configured.version };
      await assert.rejects(service.updateApprover(author, configured.id, update), /super admin/);
      await assert.rejects(service.manageApprovers(reader), /super admin/);
      await assert.rejects(service.updateApprover(approver, configured.id, { ...update, position: " " }));
      await service.updateApprover(approver, configured.id, update);
      await assert.rejects(service.updateApprover(approver, configured.id, update), /changed/);
      assert.equal((await service.detail(author, saved.id)).document.approverPosition, "Assistant Operation Manager");
      const pdf = await service.pdf(author, saved.id, "preview");
      assert.ok(spawnSync("pdftotext", ["-", "-"], { input: pdf.bytes, encoding: "utf8" }).stdout.includes("Assistant Operation Manager"));
      const lettersBefore = (await pool!.query("SELECT * FROM hse_release_letters ORDER BY id")).rows;
      await pool!.query(await fs.readFile(new URL("../../../../lib/db/migrations/003_release_letter_approvers.sql", import.meta.url), "utf8"));
      assert.equal((await service.config(author)).approvers[1].position, "Revised designation");
      assert.deepEqual((await pool!.query("SELECT * FROM users ORDER BY id")).rows, originalUsers);
      assert.deepEqual((await pool!.query("SELECT * FROM hse_release_letters ORDER BY id")).rows, lettersBefore);
      const [current] = (await service.manageApprovers(approver)).filter(p => p.id === 2);
      await service.updateApprover(approver, 2, { name: current.name, position: current.position, active: false, version: current.version });
      await assert.rejects(service.save(author, { ...input(), approverRecordId: 2 }), /active/);
      assert.equal((await service.config(author)).approvers.length, 1);
      assert.equal((await service.detail(author, saved.id)).document.approverName, "Muhammad Fa'iq Aim Bin Jusnih");
    });
    await t.test("soft deletion enforces roles and statuses, preserves history and supports recovery", async () => {
      const document = { ...input(), runningNumber: "TEST-DELETE-2610_001" };
      let draft = await service.save(author, document);
      assert.equal((await service.config(author)).permissions.delete, true);
      for (const user of [reader, outsider, { ...approver, status: "pending" }, { ...outsider, role: "dc_super_admin" }, { ...author, id: 0 }]) {
        await assert.rejects(service.remove(user, draft.id, draft.version), { status: 403 });
        await assert.rejects(service.restore(user, draft.id, draft.version), { status: 403 });
      }
      await assert.rejects(service.restore(author, draft.id, draft.version), { status: 403 });
      await assert.rejects(service.remove(author, draft.id, draft.version + 1), { status: 409 });
      const before = (await pool!.query("SELECT * FROM hse_release_letters WHERE id=$1", [draft.id])).rows[0];
      const counters = (await pool!.query("SELECT * FROM hse_release_letter_counters ORDER BY series")).rows;
      const total = (await service.list(author, "", "", 1)).total;
      const results = await Promise.allSettled([service.remove(author, draft.id, draft.version), service.remove(author, draft.id, draft.version)]);
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      const deleted = (await pool!.query("SELECT * FROM hse_release_letters WHERE id=$1", [draft.id])).rows[0];
      assert.ok(deleted.deleted_at); assert.equal(deleted.deleted_by, author.id);
      for (const key of ["document", "reference", "status", "issued_pdf", "template_pdf", "created_at"]) assert.deepEqual(deleted[key], before[key]);
      assert.equal((await service.list(author, "", "", 1)).total, total - 1);
      assert.equal((await service.list(author, document.runningNumber, "Draft", 1)).total, 0);
      await assert.rejects(service.detail(author, draft.id), { status: 404 });
      await assert.rejects(service.pdf(approver, draft.id, "preview"), { status: 404 });
      await assert.rejects(service.save(author, input(), draft.id, deleted.version), { status: 404 });
      await assert.rejects(service.transition(approver, draft.id, "submit", deleted.version), { status: 404 });
      await assert.rejects(service.save(author, document), /already in use/);
      await assert.rejects(service.restore(approver, draft.id, draft.version), { status: 409 });
      draft = await service.restore(approver, draft.id, deleted.version);
      assert.equal((await service.detail(author, draft.id)).reference, document.runningNumber);
      const audit = (await service.detail(approver, draft.id)).audit;
      assert.ok(audit.some(e => e.event === "Deleted" && e.actor_id === author.id));
      assert.ok(audit.some(e => e.event === "Restored"));
      await assert.rejects(service.restore(approver, draft.id, draft.version), { status: 409 });
      for (const action of ["submit", "approve", "issue"] as const) {
        draft = await service.transition(action === "submit" ? author : approver, draft.id, action, draft.version);
        await assert.rejects(service.remove(approver, draft.id, draft.version), { status: 409 });
        await assert.rejects(service.remove(author, draft.id, draft.version), { status: 409 });
      }
      draft = await service.transition(approver, draft.id, "void", draft.version, "Synthetic deletion test");
      const issued = (await pool!.query("SELECT issued_pdf FROM hse_release_letters WHERE id=$1", [draft.id])).rows[0].issued_pdf;
      await service.remove(author, draft.id, draft.version);
      const voided = (await pool!.query("SELECT * FROM hse_release_letters WHERE id=$1", [draft.id])).rows[0];
      assert.deepEqual(voided.issued_pdf, issued);
      assert.equal((await service.list(author, document.runningNumber, "Voided", 1)).total, 0);
      await assert.rejects(service.save(author, document), /already in use/);
      await pool!.query(await fs.readFile(new URL("../../../../lib/db/migrations/004_release_letter_soft_delete.sql", import.meta.url), "utf8"));
      assert.deepEqual((await pool!.query("SELECT * FROM hse_release_letters WHERE id=$1", [draft.id])).rows[0], voided);
      const restored = await service.restore({ ...approver, role: "super_admin" }, draft.id, voided.version);
      assert.equal(restored.status, "Voided");
      assert.deepEqual((await pool!.query("SELECT * FROM hse_release_letter_counters ORDER BY series")).rows, counters);
    });
    await t.test("repeat migration preserves legacy documents and issued PDF bytes", async () => {
      const { runningNumber, approverName, approverPosition, approverId, ...legacyInput } = input();
      const old = (await pool!.query("INSERT INTO hse_release_letters(document,created_by) VALUES($1::jsonb,$2) RETURNING *", [JSON.stringify({ ...legacyInput, template: 1, validityExpiry: "2027-01-01" }), author.id])).rows[0];
      const before = (await pool!.query("SELECT * FROM hse_release_letters ORDER BY id")).rows;
      for (let i = 0; i < 2; i++) await pool!.query(await fs.readFile(new URL("../../../../lib/db/migrations/002_release_letter_details.sql", import.meta.url), "utf8"));
      assert.deepEqual((await pool!.query("SELECT * FROM hse_release_letters ORDER BY id")).rows, before);
      const reloaded = await service.detail(author, old.id);
      assert.equal(reloaded.document.runningNumber, "");
      assert.equal(reloaded.document.approverName, "");
      assert.equal(reloaded.document.approverPosition, "");
      const edited = await service.save(author, { ...legacyInput, approverName: "New approver", approverPosition: "Manager" }, old.id, old.version);
      assert.equal(edited.document.approverName, "New approver");
    });
  } finally {
    await pool?.end();
    // Only this randomly named test schema is removed; public HSE records are untouched.
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});
