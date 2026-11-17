import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { chromium } from "playwright-core";

test("Site Project Title: creation, API validation, editing, historical compatibility and wrapped print/PDF", async t => {
  const directory = mkdtempSync(path.join(tmpdir(), "site-project-title-"));
  const data = path.join(directory, "data");
  let started = false;
  let pool: pg.Pool | undefined;
  let applicationPool: pg.Pool | undefined;
  let server: import("node:http").Server | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let vite: ReturnType<typeof spawn> | undefined;
  try {
    execFileSync("initdb", ["-D", data, "-U", "site_title_test", "--auth=trust", "--no-locale"], { stdio: "pipe" });
    execFileSync("pg_ctl", ["-D", data, "-l", path.join(directory, "server.log"), "-o", `-k ${directory} -p 55451 -c listen_addresses=''`, "-w", "start"], { stdio: "pipe" });
    started = true;
    const url = new URL("postgresql://site_title_test@127.0.0.1:55451/postgres");
    url.searchParams.set("host", directory);
    process.env.APP_DATABASE_URL = url.toString();
    process.env.DATABASE_URL = url.toString();
    process.env.NODE_ENV = "development";
    process.env.LOG_LEVEL = "silent";
    delete process.env.PREVIEW_OPEN_ACCESS;
    execFileSync("pnpm", ["--filter", "@workspace/db", "exec", "drizzle-kit", "push", "--force"], { env: process.env, stdio: "pipe" });
    pool = new pg.Pool({ connectionString: url.toString() });
    await pool.query(`ALTER TABLE inspection_schedule DROP COLUMN project_title;
      INSERT INTO inspection_schedule(inspection_date,inspection_type,work_activity,location,finding,result)
      VALUES('2026-04-01','Site Inspection','Historical synthetic activity','Synthetic old location','Original saved summary','pass');
      INSERT INTO site_inspection_items(inspection_id,item_key,compliance) VALUES(1,'worksite.1','yes');`);
    const historical = (await pool.query("SELECT to_jsonb(i) AS record FROM inspection_schedule i WHERE id=1")).rows[0].record;
    const { applyStartupMigrations } = await import("./startup-migrations");
    await applyStartupMigrations(pool);
    await applyStartupMigrations(pool);
    assert.deepEqual((await pool.query("SELECT to_jsonb(i)-'project_title' AS record FROM inspection_schedule i WHERE id=1")).rows[0].record,
      historical);
    const database = await import("@workspace/db");
    applicationPool = database.pool;
    const [admin] = await database.db.insert(database.usersTable).values({ firstName: "Synthetic", lastName: "Inspector", companyType: "lenog", department: "Operation", email: "synthetic-inspector@example.test", phone: "", passwordHash: "test-only", role: "hse_super_admin", status: "approved" }).returning();
    const { default: app } = await import("../app");
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = "http://127.0.0.1:24461";
    vite = spawn(process.execPath, [new URL("../../../data-app/node_modules/vite/bin/vite.js", import.meta.url).pathname, "--host", "127.0.0.1"], {
      cwd: new URL("../../../data-app/", import.meta.url), env: { ...process.env, PORT: "24461", BASE_PATH: "/", API_PROXY_TARGET: `http://127.0.0.1:${address.port}` }, stdio: "ignore",
    });
    for (let attempt = 0; ; attempt++) {
      try { if ((await fetch(`${origin}/api/healthz`)).headers.get("content-type")?.includes("application/json")) break; } catch { /* Starting. */ }
      if (attempt > 100) throw new Error("Isolated Vite server did not start");
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    browser = await chromium.launch({ executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox"] });
    const context = await browser.newContext();
    assert.equal((await context.request.post(`${origin}/api/auth/dev/login`, { data: { userId: admin.id } })).status(), 200);
    const { SITE_CHECKLIST_ITEMS } = await import(new URL("../../../data-app/src/lib/site-inspection-checklist.ts", import.meta.url).href) as { SITE_CHECKLIST_ITEMS: { key: string }[] };
    const payload = { inspectionDate: "2026-09-16", items: SITE_CHECKLIST_ITEMS.map(item => ({ itemKey: item.key, compliance: "yes" })), findings: [] };
    for (const projectTitle of [undefined, null, "", "   "]) {
      assert.equal((await context.request.post(`${origin}/api/hse/inspections/site`, { data: { ...payload, projectTitle } })).status(), 400);
    }
    assert.equal((await context.request.post(`${origin}/api/hse/inspections`, { data: { inspectionType: "Site Inspection", inspectionDate: "2026-09-16", workActivity: "Synthetic", finding: "Synthetic", result: "pass" } })).status(), 400);
    const page = await context.newPage();
    await page.goto(`${origin}/hse/inspections`);
    await page.getByRole("button", { name: "Record inspection", exact: true }).click();
    await page.getByRole("button", { name: /^Site Inspection/ }).click();
    let dialog = page.getByRole("dialog");
    await dialog.getByLabel("Date", { exact: true }).fill("2026-09-16");
    await dialog.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByText("Enter the Project Title", { exact: true }).first().waitFor();
    const title = "To perform site survey and measurement activity.";
    assert.equal(await dialog.getByLabel("Project Title").getAttribute("required"), "");
    await dialog.getByLabel("Project Title").fill(title);
    await dialog.getByLabel("Time", { exact: true }).fill("0800");
    await dialog.getByLabel("Location", { exact: true }).fill("Synthetic Plant 1");
    await dialog.getByLabel("Led by", { exact: true }).fill("Synthetic lead");
    await dialog.getByRole("button", { name: "Next", exact: true }).click();
    await dialog.getByRole("button", { name: "Next", exact: true }).click();
    const createdResponse = page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/hse/inspections/site");
    await dialog.getByRole("button", { name: "Complete form", exact: true }).click();
    const response = await createdResponse;
    assert.equal(response.status(), 201);
    const inspection = await response.json();
    assert.equal(inspection.projectTitle, title);
    assert.equal(inspection.result, "pass");
    assert.equal((await pool.query("SELECT project_title FROM inspection_schedule WHERE id=$1", [inspection.id])).rows[0].project_title, title);
    await dialog.waitFor({ state: "detached" });
    const checklistBefore = (await pool.query("SELECT * FROM site_inspection_items WHERE inspection_id=$1 ORDER BY id", [inspection.id])).rows;
    assert.equal(checklistBefore.length, SITE_CHECKLIST_ITEMS.length);
    await page.getByTitle("View site inspection", { exact: true }).first().click();
    dialog = page.getByRole("dialog");
    await dialog.getByText(title, { exact: false }).waitFor();
    const printArea = page.locator(".site-inspection-print-area");
    assert.equal(await printArea.locator("[data-project-title]").innerText(), title);
    assert.equal(await printArea.getByText("SITE INSPECTION FORM", { exact: true }).count(), 1);
    assert.equal(await printArea.getByText("LENOG-ISO-HSE-F05 (rev.1)", { exact: false }).count(), 1);
    assert.equal(await printArea.getByAltText("Lenog").count(), 1);
    const output = new URL("../../../../.cache/site-project-title-verification/", import.meta.url);
    mkdirSync(output, { recursive: true });
    const generatePdf = async (fileName: string, expected: string) => {
      await page.evaluate("window.print = () => undefined");
      await dialog.getByRole("button", { name: "Generate Report", exact: true }).click();
      await page.waitForFunction("document.body.classList.contains('printing-site-inspection')");
      await page.emulateMedia({ media: "print" });
      const pdfPath = new URL(fileName, output).pathname;
      await page.pdf({ path: pdfPath, format: "A4", printBackground: true });
      const text = execFileSync("pdftotext", [pdfPath, "-"], { encoding: "utf8" });
      assert.ok(text.replace(/\s/g, "").includes(expected.replace(/\s/g, "")));
      assert.match(text, /SITE INSPECTION FORM/);
      assert.match(text, /LENOG-ISO-HSE-F05/);
      await page.emulateMedia({ media: "screen" });
      await page.evaluate("window.dispatchEvent(new Event('afterprint'))");
    };
    await generatePdf("new-inspection.pdf", title);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.getByTitle("Edit inspection", { exact: true }).first().click();
    dialog = page.getByRole("dialog");
    assert.equal(await dialog.getByLabel("Project Title").inputValue(), title);
    const longTitle = "UPDATED PROJECT: " + "Survey and measure the access platform before installation. ".repeat(15) + "X".repeat(180);
    await dialog.getByLabel("Project Title").fill(longTitle);
    const updatedResponse = page.waitForResponse(r => r.request().method() === "PATCH" && new URL(r.url()).pathname === `/api/hse/inspections/${inspection.id}`);
    await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
    assert.equal((await updatedResponse).status(), 200);
    await dialog.waitFor({ state: "detached" });
    await page.getByTitle("View site inspection", { exact: true }).first().click();
    dialog = page.getByRole("dialog");
    await dialog.getByText(longTitle, { exact: false }).waitFor();
    const layout = await printArea.locator("[data-project-title]").evaluate(cell => {
      const box = cell.getBoundingClientRect();
      const row = cell.closest("tr")!;
      const next = row.nextElementSibling!.getBoundingClientRect();
      return { height: box.height, width: box.width, scrollWidth: cell.scrollWidth, nextTop: next.top, bottom: box.bottom };
    });
    assert.ok(layout.height > 44, "Long title wraps into several lines");
    assert.ok(layout.scrollWidth <= Math.ceil(layout.width), "Unbroken text stays inside its cell");
    assert.ok(layout.nextTop >= layout.bottom - 1, "Reference row does not overlap title");
    await generatePdf("updated-long-title.pdf", longTitle);
    assert.deepEqual((await pool.query("SELECT * FROM site_inspection_items WHERE inspection_id=$1 ORDER BY id", [inspection.id])).rows, checklistBefore);
    assert.equal((await pool.query("SELECT result,project_title FROM inspection_schedule WHERE id=$1", [inspection.id])).rows[0].result, "pass");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.getByTitle("View site inspection", { exact: true }).nth(1).click();
    dialog = page.getByRole("dialog");
    await dialog.getByText("Original saved summary", { exact: true }).waitFor();
    await printArea.locator("[data-project-title]").waitFor({ state: "attached" });
    assert.equal(await printArea.locator("[data-project-title]").innerText(), "—");
    await generatePdf("historical-inspection.pdf", "Project Title:");
    assert.deepEqual((await pool.query("SELECT to_jsonb(i)-'project_title' AS record FROM inspection_schedule i WHERE id=1")).rows[0].record, historical);
    // Editing a failing Site Inspection must use its existing per-finding
    // actions, without demanding unrelated whole-form actions just for a title.
    const failedResponse = await context.request.post(`${origin}/api/hse/inspections/site`, { data: {
      ...payload, inspectionDate: "2026-11-16", projectTitle: "Synthetic failing inspection",
      items: payload.items.map((item, index) => ({ ...item, compliance: index === 0 ? "no" : "yes" })),
    } });
    assert.equal(failedResponse.status(), 201);
    const failed = await failedResponse.json();
    assert.equal(failed.result, "fail");
    await page.reload();
    await page.getByTitle("Edit inspection", { exact: true }).first().click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel("Project Title").fill("Updated failing inspection title");
    const failedEditResponse = page.waitForResponse(r => r.request().method() === "PATCH" && new URL(r.url()).pathname === `/api/hse/inspections/${failed.id}`);
    await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
    const failedEdit = await failedEditResponse;
    assert.equal(failedEdit.status(), 200);
    assert.equal((await failedEdit.json()).result, "fail");
    t.diagnostic(`Saved and updated project title for passing and failing inspections; ${SITE_CHECKLIST_ITEMS.length} checklist answers unchanged; three generated PDFs verified; historical record unchanged.`);
  } finally {
    await browser?.close();
    if (vite) { vite.kill("SIGTERM"); await new Promise<void>(resolve => vite!.once("exit", () => resolve())); }
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await applicationPool?.end();
    await pool?.end();
    if (started) execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    rmSync(directory, { recursive: true, force: true });
  }
});
