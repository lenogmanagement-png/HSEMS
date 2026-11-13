import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import fs from "node:fs/promises";
import express from "express";
import cookieParser from "cookie-parser";
import pg from "pg";
import { getTableConfig } from "drizzle-orm/pg-core";
import { chromium, type BrowserContext } from "playwright-core";
import { ReleaseLetterService } from "./release-letter-service";
import { fixtures } from "./release-letter.fixtures";

test("Development: separate database-backed sessions approve only their selected letters by stable identity", async () => {
  const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
  assert.ok(connectionString);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(connectionString).hostname), "Account acceptance tests require an isolated local Development PostgreSQL instance.");
  const schema = `release_identity_test_${randomBytes(8).toString("hex")}`;
  const admin = new pg.Pool({ connectionString });
  let pool: pg.Pool | undefined;
  let server: ReturnType<express.Express["listen"]> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let authPool: pg.Pool | undefined;
  const originalUrl = process.env.APP_DATABASE_URL;
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const scoped = new URL(connectionString);
    scoped.searchParams.set("options", `-c search_path=${schema},pg_catalog`);
    process.env.APP_DATABASE_URL = scoped.toString();
    // Import after selecting this isolated schema: exercise production session
    // lookup and current database permissions, without external staff SSO.
    const db = await import("@workspace/db");
    authPool = db.pool;
    pool = new pg.Pool({ connectionString: scoped.toString() });
    for (const table of [db.usersTable, db.sessionsTable, db.loginLogsTable, db.ssoIdentitiesTable]) {
      const config = getTableConfig(table);
      await pool.query(`CREATE TABLE "${config.name}" (${config.columns.map(c => `"${c.name}" ${c.getSQLType()}`).join(",")})`);
    }
    await pool.query("ALTER TABLE users ADD PRIMARY KEY(id)");
    await pool.query("ALTER TABLE sessions ALTER COLUMN created_at SET DEFAULT now(), ALTER COLUMN last_active_at SET DEFAULT now()");
    const accounts: [number, string, string, string, string[]][] = [
      [1001, "Synthetic", "Submitter", "user", []],
      [1002, "Dwayne Marshall", "Labangka", "user", []],
      [1003, "Muhammad Fa'iq Aim Bin", "Jusnih", "user", []],
      [1004, "Dwayne Marshall", "Labangka", "hse_super_admin", []],
      [1005, "Synthetic", "Reader", "user", ["hse"]],
      [1006, "Actual", "System Admin", "super_admin", []],
    ];
    for (const [id, first, last, role, viewOnly] of accounts) {
      await pool.query("INSERT INTO users(id,first_name,last_name,email,password_hash,phone,company_type,department,status,role,module_access,module_view_only) VALUES($1,$2,$3,$4,'!SSO','', 'lenog','Operation','approved',$5,ARRAY['hse'],$6)", [id, first, last, `synthetic-${id}@example.invalid`, role, viewOnly]);
      await pool.query("INSERT INTO sso_identities(user_id,issuer,subject) VALUES($1,'https://synthetic.example.invalid',$2)", [id, `stable-portal-${id}`]);
    }
    for (const name of ["001_release_letters", "002_release_letter_details", "003_release_letter_approvers", "004_release_letter_soft_delete", "007_release_letter_signed_revisions", "008_release_letter_account_linking"]) {
      await pool.query(await fs.readFile(new URL(`../../../../lib/db/migrations/${name}.sql`, import.meta.url), "utf8"));
    }
    assert.deepEqual((await pool.query("SELECT user_id FROM hse_release_letter_approvers ORDER BY id")).rows, [{ user_id: null }, { user_id: null }], "matching names must not grant identity");
    const { attachUser, requireAuth, enforceViewOnly } = await import("../middlewares/auth");
    const { releaseLetterRouter } = await import("../routes/hseReleaseLetters");
    const app = express(); app.use(express.json(), cookieParser(), attachUser);
    app.get("/api/auth/me", requireAuth, (req, res) => res.json({ user: req.user }));
    app.get("/api/auth/sso/config", (_req, res) => res.json({ enabled: false }));
    app.use("/api", requireAuth, enforceViewOnly, releaseLetterRouter(new ReleaseLetterService(pool, fixtures)));
    app.use(async (req, res) => {
      const response = await fetch(`http://127.0.0.1:24452${req.originalUrl}`);
      res.status(response.status).type(response.headers.get("content-type") ?? "text/plain").send(Buffer.from(await response.arrayBuffer()));
    });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium", args: ["--no-sandbox"], headless: true });
    const contexts = new Map<number, BrowserContext>();
    for (const [id] of accounts) {
      const context: BrowserContext = await browser.newContext();
      const session = await db.createSession(id as number);
      await context.addCookies([{ name: "session", value: session.token, url: origin }]);
      contexts.set(id as number, context);
      assert.equal((await (await context.request.get(`${origin}/api/auth/me`)).json()).user.id, id);
    }
    const author = contexts.get(1001)!;
    const administrator = contexts.get(1004)!;
    // Exercise self-linking, duplicate rejection, and unlink through the real UI.
    const adminPage=await administrator.newPage();
    await adminPage.goto(`${origin}/hse/release-letters`);
    await adminPage.getByRole("button",{ name: "Approver Settings",exact: true }).click();
    assert.equal(await adminPage.locator('input[type="number"]').count(),0,"no numeric account entry");
    await adminPage.getByRole("button",{ name: "Link Account",exact: true }).first().click();
    await adminPage.getByRole("button",{ name: "Link My Current Account",exact: true }).click();
    await adminPage.getByRole("dialog",{ name: "Confirm Account Link",exact: true }).getByRole("button",{ name: "Confirm",exact: true }).click();
    await adminPage.getByRole("button",{ name: "Unlink Account",exact: true }).waitFor();
    let currentSettings=await (await administrator.request.get(`${origin}/api/hse/release-letters/approvers`)).json();
    assert.equal(currentSettings[0].userId,1004);
    const duplicate=await administrator.request.post(`${origin}/api/hse/release-letters/approvers/2/account`,{ data: { action: "self",version: currentSettings[1].version,expectedUserId: 1004 } });
    assert.equal(duplicate.status(),409);
    await adminPage.getByRole("button",{ name: "Unlink Account",exact: true }).click();
    await adminPage.getByRole("dialog",{ name: "Unlink Account",exact: true }).getByRole("button",{ name: "Confirm",exact: true }).click();
    await adminPage.getByRole("dialog",{ name: "Unlink Account",exact: true }).waitFor({ state: "hidden" });
    await adminPage.close();
    const settings = await (await administrator.request.get(`${origin}/api/hse/release-letters/approvers`)).json();
    // Link through admin invitations claimed by the actual authenticated accounts.
    for (const [index, userId] of [[0, 1002], [1, 1003]]) {
      const a=settings[index];
      const invitation=await administrator.request.post(`${origin}/api/hse/release-letters/approvers/${a.id}/invitations`,{ data: { version: a.version } });
      assert.equal(invitation.status(),200);
      const { token }=await invitation.json();
      const selected=contexts.get(userId)!;
      const page=await selected.newPage();
      await page.goto(`${origin}/hse/release-letters?accountLink=${token}`);
      await page.getByRole("button",{ name: "Confirm My Account",exact: true }).click();
      await page.getByRole("dialog",{ name: "Confirm Portal Account",exact: true }).waitFor({ state: "hidden" });
      await page.close();
      const options=await (await administrator.request.get(`${origin}/api/hse/release-letters/approvers`)).json();
      const claim=options[index].pendingClaims[0];
      assert.equal(claim.userId,userId);
      const review=await administrator.newPage();
      await review.goto(`${origin}/hse/release-letters`);
      await review.getByRole("button",{ name: "Approver Settings",exact: true }).click();
      await review.getByRole("button",{ name: `Review ${claim.name} (ID ${userId})`,exact: true }).click();
      await review.getByRole("dialog",{ name: "Confirm Account Link",exact: true }).getByRole("button",{ name: "Confirm",exact: true }).click();
      await review.getByRole("dialog",{ name: "Confirm Account Link",exact: true }).waitFor({ state: "hidden" });
      const linked=await (await administrator.request.get(`${origin}/api/hse/release-letters/approvers`)).json();
      assert.equal(linked[index].userId,userId);
      await review.close();
    }
    const invalid = await administrator.request.patch(`${origin}/api/hse/release-letters/approvers/1`, { data: { name: settings[0].name,position: settings[0].position,active: true,userId: 999999,version: 2 } });
    assert.equal(invalid.status(),400,"manual account IDs are forbidden");
    const usersBefore = (await pool.query("SELECT * FROM users ORDER BY id")).rows;
    for (const [recordId, userId] of [[1, 1002], [2, 1003]]) {
      const create = await author.request.post(`${origin}/api/hse/release-letters`, { data: { runningNumber: `TEST/IDENTITY/${recordId}`, approverRecordId: recordId, approverId: 1004, approverName: "Forged client name", letterDate: "2026-11-05", effectiveDate: "2026-11-06", effectivePeriodDays: 1, manpower: [{ fullName: "SYNTHETIC WORKER", icNumber: "TEST-ONLY", position: "Test" }] } });
      assert.equal(create.status(), 201);
      let letter = await create.json();
      letter = await (await author.request.post(`${origin}/api/hse/release-letters/${letter.id}/transition`, { data: { action: "submit", version: letter.version } })).json();
      const path = `${origin}/api/hse/release-letters/${letter.id}`;
      if (recordId === 1) {
        await pool.query("UPDATE users SET module_view_only=ARRAY['hse'] WHERE id=1002");
        const revoked = await (await contexts.get(1002)!.request.get(path)).json();
        assert.equal(revoked.approval.allowed, false);
        assert.match(revoked.approval.reason, /write.edit permission/);
        const revokedAction = await contexts.get(1002)!.request.post(`${path}/transition`, { data: { action: "approve", version: letter.version } });
        assert.equal(revokedAction.status(), 403, "existing session must use current database permissions");
        await pool.query("UPDATE users SET module_view_only=ARRAY[]::text[] WHERE id=1002");
        // A missing/inactive mapping gives the same specific UI/API reason.
        for (const configuration of ["user_id=NULL", "active=false"]) {
          await pool.query(`UPDATE hse_release_letter_approvers SET ${configuration} WHERE id=1`);
          const selected = contexts.get(userId)!;
          const detail = await (await selected.request.get(path)).json();
          assert.equal(detail.approval.allowed, false);
          assert.match(detail.approval.reason, configuration.includes("NULL") ? /no linked/ : /inactive/);
          const denied = await selected.request.post(`${path}/transition`, { data: { action: "approve", version: letter.version } });
          assert.equal(denied.status(), 403);
          assert.equal((await denied.json()).error, detail.approval.reason);
          await pool.query("UPDATE hse_release_letter_approvers SET user_id=1002,active=true WHERE id=1");
        }
      }
      const historyBefore: pg.QueryResultRow[] = (await pool.query("SELECT * FROM hse_release_letter_audit WHERE letter_id=$1 ORDER BY id", [letter.id])).rows;
      for (const deniedId of [1001, 1004, 1005]) {
        const context = contexts.get(deniedId)!;
        const detail = await (await context.request.get(path)).json();
        assert.equal(detail.approval.allowed, false);
        const denied = await context.request.post(`${path}/transition`, { data: { action: "approve", version: letter.version } });
        assert.equal(denied.status(), 403);
        // Read-only middleware can reject before service authorization.
        if (deniedId !== 1005) assert.equal((await denied.json()).error, detail.approval.reason);
      }
      assert.deepEqual((await pool.query("SELECT * FROM hse_release_letter_audit WHERE letter_id=$1 ORDER BY id", [letter.id])).rows, historyBefore);
      const selected = contexts.get(userId)!;
      if (recordId === 1) await pool.query("UPDATE users SET first_name='Renamed' WHERE id=1002");
      const page = await selected.newPage();
      await page.goto(`${origin}/hse/release-letters`);
      await page.getByRole("row").filter({ hasText: `TEST/IDENTITY/${recordId}` }).getByRole("button", { name: "View", exact: true }).click();
      assert.equal(await page.getByRole("button", { name: "Approve", exact: true }).isEnabled(), true);
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      await page.getByRole("button", { name: "Confirm", exact: true }).click();
      await page.getByText("Approved · Template 1 · Single manpower", { exact: true }).waitFor();
      const stored: pg.QueryResultRow = (await pool.query("SELECT * FROM hse_release_letters WHERE id=$1", [letter.id])).rows[0];
      assert.equal(stored.status, "Approved"); assert.equal(stored.approved_by, userId);
      assert.ok(stored.approved_at instanceof Date);
      assert.equal(stored.document.approverId, userId);
      const history: pg.QueryResultRow[] = (await pool.query("SELECT * FROM hse_release_letter_audit WHERE letter_id=$1 ORDER BY id", [letter.id])).rows;
      assert.deepEqual(history.slice(0, historyBefore.length), historyBefore);
      assert.equal(history.at(-1)!.event, "Approved"); assert.equal(history.at(-1)!.actor_id, userId);
      assert.equal(history.at(-1)!.details.authenticatedPortalUserId,userId);
      assert.equal(history.at(-1)!.details.approverRecordId,recordId);
      assert.equal(history.at(-1)!.details.approverPosition, stored.document.approverPosition);
      const repeated = await selected.request.post(`${path}/transition`, { data: { action: "approve", version: stored.version } });
      assert.equal(repeated.status(), 409);
      await page.close();
    }
    // A separate system Super Admin sees and explicitly confirms the override.
    const superAdmin=contexts.get(1006)!;
    for (const linkedId of [null,1002]) {
      await pool.query("UPDATE hse_release_letter_approvers SET user_id=$1 WHERE id=1",[linkedId]);
      const create=await author.request.post(`${origin}/api/hse/release-letters`,{ data: { runningNumber: `TEST/OVERRIDE/${linkedId ?? "MISSING"}`,approverRecordId: 1,letterDate: "2026-11-05",effectiveDate: "2026-11-06",effectivePeriodDays: 1,manpower: [{ fullName: "SYNTHETIC OVERRIDE",icNumber: "TEST-ONLY",position: "Test" }] } });
      assert.equal(create.status(),201);
      let letter=await create.json();
      const signatory={ ...letter.document };
      letter=await (await author.request.post(`${origin}/api/hse/release-letters/${letter.id}/transition`,{ data: { action: "submit",version: letter.version } })).json();
      const path=`${origin}/api/hse/release-letters/${letter.id}`;
      const detail=await (await superAdmin.request.get(path)).json();
      assert.equal(detail.approval.allowed,true);
      assert.equal(detail.approval.superAdminOverride,true);
      const noConfirmation=await superAdmin.request.post(`${path}/transition`,{ data: { action: "approve",version: letter.version } });
      assert.equal(noConfirmation.status(),400);
      const page=await superAdmin.newPage();
      await page.goto(`${origin}/hse/release-letters`);
      await page.getByRole("row").filter({ hasText: letter.reference }).getByRole("button",{ name: "View",exact: true }).click();
      await page.getByRole("button",{ name: "Approve",exact: true }).click();
      const confirmation=page.getByRole("dialog",{ name: "Approve Letter",exact: true });
      await confirmation.getByText(/You are approving this Release Letter using Super Admin authority/).waitFor();
      await confirmation.getByLabel("Document Signatory").selectOption("2");
      await confirmation.getByText("Actual System Admin · Super Admin",{ exact: false }).waitFor();
      await confirmation.getByLabel("Reason / remarks (optional)").fill("Reviewed as system administrator");
      await confirmation.getByRole("button",{ name: "Confirm",exact: true }).click();
      await page.getByText("Approved · Template 1 · Single manpower",{ exact: true }).waitFor();
      const saved: pg.QueryResultRow=(await pool.query("SELECT * FROM hse_release_letters WHERE id=$1",[letter.id])).rows[0];
      assert.equal(saved.approved_by,1006);
      assert.deepEqual(saved.document,{ ...signatory,approverRecordId: 2,approverId: 1003,approverName: "Muhammad Fa'iq Aim Bin Jusnih",approverPosition: "Assistant Operation Manager" });
      const audit: pg.QueryResultRow=(await pool.query("SELECT * FROM hse_release_letter_audit WHERE letter_id=$1 ORDER BY id DESC LIMIT 1",[letter.id])).rows[0];
      assert.equal(audit.event,"Super Admin Approval on Behalf of Selected Signatory");
      assert.equal(audit.actor_name,"Actual System Admin");
      assert.equal(audit.details.reason,"Reviewed as system administrator");
      assert.equal(audit.details.authenticatedPortalUserId,1006);
      assert.equal(audit.details.approverName,"Muhammad Fa'iq Aim Bin Jusnih");
      assert.equal(audit.details.approverRecordId,2);
      await page.close();
    }
    await pool.query("UPDATE hse_release_letter_approvers SET user_id=1002 WHERE id=1");
    // The existing Approve button permits both creators and later submitters.
    for (const createdBySelected of [true, false]) {
      const selected = contexts.get(1002)!;
      const creator = createdBySelected ? selected : author;
      const created = await creator.request.post(`${origin}/api/hse/release-letters`, { data: { runningNumber: `TEST/SELF/${createdBySelected ? "CREATOR" : "SUBMITTER"}`, approverRecordId: 1, letterDate: "2026-11-05", effectiveDate: "2026-11-06", effectivePeriodDays: 1, manpower: [{ fullName: "SYNTHETIC SELF CHECK", icNumber: "TEST-SELF", position: "Test" }] } });
      assert.equal(created.status(), 201);
      let letter = await created.json();
      const submitter = createdBySelected ? author : selected;
      letter = await (await submitter.request.post(`${origin}/api/hse/release-letters/${letter.id}/transition`, { data: { action: "submit", version: letter.version } })).json();
      const path = `${origin}/api/hse/release-letters/${letter.id}`;
      const detail = await (await selected.request.get(path)).json();
      assert.equal(detail.approval.allowed, true); assert.equal(detail.approval.reason, null);
      const before: pg.QueryResultRow[] = (await pool.query("SELECT * FROM hse_release_letter_audit WHERE letter_id=$1 ORDER BY id", [letter.id])).rows;
      const page = await selected.newPage();
      await page.goto(`${origin}/hse/release-letters`);
      await page.getByRole("row").filter({ hasText: letter.reference }).getByRole("button", { name: "View", exact: true }).click();
      assert.equal(await page.getByRole("button", { name: "Approve", exact: true }).isEnabled(), true);
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      await page.getByRole("button", { name: "Confirm", exact: true }).click();
      await page.getByText("Approved · Template 1 · Single manpower", { exact: true }).waitFor();
      const approved = await (await selected.request.get(path)).json();
      assert.equal(approved.status, "Approved");
      assert.equal(approved.approved_by, 1002);
      assert.equal(approved.reference, letter.reference);
      assert.deepEqual(approved.document, detail.document);
      const history: pg.QueryResultRow[] = (await pool.query("SELECT * FROM hse_release_letter_audit WHERE letter_id=$1 ORDER BY id", [letter.id])).rows;
      assert.deepEqual(history.slice(0, before.length), before);
      assert.equal(history.at(-1)!.event, "Approved");
      assert.equal(history.at(-1)!.actor_id, 1002);
      assert.ok(history.at(-1)!.created_at instanceof Date);
      const pdf = await selected.request.get(`${path}/pdf?purpose=preview`);
      assert.equal(pdf.status(), 200);
      assert.equal((await PDFDocument.load(await pdf.body())).getPageCount(), 1);
      await page.reload();
      await page.getByRole("row").filter({ hasText: letter.reference }).getByRole("button", { name: "View", exact: true }).click();
      await page.getByText("Approved · Template 1 · Single manpower", { exact: true }).waitFor();
      await page.close();
    }
    // The settings action did not grant any account role or module access.
    const usersAfter = (await pool.query("SELECT * FROM users ORDER BY id")).rows;
    usersBefore.find(u => u.id === 1002).first_name = "Renamed";
    assert.deepEqual(usersAfter, usersBefore);
    assert.equal((await pool.query("SELECT count(*)::int n FROM hse_release_letter_counters")).rows[0].n, 0);
  } finally {
    await browser?.close();
    await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve());
    await pool?.end(); await authPool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await admin.end();
    if (originalUrl === undefined) delete process.env.APP_DATABASE_URL; else process.env.APP_DATABASE_URL = originalUrl;
  }
});
