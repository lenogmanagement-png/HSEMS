import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import express from "express";
import pg from "pg";
import { chromium } from "playwright-core";
import { requireAuth } from "../middlewares/auth";
import { releaseLetterRouter } from "../routes/hseReleaseLetters";
import { ReleaseLetterService, type ReleaseActor } from "./release-letter-service";
import { fixtures } from "./release-letter.fixtures";
import { releaseDocument } from "./release-letter-document";
import { signatureIdentities } from "./release-letter-signatures";
import { OfficialTemplateProvider, renderReleaseLetter } from "./release-letter-pdf";

test("browser: navigation, personnel selection, template switching, draft persistence, submission, read-only permissions", async () => {
  const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
  assert.ok(connectionString);
  const schema = `release_ui_test_${randomBytes(8).toString("hex")}`;
  const admin = new pg.Pool({ connectionString });
  let pool: pg.Pool | undefined;
  let server: ReturnType<express.Express["listen"]> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  const actor: ReleaseActor = { id: 201, firstName: "Synthetic", lastName: "Editor", role: "hse_super_admin", status: "approved", companyType: "lenog", department: "Operation", moduleAccess: ["hse"], moduleViewOnly: [] };
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    pool = new pg.Pool({ connectionString, options: `-c search_path=${schema},pg_catalog` });
    await pool.query(await fs.readFile(new URL("../../../../lib/db/migrations/001_release_letters.sql", import.meta.url), "utf8"));
    await pool.query(await fs.readFile(new URL("../../../../lib/db/migrations/002_release_letter_details.sql", import.meta.url), "utf8"));
    await pool.query("CREATE TABLE hse_manpower_database(id integer PRIMARY KEY,name text,nric text,position text,archived_at timestamptz)");
    await pool.query("INSERT INTO hse_manpower_database VALUES(1,'SYNTHETIC DATABASE WORKER','TEST-UI-IC','Test Operator',NULL)");
    await pool.query("CREATE TABLE users(id integer PRIMARY KEY,first_name text,last_name text,company_type text,status text,position text)");
    await pool.query("INSERT INTO users VALUES(301,'Dwayne','SYNTHETIC UI APPROVER','lenog','approved','UI HSE Manager')");
    await pool.query(await fs.readFile(new URL("../../../../lib/db/migrations/003_release_letter_approvers.sql", import.meta.url), "utf8"));
    await pool.query(await fs.readFile(new URL("../../../../lib/db/migrations/007_release_letter_signed_revisions.sql", import.meta.url), "utf8"));
    await pool.query("CREATE TABLE sso_identities(user_id integer REFERENCES users(id))");
    await pool.query(await fs.readFile(new URL("../../../../lib/db/migrations/008_release_letter_account_linking.sql", import.meta.url), "utf8"));
    await pool.query("UPDATE hse_release_letter_approvers SET user_id=203 WHERE id=2");
    const app = express(); app.use(express.json());
    app.get("/api/auth/me", (_req, res) => res.json({ user: { ...actor, email: "test@example.invalid" } }));
    app.get("/api/auth/sso/config", (_req, res) => res.json({ enabled: false, portalUrl: null }));
    let authenticated = true;
    app.use((req, _res, next) => { if (authenticated) req.user = actor as typeof req.user; next(); });
    app.use("/api", requireAuth);
    const templates = process.env.RELEASE_BROWSER_OFFICIAL_TEMPLATES === "true" ? new OfficialTemplateProvider() : fixtures;
    app.use("/api", releaseLetterRouter(new ReleaseLetterService(pool, templates)));
    // Reuse the existing Vite frontend. Only /api is supplied by this isolated
    // test server; no public HSE records or authentication sessions are changed.
    app.use(async (req, res) => {
      const response = await fetch(`http://127.0.0.1:24452${req.originalUrl}`);
      res.status(response.status); res.set("Content-Type", response.headers.get("content-type") ?? "text/plain");
      res.send(Buffer.from(await response.arrayBuffer()));
    });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const port = (server.address() as { port: number }).port;
    browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox"] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const verifyPdf = async (name = "Dwayne Marshall Labangka", position = "Chief Project Officer") => {
      const response = await page.request.get(`http://127.0.0.1:${port}/api/hse/release-letters/1/pdf`);
      assert.equal(response.status(), 200);
      const extracted = spawnSync("pdftotext", ["-", "-"], { input: await response.body(), encoding: "utf8" });
      assert.equal(extracted.status, 0);
      for (const text of ["2026/LSB/HSE/216", name, position]) assert.ok(extracted.stdout.includes(text), text);
    };
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${port}/hse/release-letters`);
    await page.getByRole("button", { name: "New Release Letter", exact: true }).waitFor();
    // The same legacy schema that previously caused 42703 must now list normally.
    const legacyConfig = await page.request.get(`http://127.0.0.1:${port}/api/hse/release-letters/config`);
    assert.equal((await legacyConfig.json()).deletionReady, false);
    const legacyListing = await page.request.get(`http://127.0.0.1:${port}/api/hse/release-letters`);
    assert.equal(legacyListing.status(), 200);
    assert.equal(await page.getByRole("button", { name: "Delete", exact: true }).count(), 0);
    await pool.query(await fs.readFile(new URL("../../../../lib/db/migrations/004_release_letter_soft_delete.sql", import.meta.url), "utf8"));
    await page.getByRole("button", { name: "Check availability", exact: true }).click();
    await page.getByRole("button", { name: "Check availability", exact: true }).waitFor({ state: "detached" });
    await page.getByRole("button", { name: "New Release Letter", exact: true }).waitFor();
    await page.getByRole("button", { name: "HSE Admin", exact: true }).click();
    const links = await page.locator('a[href^="/hse/"]').allTextContents();
    assert.ok(links.findIndex(s => s.includes("Release Letters")) === links.findIndex(s => s.includes("Manpower Database")) + 1);
    await page.getByRole("button", { name: "Approver Settings", exact: true }).click();
    await page.locator('#approver-settings-position-1').fill("Updated Chief Project Officer");
    await Promise.all([
      page.waitForResponse(r => r.url().includes("/api/hse/release-letters/config") && r.status() === 200),
      page.getByRole("button", { name: "Save approver", exact: true }).first().click(),
    ]);
    await page.locator('#approver-settings-position-1').fill("Chief Project Officer");
    await Promise.all([
      page.waitForResponse(r => r.url().includes("/api/hse/release-letters/config") && r.status() === 200),
      page.getByRole("button", { name: "Save approver", exact: true }).first().click(),
    ]);
    await page.getByRole("dialog", { name: "Release Letter Approver Settings", exact: true }).getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "New Release Letter", exact: true }).click();
    assert.equal(await page.locator('form input').first().getAttribute("id"), "release-running-number");
    await page.getByLabel("Running Number (Reference)", { exact: true }).fill("2026/LSB/HSE/216");
    assert.equal(await page.getByText("No configured approvers are available.", { exact: false }).count(), 0);
    const approverNames = await page.locator('#release-approver-name option').allTextContents();
    assert.ok(approverNames.includes("Dwayne Marshall Labangka"));
    assert.ok(approverNames.includes("Muhammad Fa'iq Aim Bin Jusnih"));
    await page.getByLabel("Document Signatory Name", { exact: true }).selectOption("2");
    assert.equal(await page.getByLabel("Document Signatory Position/Designation", { exact: true }).inputValue(), "Assistant Operation Manager");
    await page.getByLabel("Document Signatory Name", { exact: true }).selectOption("1");
    await page.getByLabel("Letter Date", { exact: true }).fill("2026-10-15");
    await page.getByLabel("Effective Date", { exact: true }).fill("2026-12-31");
    await page.getByLabel("Effective Period (calendar days)", { exact: true }).fill("2");
    assert.equal(await page.getByLabel("Calculated Validity Expiry").inputValue(), "2027-01-01");
    await page.getByRole("button", { name: "Select manpower", exact: true }).click();
    await page.getByRole("button", { name: "SYNTHETIC DATABASE WORKER · Test Operator", exact: true }).click();
    assert.equal(await page.getByLabel("Full Name 1", { exact: true }).inputValue(), "SYNTHETIC DATABASE WORKER");
    assert.equal(await page.getByLabel("IC Number 1", { exact: true }).inputValue(), "TEST-UI-IC");
    await page.getByRole("button", { name: "Add Manpower", exact: true }).click();
    assert.ok(await page.getByText("Draft · Template 2 · Numbered personnel table", { exact: true }).isVisible());
    await page.getByLabel("Full Name 2", { exact: true }).fill("SYNTHETIC MANUAL WORKER");
    await page.getByLabel("IC Number 2", { exact: true }).fill("TEST-UI-IC-2");
    await page.getByLabel("Position 2", { exact: true }).fill("Test Technician");
    await page.getByRole("button", { name: "Save Draft", exact: true }).click();
    await page.getByRole("button", { name: "Submit saved draft", exact: true }).waitFor();
    assert.equal((await pool.query("SELECT count(*)::int n FROM hse_release_letter_counters")).rows[0].n, 0);
    assert.equal((await pool.query("SELECT document->>'template' t FROM hse_release_letters")).rows[0].t, "2");
    assert.equal(await page.getByRole("button", { name: "Preview PDF", exact: true }).isEnabled(), true);
    await page.getByRole("button", { name: "Preview PDF", exact: true }).click();
    await page.getByTitle("Release Letter PDF", { exact: true }).waitFor();
    await page.getByRole("dialog", { name: "Release Letter PDF Preview", exact: true }).getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Submit saved draft", exact: true }).waitFor();
    await verifyPdf();
    await page.reload();
    await page.getByRole("cell", { name: "2026/LSB/HSE/216", exact: true }).waitFor();
    await page.getByRole("button", { name: "View / Edit", exact: true }).click();
    assert.equal(await page.getByLabel("Running Number (Reference)", { exact: true }).inputValue(), "2026/LSB/HSE/216");
    assert.equal(await page.getByLabel("Document Signatory Name", { exact: true }).inputValue(), "1");
    assert.equal(await page.getByLabel("Document Signatory Position/Designation", { exact: true }).inputValue(), "Chief Project Officer");
    await page.getByRole("button", { name: "Remove personnel 2", exact: true }).click();
    assert.ok(await page.getByText("Draft · Template 1 · Single manpower", { exact: true }).isVisible());
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/api/hse/release-letters/1") && r.request().method() === "GET"),
      page.getByRole("button", { name: "Save Draft", exact: true }).click(),
    ]);
    await page.reload();
    await page.getByRole("button", { name: "View / Edit", exact: true }).click();
    assert.equal(await page.getByLabel("IC Number 1", { exact: true }).inputValue(), "TEST-UI-IC");
    assert.equal(await page.getByLabel("Running Number (Reference)", { exact: true }).inputValue(), "2026/LSB/HSE/216");
    assert.equal(await page.getByLabel("Document Signatory Name", { exact: true }).inputValue(), "1");
    assert.equal(await page.getByLabel("Document Signatory Position/Designation", { exact: true }).inputValue(), "Chief Project Officer");
    await verifyPdf();
    await page.screenshot({ path: "/home/runner/workspace/.cache/release-letter-form.png" });
    await page.getByRole("button", { name: "Preview PDF", exact: true }).click();
    await page.getByTitle("Release Letter PDF", { exact: true }).waitFor();
    await page.getByRole("dialog", { name: "Release Letter PDF Preview", exact: true }).getByRole("button", { name: "Close", exact: true }).click();
    // Wait for the preview's closing animation to restore editor accessibility.
    await page.getByRole("button", { name: "Submit saved draft", exact: true }).waitFor();
    await page.getByLabel("Document Signatory Name", { exact: true }).selectOption("2");
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/api/hse/release-letters/1") && r.request().method() === "GET"),
      page.getByRole("button", { name: "Save Draft", exact: true }).click(),
    ]);
    await page.reload();
    await page.getByRole("button", { name: "View / Edit", exact: true }).click();
    assert.equal(await page.getByLabel("Document Signatory Name", { exact: true }).inputValue(), "2");
    assert.equal(await page.getByLabel("Document Signatory Position/Designation", { exact: true }).inputValue(), "Assistant Operation Manager");
    await verifyPdf("Muhammad Fa'iq Aim Bin Jusnih", "Assistant Operation Manager");
    const selected = (await pool.query("SELECT status,approved_at,document FROM hse_release_letters WHERE id=1")).rows[0];
    assert.equal(selected.status, "Draft"); assert.equal(selected.approved_at, null);
    assert.equal(selected.document.approverRecordId, 2);
    // Exercise the same API error used by the form's save handler.
    const saved = (await pool.query("SELECT document FROM hse_release_letters WHERE id=1")).rows[0].document;
    const { template, validityExpiry, ...duplicateDocument } = saved;
    const duplicate = await page.request.post(`http://127.0.0.1:${port}/api/hse/release-letters`, { data: duplicateDocument });
    assert.equal(duplicate.status(), 409);
    assert.match((await duplicate.json()).error, /already in use/);
    await page.getByRole("button", { name: "Submit saved draft", exact: true }).click();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await page.getByText("Pending Approval · Template 1 · Single manpower", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Approve", exact: true }).isDisabled(), true);
    const currentVersion = (await pool.query("SELECT version FROM hse_release_letters WHERE id=1")).rows[0].version;
    const unauthorised = await page.request.post(`http://127.0.0.1:${port}/api/hse/release-letters/1/transition`, { data: { action: "approve", version: currentVersion } });
    assert.equal(unauthorised.status(), 403);
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: "Delete", exact: true }).count(), 0);
    const protectedDelete = await page.request.delete(`http://127.0.0.1:${port}/api/hse/release-letters/1`, { data: { version: currentVersion } });
    assert.equal(protectedDelete.status(), 409);
    // Exercise API enforcement independently of button visibility.
    const originalActor = { ...actor };
    const auditBefore = (await pool.query("SELECT * FROM hse_release_letter_audit WHERE letter_id=1 ORDER BY id")).rows;
    for (const denied of [
      { ...originalActor, id: 204, role: "user", moduleViewOnly: ["hse"] },
      { ...originalActor, id: 204, role: "user", department: "Finance", moduleAccess: [] },
      { ...originalActor, id: 204, role: "user", status: "pending" },
      { ...originalActor, id: 204, role: "user", status: "rejected" },
    ]) {
      Object.assign(actor, denied);
      const response = await page.request.post(`http://127.0.0.1:${port}/api/hse/release-letters/1/transition`, { data: { action: "approve", version: currentVersion } });
      assert.equal(response.status(), 403);
    }
    authenticated = false;
    const anonymous = await page.request.post(`http://127.0.0.1:${port}/api/hse/release-letters/1/transition`, { data: { action: "approve", version: currentVersion } });
    assert.equal(anonymous.status(), 401);
    authenticated = true;
    Object.assign(actor, originalActor);
    assert.deepEqual((await pool.query("SELECT * FROM hse_release_letter_audit WHERE letter_id=1 ORDER BY id")).rows, auditBefore);
    // An ordinary editor opens the submitted letter and approves through the UI.
    actor.id = 203; actor.role = "user"; actor.firstName = "Ordinary"; actor.lastName = "Approver";
    await page.reload();
    await page.getByRole("button", { name: "View", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: "Approve", exact: true }).isEnabled(), true);
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await page.getByText("Approved · Template 1 · Single manpower", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Issue Letter", exact: true }).count(), 0);
    const approved = (await pool.query("SELECT approved_by,approved_at,document FROM hse_release_letters WHERE id=1")).rows[0];
    assert.equal(approved.approved_by, 203);
    assert.ok(approved.approved_at instanceof Date);
    assert.equal(approved.document.approverName, "Muhammad Fa'iq Aim Bin Jusnih");
    const approvalAudit = page.locator("summary").filter({ hasText: "Approved · Ordinary Approver (User ID: 203)" });
    await approvalAudit.waitFor();
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    // Existing issuance still requires an administrator.
    actor.role = "hse_super_admin";
    let protectedVersion = (await pool.query("SELECT version FROM hse_release_letters WHERE id=1")).rows[0].version;
    for (const action of ["issue"] as const) {
      const response = await page.request.post(`http://127.0.0.1:${port}/api/hse/release-letters/1/transition`, { data: { action, version: protectedVersion, signatureAuthorization: { reference: "SYNTHETIC-UI-CONSENT-NOT-REAL-AUTHORIZATION", confirmed: true } } });
      assert.equal(response.status(), 200);
      const protectedLetter = await response.json();
      protectedVersion = protectedLetter.version;
      await page.reload();
      const protectedRow = page.getByRole("row").filter({ hasText: "2026/LSB/HSE/216" });
      await protectedRow.getByText("Issued", { exact: true }).waitFor();
      assert.equal(await protectedRow.getByRole("button", { name: "Delete", exact: true }).count(), 0);
      const denied = await page.request.delete(`http://127.0.0.1:${port}/api/hse/release-letters/1`, { data: { version: protectedVersion } });
      assert.equal(denied.status(), 409);
    }
    actor.id = 201;
    const createDummy = async (reference: string) => {
      const response = await page.request.post(`http://127.0.0.1:${port}/api/hse/release-letters`, { data: { ...duplicateDocument, runningNumber: reference } });
      assert.equal(response.status(), 201); return response.json();
    };
    const dummy = await createDummy("TEST-UI-DELETE-001");
    const voidDummy = await createDummy("TEST-UI-DELETE-002");
    const voidResponse = await page.request.post(`http://127.0.0.1:${port}/api/hse/release-letters/${voidDummy.id}/transition`, { data: { action: "void", version: voidDummy.version, reason: "Synthetic dummy" } });
    assert.equal(voidResponse.status(), 200);
    // Exercise the main register as an ordinary HSE editor, without an admin role.
    actor.id = 202; actor.lastName = "Editor"; actor.role = "user";
    await page.reload();
    const editorConfig = await page.request.get(`http://127.0.0.1:${port}/api/hse/release-letters/config`);
    const editorPermissions = (await editorConfig.json()).permissions;
    assert.equal(editorPermissions.write, true);
    assert.equal(editorPermissions.delete, true);
    assert.equal(editorPermissions.approve, true);
    assert.equal(editorPermissions.administer, false);
    const dummyRow = page.getByRole("row").filter({ hasText: "TEST-UI-DELETE-001" });
    const voidRow = page.getByRole("row").filter({ hasText: "TEST-UI-DELETE-002" });
    for (const row of [dummyRow, voidRow]) {
      const trash = row.getByRole("button", { name: "Delete", exact: true });
      await trash.waitFor({ state: "visible" });
      assert.ok(await trash.locator("svg.lucide-trash2").isVisible());
      const color = await trash.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).color);
      const channels = color.match(/\d+(?:\.\d+)?/g)!.map(Number);
      assert.ok(channels[0] > channels[1] * 1.5 && channels[0] > channels[2] * 1.5, `Trash icon must be red: ${color}`);
    }
    await page.screenshot({ path: "/home/runner/workspace/.cache/release-letter-delete-listing.png", fullPage: true });
    actor.role = "super_admin";
    await page.reload();
    await dummyRow.getByRole("button", { name: "Delete", exact: true }).waitFor({ state: "visible" });
    assert.ok(await voidRow.getByRole("button", { name: "Delete", exact: true }).isVisible());
    actor.role = "user";
    await page.reload();
    await dummyRow.getByRole("button", { name: "Delete", exact: true }).waitFor({ state: "visible" });
    await dummyRow.getByRole("button", { name: "Delete", exact: true }).click();
    const deletion = page.getByRole("dialog", { name: "Delete Release Letter", exact: true });
    assert.ok(await deletion.getByText("TEST-UI-DELETE-001", { exact: true }).isVisible());
    await page.screenshot({ path: "/home/runner/workspace/.cache/release-letter-delete-confirmation.png" });
    assert.ok(await deletion.getByText("Are you sure you want to delete this Release Letter?", { exact: false }).isVisible());
    await deletion.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal((await pool.query("SELECT deleted_at FROM hse_release_letters WHERE id=$1", [dummy.id])).rows[0].deleted_at, null);
    await dummyRow.getByRole("button", { name: "Delete", exact: true }).click();
    await deletion.getByRole("button", { name: "Confirm Delete", exact: true }).click();
    await dummyRow.waitFor({ state: "detached" });
    assert.equal((await pool.query("SELECT deleted_by FROM hse_release_letters WHERE id=$1", [dummy.id])).rows[0].deleted_by, actor.id);
    await page.getByText("2 letters · Page 1", { exact: true }).waitFor();
    await voidRow.getByRole("button", { name: "Delete", exact: true }).click();
    await deletion.getByRole("button", { name: "Confirm Delete", exact: true }).click();
    await voidRow.waitFor({ state: "detached" });
    await page.getByText("1 letters · Page 1", { exact: true }).waitFor();
    await page.reload();
    assert.equal(await page.getByRole("button", { name: "Delete", exact: true }).count(), 0);
    // Keep an eligible draft to verify editor visibility and the view-only gate.
    const regularDummy = await createDummy("TEST-UI-REGULAR-001");
    actor.id = 202; actor.lastName = "Editor"; actor.role = "user";
    await page.reload();
    await page.getByRole("row").filter({ hasText: "TEST-UI-REGULAR-001" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "New Release Letter", exact: true }).isEnabled(), true);
    await page.getByRole("row").filter({ hasText: "TEST-UI-REGULAR-001" }).getByRole("button", { name: "Delete", exact: true }).waitFor({ state: "visible" });
    const editorProtectedDelete = await page.request.delete(`http://127.0.0.1:${port}/api/hse/release-letters/1`, { data: { version: protectedVersion } });
    assert.equal(editorProtectedDelete.status(), 409);
    actor.id = 202; actor.lastName = "Reader"; actor.role = "user"; actor.moduleViewOnly = ["hse"];
    await page.reload();
    await page.getByRole("row").filter({ hasText: "TEST-UI-REGULAR-001" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Delete", exact: true }).count(), 0);
    await page.screenshot({ path: "/home/runner/workspace/.cache/release-letter-delete-unauthorized.png", fullPage: true });
    assert.equal(await page.getByRole("button", { name: "New Release Letter", exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "View", exact: true }).first().click();
    assert.ok(!(await page.getByLabel("IC Number 1", { exact: true }).inputValue()).includes("TEST-UI-IC"));
    assert.equal(await page.getByRole("button", { name: "Preview PDF", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Approver Settings", exact: true }).count(), 0);
    const forbiddenSettings = await page.request.patch(`http://127.0.0.1:${port}/api/hse/release-letters/approvers/1`, { data: { name: "Tampered", position: "Tampered", active: true, version: 1 } });
    assert.equal(forbiddenSettings.status(), 403);
    const forbidden = await page.request.get(`http://127.0.0.1:${port}/api/hse/release-letters/1/pdf`);
    assert.equal(forbidden.status(), 403);
    assert.equal(await page.getByRole("button", { name: "Delete", exact: true }).count(), 0);
    const forbiddenDelete = await page.request.delete(`http://127.0.0.1:${port}/api/hse/release-letters/${regularDummy.id}`, { data: { version: regularDummy.version } });
    assert.equal(forbiddenDelete.status(), 403);
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    await page.route("**/api/hse/release-letters?*", route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Synthetic listing failure" }) }));
    await page.reload();
    await page.getByText("Letter count unavailable", { exact: true }).waitFor({ timeout: 30000 });
    assert.equal(await page.getByText("0 letters · Page 1", { exact: true }).count(), 0);
    assert.equal(await page.getByText("No release letters found.", { exact: true }).count(), 0);
    await page.unroute("**/api/hse/release-letters?*");
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText("2 letters · Page 1", { exact: true }).waitFor();
    Object.assign(actor, originalActor); actor.role = "hse_super_admin"; actor.moduleViewOnly = [];
    if (process.env.RELEASE_BROWSER_OFFICIAL_TEMPLATES === "true") {
      for (const signatory of [1, 2]) for (const count of [1, 2]) {
        actor.id = 201;
        const reference = `SYNTHETIC/UI/${signatory}/${count}`;
        const created = await page.request.post(`http://127.0.0.1:${port}/api/hse/release-letters`, { data: { ...duplicateDocument, runningNumber: reference, approverRecordId: signatory, manpower: Array.from({ length: count }, (_, i) => ({ sourceId: null, fullName: `SYNTHETIC SIGNATURE WORKER ${i + 1}`, icNumber: `SYNTHETIC-IC-${i + 1}`, position: "TEST ONLY" })) } });
        assert.equal(created.status(), 201);
        let testLetter = await created.json();
        const transitionApi = async (action: string) => {
          const response = await page.request.post(`http://127.0.0.1:${port}/api/hse/release-letters/${testLetter.id}/transition`, { data: { action, version: testLetter.version } });
          assert.equal(response.status(), 200); testLetter = await response.json();
        };
        await transitionApi("submit"); actor.id = 203; await transitionApi("approve");
        await page.reload();
        await page.getByRole("row").filter({ hasText: reference }).getByRole("button", { name: "View", exact: true }).click();
        await page.getByRole("button", { name: "Issue Letter", exact: true }).click();
        const issuance = page.getByRole("dialog", { name: "Issue Letter", exact: true });
        assert.ok(await issuance.getByRole("button", { name: "Confirm", exact: true }).isDisabled());
        await issuance.getByLabel("Documented signatory authorization reference", { exact: true }).fill("SYNTHETIC-UI-CONSENT-NOT-REAL-AUTHORIZATION");
        assert.ok(await issuance.getByRole("button", { name: "Confirm", exact: true }).isDisabled());
        await issuance.getByRole("checkbox").check();
        await issuance.getByRole("button", { name: "Confirm", exact: true }).click();
        await page.getByText(`Issued · Template ${count} · ${count === 1 ? "Single manpower" : "Numbered personnel table"}`, { exact: true }).waitFor();
        let expected: Buffer | undefined;
        for (const purpose of ["preview", "download", "print"] as const) {
          const response = await page.request.get(`http://127.0.0.1:${port}/api/hse/release-letters/${testLetter.id}/pdf?purpose=${purpose}`);
          assert.equal(response.status(), 200);
          const bytes = await response.body();
          if (expected) assert.deepEqual(bytes, expected); else expected = bytes;
          const images = spawnSync("pdfimages", ["-list", "-"], { input: bytes, encoding: "utf8" });
          assert.equal(images.status, 0); assert.equal(images.stdout.split("\n").filter(line => /^\s+\d+\s+\d+\s+image/.test(line)).length, 2);
        }
        await page.getByRole("button", { name: "PDF Preview", exact: true }).click();
        await page.getByTitle("Release Letter PDF", { exact: true }).waitFor();
        await page.getByRole("dialog", { name: "Release Letter PDF Preview", exact: true }).getByRole("button", { name: "Close", exact: true }).click();
        const downloadEvent = page.waitForEvent("download");
        await page.getByRole("button", { name: "Download PDF", exact: true }).click();
        await downloadEvent;
        const popupEvent = page.waitForEvent("popup");
        const printResponse = page.waitForResponse(r => r.url().includes(`/${testLetter.id}/pdf?purpose=print`));
        await page.getByRole("button", { name: "Print PDF", exact: true }).click();
        const popup = await popupEvent;
        assert.equal((await printResponse).status(), 200); await popup.close();
        await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
      }
    }
    if (process.env.RELEASE_BROWSER_OFFICIAL_TEMPLATES === "true") {
      for (const [signatoryIndex, identity] of signatureIdentities.entries()) for (const count of [1, 2]) {
        const historical = releaseDocument({ ...duplicateDocument, runningNumber: `SYNTHETIC/LEGACY/${signatoryIndex}/${count}`, approverRecordId: null, approverName: identity.name, approverPosition: identity.position, manpower: Array.from({ length: count }, (_, i) => ({ sourceId: null, fullName: `SYNTHETIC LEGACY WORKER ${i + 1}`, icNumber: `TEST-LEGACY-IC-${i}`, position: "TEST ONLY" })) });
        const bundle = await templates.get(historical.template);
        const original = await renderReleaseLetter(bundle, historical, historical.runningNumber);
        const inserted: { id: number } = (await pool.query(`INSERT INTO hse_release_letters(document,reference,status,created_by,approved_by,approved_at,issued_by,issued_at,template_snapshot,template_pdf,issued_pdf)
          VALUES($1,$2,'Issued',201,203,'2026-01-01',203,'2026-01-02',$3,$4,$5) RETURNING *`, [JSON.stringify(historical),historical.runningNumber,JSON.stringify(bundle.snapshot),bundle.pdf,original])).rows[0];
        await page.reload();
        await page.getByRole("row").filter({ hasText: historical.runningNumber }).getByRole("button", { name: "View", exact: true }).click();
        await page.getByRole("button", { name: "Generate Signed Revision", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Generate Signed Revision", exact: true });
        assert.ok(await dialog.getByRole("button", { name: "Confirm", exact: true }).isDisabled());
        await dialog.getByLabel("Documented signatory authorization reference", { exact: true }).fill("SYNTHETIC-REVISION-CONSENT-NOT-REAL-AUTHORIZATION");
        await dialog.getByLabel("Reason", { exact: true }).fill("Synthetic historical signature revision test");
        assert.ok(await dialog.getByRole("button", { name: "Confirm", exact: true }).isDisabled());
        await dialog.getByRole("checkbox").check();
        await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
        const version = page.getByLabel("PDF version for preview, download and print", { exact: true });
        await version.waitFor(); assert.equal(await version.inputValue(), "1");
        for (const revision of [1, undefined]) {
          await version.selectOption(revision == null ? "original" : "1");
          const previewResponse = page.waitForResponse(r => r.url().includes(`/${inserted.id}/pdf?purpose=preview`));
          await page.getByRole("button", { name: "PDF Preview", exact: true }).click();
          const response = await previewResponse;
          assert.equal(response.status(), 200);
          assert.equal(new URL(response.url()).searchParams.get("revision"), revision == null ? null : "1");
          const text = spawnSync("pdftotext", ["-", "-"], { input: await response.body(), encoding: "utf8" }).stdout;
          if (revision) assert.match(text, /SIGNED REVISION 1/); else assert.doesNotMatch(text, /SIGNED REVISION/);
          await page.getByTitle("Release Letter PDF", { exact: true }).waitFor();
          await page.getByRole("dialog", { name: "Release Letter PDF Preview", exact: true }).getByRole("button", { name: "Close", exact: true }).click();
          const downloadEvent = page.waitForEvent("download");
          await page.getByRole("button", { name: "Download PDF", exact: true }).click();
          assert.equal((await downloadEvent).suggestedFilename().includes("SIGNED-REV-1"), revision === 1);
          const popupEvent = page.waitForEvent("popup");
          const printResponse = page.waitForResponse(r => r.url().includes(`/${inserted.id}/pdf?purpose=print`));
          await page.getByRole("button", { name: "Print PDF", exact: true }).click();
          const popup = await popupEvent; const printable = await printResponse;
          assert.equal(printable.status(), 200);
          assert.equal(new URL(printable.url()).searchParams.get("revision"), revision == null ? null : "1");
          await popup.close();
        }
        assert.deepEqual((await pool.query("SELECT * FROM hse_release_letters WHERE id=$1", [inserted.id])).rows[0], inserted);
        await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve());
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await admin.end();
  }
});
