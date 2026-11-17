import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, openSync, closeSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { chromium } from "playwright-core";
import { createServer } from "node:net";

test("real incident workflow through development startup, Vite proxy, sessions, PostgreSQL and dashboards", async t => {
  const directory = mkdtempSync(path.join(tmpdir(), "incident-e2e-"));
  const data = path.join(directory, "data");
  let started = false;
  let pool: pg.Pool | undefined;
  let applicationPool: pg.Pool | undefined;
  let api: ReturnType<typeof spawn> | undefined;
  let logFd: number | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let vite: ReturnType<typeof spawn> | undefined;
  try {
    execFileSync("initdb", ["-D", data, "-U", "incident_e2e", "--auth=trust", "--no-locale"], { stdio: "pipe" });
    execFileSync("pg_ctl", ["-D", data, "-l", path.join(directory, "server.log"), "-o", `-k ${directory} -p 55450 -c listen_addresses=''`, "-w", "start"], { stdio: "pipe" });
    started = true;
    const url = new URL("postgresql://incident_e2e@127.0.0.1:55450/postgres");
    url.searchParams.set("host", directory);
    process.env.APP_DATABASE_URL = url.toString();
    process.env.DATABASE_URL = url.toString();
    process.env.NODE_ENV = "development";
    process.env.LOG_LEVEL = "info";
    delete process.env.PREVIEW_OPEN_ACCESS;
    // Both URLs point only to the new temporary cluster, never the workspace DB.
    execFileSync("pnpm", ["--filter", "@workspace/db", "exec", "drizzle-kit", "push", "--force"], { env: process.env, stdio: "pipe" });
    pool = new pg.Pool({ connectionString: url.toString() });
    // Reproduce the missing migration safely: the actual development startup
    // must add these objects before accepting any requests.
    await pool.query("DROP TABLE incident_deletion_audit; ALTER TABLE incident_register DROP COLUMN deleted_at, DROP COLUMN deleted_by");
    const database = await import("@workspace/db");
    applicationPool = database.pool;
    const [admin, standard] = await database.db.insert(database.usersTable).values([
      { firstName: "Synthetic", lastName: "HSE Admin", companyType: "lenog", department: "Operation", email: "synthetic-hse@example.test", phone: "", passwordHash: "test-only", status: "approved", role: "hse_super_admin" },
      { firstName: "Synthetic", lastName: "Standard", companyType: "lenog", department: "Operation", email: "synthetic-standard@example.test", phone: "", passwordHash: "test-only", status: "approved", role: "user" },
    ]).returning();
    const reservation = createServer();
    await new Promise<void>(resolve => reservation.listen(0, "127.0.0.1", resolve));
    const address = reservation.address();
    assert.ok(address && typeof address !== "string");
    const apiPort = address.port;
    await new Promise<void>(resolve => reservation.close(() => resolve()));
    const apiOrigin = `http://127.0.0.1:${apiPort}`;
    const childEnv = { ...process.env, PORT: String(apiPort) };
    delete (childEnv as NodeJS.ProcessEnv).NODE_TEST_CONTEXT;
    logFd = openSync(path.join(directory, "api.log"), "w");
    api = spawn("pnpm", ["--filter", "@workspace/api-server", "run", "dev"], {
      env: childEnv, detached: true, stdio: ["ignore", logFd, logFd],
    });
    for (let attempt = 0; ; attempt++) {
      try { if ((await fetch(`${apiOrigin}/api/healthz`)).ok) break; } catch { /* Starting. */ }
      if (attempt > 100) throw new Error(`Development API failed to start: ${readFileSync(path.join(directory, "api.log"), "utf8")}`);
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.equal((await pool.query("SELECT count(*) FROM hse_application_migrations WHERE name='009_incident_soft_deletion'")).rows[0].count, "1");
    const origin = "http://127.0.0.1:24460";
    vite = spawn(process.execPath, [new URL("../../../data-app/node_modules/vite/bin/vite.js", import.meta.url).pathname, "--host", "127.0.0.1"], {
      cwd: new URL("../../../data-app/", import.meta.url),
      env: { ...process.env, PORT: "24460", BASE_PATH: "/", API_PROXY_TARGET: apiOrigin }, stdio: "ignore",
    });
    for (let attempt = 0; ; attempt++) {
      try { if ((await fetch(`${origin}/api/healthz`)).headers.get("content-type")?.includes("application/json")) break; } catch { /* Starting. */ }
      if (attempt > 100) throw new Error("Vite API proxy did not become ready");
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    browser = await chromium.launch({ executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox"] });
    const context = await browser.newContext();
    const login = await context.request.post(`${origin}/api/auth/dev/login`, { data: { userId: admin.id } });
    assert.equal(login.status(), 200);
    const input = { referenceNo: "TEST-DELETE-001", incidentDate: "2026-10-01", incidentType: "near_miss", severityScore: 4, location: "Synthetic test site", description: "Synthetic end-to-end incident", injuries: "Synthetic injury", projectName: "Synthetic project" };
    const confirmation = { referenceNo: input.referenceNo, warningConfirmed: true };
    // Test A: independent authenticated API deletion of a Closed Near Miss.
    const apiCreate = await context.request.post(`${origin}/api/hse/incidents`, { data: input });
    assert.equal(apiCreate.status(), 201);
    const apiIncident = await apiCreate.json();
    const apiClose = await context.request.patch(`${origin}/api/hse/incidents/${apiIncident.id}`, { data: { status: "closed" } });
    assert.equal(apiClose.status(), 200);
    assert.equal((await apiClose.json()).status, "closed");
    const apiDelete = await context.request.delete(`${origin}/api/hse/incidents/${apiIncident.id}`, { data: confirmation });
    assert.equal(apiDelete.status(), 200);
    const apiBody = await apiDelete.json();
    assert.deepEqual(apiBody, { id: apiIncident.id, deleted: true });
    const apiRow = (await pool.query("SELECT id,reference_no,status,deleted_at,deleted_by FROM incident_register WHERE id=$1", [apiIncident.id])).rows[0];
    assert.ok(apiRow.deleted_at);
    assert.equal(apiRow.deleted_by, admin.id);
    assert.equal(apiRow.status, "closed");
    // Test B: recreate the same synthetic reference with a new database ID;
    // the first record remains soft-deleted for its independent audit trail.
    const create = await context.request.post(`${origin}/api/hse/incidents`, { data: input });
    assert.equal(create.status(), 201);
    const incident = await create.json();
    assert.equal(typeof incident.id, "number");
    assert.notEqual(String(incident.id), input.referenceNo);
    const close = await context.request.patch(`${origin}/api/hse/incidents/${incident.id}`, { data: { status: "closed" } });
    assert.equal(close.status(), 200);
    assert.equal((await close.json()).status, "closed");
    const keepResponse = await context.request.post(`${origin}/api/hse/incidents`, { data: { ...input, referenceNo: "SYNTHETIC-E2E-KEEP", incidentType: "first_aid_case", severityScore: 1, injuries: null } });
    assert.equal(keepResponse.status(), 201);
    const keep = await keepResponse.json();
    const snapshot = (await pool.query("SELECT * FROM incident_register WHERE id=$1", [keep.id])).rows;
    const page = await context.newPage();
    await page.goto(`${origin}/hse/incidents`);
    const action = page.getByRole("button", { name: `Delete incident ${input.referenceNo}`, exact: true });
    await action.waitFor();
    const checkKpis = async (expected: number[]) => {
      const labels = ["Total Incidents", "High Severity", "With Injuries", "Near Miss", "Open", "Closed"];
      for (const [index, label] of labels.entries()) {
        const tile = page.locator(".report-surface").filter({ has: page.locator("p").getByText(label, { exact: true }) });
        assert.equal(await tile.locator("p.font-display").innerText(), String(expected[index]));
      }
    };
    await checkKpis([2, 1, 1, 1, 1, 1]);
    const dashboard = async () => {
      const response = await context.request.get(`${origin}/api/hse/dashboard`);
      assert.equal(response.status(), 200, await response.text());
      return await response.json();
    };
    const before = await dashboard();
    assert.equal(before.headline.totalIncidents, 2);
    assert.equal(before.incidents.register.length, 2);
    await action.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("heading", { name: "Delete Incident Record?" }).waitFor();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await action.click();
    await dialog.getByRole("button", { name: "Continue", exact: true }).click();
    await dialog.getByRole("heading", { name: "Final Confirmation Required" }).waitFor();
    const final = dialog.getByRole("button", { name: "Delete Permanently", exact: true });
    const reference = dialog.getByLabel("Type the exact incident reference number");
    await reference.fill("WRONG");
    assert.equal(await final.isDisabled(), true);
    await reference.fill(input.referenceNo);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal((await pool.query("SELECT deleted_at FROM incident_register WHERE id=$1", [incident.id])).rows[0].deleted_at, null);
    await action.click();
    await dialog.getByRole("button", { name: "Continue", exact: true }).click();
    await reference.fill(input.referenceNo);
    const deletionResponse = page.waitForResponse(response => response.request().method() === "DELETE");
    await final.click();
    const deleted = await deletionResponse;
    assert.equal(deleted.url(), `${origin}/api/hse/incidents/${incident.id}`);
    assert.equal(deleted.status(), 200);
    assert.deepEqual(await deleted.json(), { id: incident.id, deleted: true });
    await page.getByText("Incident deleted", { exact: true }).first().waitFor();
    await action.waitFor({ state: "detached" });
    await page.reload();
    await page.getByRole("cell", { name: "SYNTHETIC-E2E-KEEP", exact: true }).waitFor();
    assert.equal(await action.count(), 0);
    await checkKpis([1, 0, 0, 0, 1, 0]);
    const active = await (await context.request.get(`${origin}/api/hse/incidents`)).json();
    assert.deepEqual(active.map((row: { id: number }) => row.id), [keep.id]);
    const after = await dashboard();
    assert.equal(after.headline.totalIncidents, 1);
    assert.equal(after.headline.openIncidents, 1);
    assert.deepEqual(after.incidents.register.map((row: { id: number }) => row.id), [keep.id]);
    const audit = (await pool.query("SELECT * FROM incident_deletion_audit WHERE incident_id=$1", [incident.id])).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].user_id, admin.id);
    assert.equal(audit[0].username, admin.email);
    assert.equal(audit[0].reference_no, input.referenceNo);
    assert.equal(audit[0].action, "INCIDENT_DELETED");
    const uiRow = (await pool.query("SELECT id,reference_no,status,deleted_at,deleted_by FROM incident_register WHERE id=$1", [incident.id])).rows[0];
    assert.ok(uiRow.deleted_at);
    assert.equal(uiRow.deleted_by, admin.id);
    assert.equal(uiRow.status, "closed");
    assert.deepEqual((await pool.query("SELECT * FROM incident_register WHERE id=$1", [keep.id])).rows, snapshot);
    const removedAgain = await context.request.delete(`${origin}/api/hse/incidents/${incident.id}`, { data: { referenceNo: input.referenceNo, warningConfirmed: true } });
    assert.equal(removedAgain.status(), 409);
    const missing = await context.request.delete(`${origin}/api/hse/incidents/999999`, { data: { referenceNo: "MISSING", warningConfirmed: true } });
    assert.equal(missing.status(), 404);
    assert.equal((await missing.json()).code, "INCIDENT_NOT_FOUND");
    const unauthorized = await browser.newContext();
    assert.equal((await unauthorized.request.delete(`${origin}/api/hse/incidents/${keep.id}`)).status(), 401);
    assert.equal((await unauthorized.request.post(`${origin}/api/auth/dev/login`, { data: { userId: standard.id } })).status(), 200);
    const forbidden = await unauthorized.request.delete(`${origin}/api/hse/incidents/${keep.id}`, { data: { referenceNo: keep.referenceNo, warningConfirmed: true } });
    assert.equal(forbidden.status(), 403);
    assert.deepEqual((await pool.query("SELECT * FROM incident_register WHERE id=$1", [keep.id])).rows, snapshot);
    const logs = readFileSync(path.join(directory, "api.log"), "utf8");
    assert.match(logs, /DELETE/);
    assert.ok(logs.includes(`/api/hse/incidents/${incident.id}`));
    const evidence = {
      environment: "isolated local development PostgreSQL; no production connection",
      reference: input.referenceNo, type: "Near Miss", statusBeforeDeletion: "Closed",
      api: { method: "DELETE", path: `/api/hse/incidents/${apiIncident.id}`, status: apiDelete.status(), body: apiBody, database: apiRow },
      ui: { method: "DELETE", path: `/api/hse/incidents/${incident.id}`, status: deleted.status(), body: { id: incident.id, deleted: true }, successToast: "Incident deleted", database: uiRow },
      audit: audit[0], activeIdsAfterRefresh: active.map((row: { id: number }) => row.id),
      dashboard: { before: before.headline.totalIncidents, after: after.headline.totalIncidents },
      security: { status: forbidden.status(), body: await forbidden.json(), preservedIncidentUnchanged: true },
    };
    const evidenceDirectory = new URL("../../../../.cache/incident-deletion-verification/", import.meta.url);
    mkdirSync(evidenceDirectory, { recursive: true });
    writeFileSync(new URL("evidence.json", evidenceDirectory), JSON.stringify(evidence, null, 2));
    await page.screenshot({ path: new URL("register-after-deletion.png", evidenceDirectory).pathname, fullPage: true });
    t.diagnostic(JSON.stringify(evidence));
  } finally {
    await browser?.close();
    if (vite) { vite.kill("SIGTERM"); await new Promise<void>(resolve => vite!.once("exit", () => resolve())); }
    if (api?.pid) {
      process.kill(-api.pid, "SIGTERM");
      await new Promise<void>(resolve => api!.once("exit", () => resolve()));
    }
    if (logFd !== undefined) closeSync(logFd);
    await applicationPool?.end();
    await pool?.end();
    if (started) execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    rmSync(directory, { recursive: true, force: true });
  }
});
