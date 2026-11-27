import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { chromium } from "playwright-core";

test("PPE stock adjustments: isolated development database, API, concurrency and browser", { timeout: 240_000 }, async t => {
  const root = path.resolve(import.meta.dirname, "../../../..");
  const directory = mkdtempSync(path.join(tmpdir(), "ppe-stock-test-"));
  const pgData = path.join(directory, "postgres");
  let started = false;
  let pool: pg.Pool | undefined, runtimePool: pg.Pool | undefined;
  let server: ReturnType<import("express").Express["listen"]> | undefined;
  let vite: ChildProcess | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    execFileSync("initdb", ["-D", pgData, "-U", "ppe_test", "--auth=trust", "--no-locale"], { stdio: "pipe" });
    execFileSync("pg_ctl", ["-D", pgData, "-l", path.join(directory, "postgres.log"), "-o", `-k ${directory} -p 55479 -c listen_addresses=''`, "-w", "start"], { stdio: "pipe" });
    started = true;
    const url = new URL("postgresql://ppe_test@127.0.0.1:55479/postgres");
    url.searchParams.set("host", directory);
    process.env.APP_DATABASE_URL = url.href;
    process.env.DATABASE_URL = url.href;
    process.env.NODE_ENV = "development";
    process.env.PREVIEW_OPEN_ACCESS = "false";
    execFileSync("pnpm", ["--filter", "@workspace/db", "exec", "drizzle-kit", "push", "--force"], { cwd: root, env: process.env, stdio: "pipe" });
    pool = new pg.Pool({ connectionString: url.href });
    // Mimic upgrading an existing database: receipts and issues predate migration 016.
    await pool.query("DROP TABLE hse_ppe_adjustments; ALTER TABLE hse_ppe_items DROP COLUMN stock_revision");
    await pool.query(`INSERT INTO users(id,first_name,last_name,email,password_hash,phone,company_type,department,status,role)
      VALUES (1,'Synthetic','HSE Admin','ppe-admin@example.test','!test','','lenog','Operation','approved','hse_super_admin'),
      (2,'Synthetic','Editor','ppe-editor@example.test','!test','','lenog','Operation','approved','user'),
      (3,'Synthetic','HR Admin','ppe-hr@example.test','!test','','lenog','Operation','approved','hr_super_admin'),
      (4,'Synthetic','DC Admin','ppe-dc@example.test','!test','','lenog','Operation','approved','dc_super_admin'),
      (5,'Synthetic','Pending','ppe-pending@example.test','!test','','lenog','Operation','pending','hse_super_admin'),
      (6,'Synthetic','Super Admin','ppe-super@example.test','!test','','lenog','Operation','approved','super_admin');
      INSERT INTO sessions(token,user_id,expires_at) SELECT 'ppe-test-'||id,id,now()+interval '1 hour' FROM users;
      INSERT INTO hse_locations(id,name) VALUES(1,'Synthetic Site');
      INSERT INTO hse_ppe_items(id,name,unit,min_stock,reorder_level) VALUES(1,'SYNTHETIC Helmet','pcs',10,12);
      INSERT INTO hse_ppe_receipts(item_id,quantity,location_id) VALUES(1,20,1);
      INSERT INTO hse_ppe_issuance(item_id,holder_name,quantity,location_id) VALUES(1,'Synthetic Holder',6,1);
      INSERT INTO hse_ppe_issuance(item_id,holder_name,quantity,delegated_from_id,location_id) VALUES(1,'Synthetic Delegate',2,1,1);`);
    const historyBefore = (await pool.query("SELECT to_jsonb(r) AS row FROM hse_ppe_receipts r UNION ALL SELECT to_jsonb(i) FROM hse_ppe_issuance i")).rows;
    runtimePool = (await import("@workspace/db")).pool;
    const { applyStartupMigrations } = await import("./startup-migrations");
    await applyStartupMigrations(runtimePool);
    await applyStartupMigrations(runtimePool);
    const app = (await import("../app")).default;
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const request = (suffix: string, method = "GET", body?: unknown, user: number | null = 1) => fetch(`${origin}/api/hse/ppe${suffix}`, {
      method, headers: { "Content-Type": "application/json", ...(user === null ? {} : { Cookie: `session=ppe-test-${user}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const snapshot = async (locationId?: number) => {
      const response = await request(`/items/1/stock-snapshot${locationId ? `?locationId=${locationId}` : ""}`);
      assert.equal(response.status, 200);
      return response.json() as Promise<{ quantity: number; revision: string }>;
    };
    const adjustment = async (quantity: number, extras = {}) => {
      const current = await snapshot();
      return { previousQuantity: current.quantity, newQuantity: quantity, expectedRevision: current.revision,
        reason: "Physical Stock Count Correction", requestId: randomUUID(), locationId: null, ...extras };
    };
    const stock = async () => (await (await request("/stock")).json() as { on_hand: number; name: string; status: string }[])[0];
    await t.test("calculated quantity excludes delegated holdings and preserves opening receipts", async () => {
      assert.equal((await snapshot()).quantity, 14);
      assert.equal((await stock()).on_hand, 14);
      const dashboard = await (await fetch(`${origin}/api/hse/dashboard`, { headers: { Cookie: "session=ppe-test-1" } })).json() as { ppe: { stock: { on_hand: number }[] } };
      assert.equal(dashboard.ppe.stock[0].on_hand, 14);
    });
    await t.test("increase, idempotent replay, decrease, refresh, audit and thresholds", async () => {
      const a = await adjustment(20);
      assert.equal((await request("/items/1", "PATCH", { stockAdjustment: a })).status, 200);
      assert.equal((await snapshot()).quantity, 20);
      const replay = await Promise.all([request("/items/1", "PATCH", { stockAdjustment: a }), request("/items/1", "PATCH", { stockAdjustment: a })]);
      assert.deepEqual(replay.map(r => r.status), [200, 200]);
      assert.equal((await request("/items/1", "PATCH", { stockAdjustment: await adjustment(10) })).status, 200);
      assert.equal((await stock()).on_hand, 10);
      assert.equal((await stock()).status, "critical");
      const rows = await (await request("/adjustments?itemId=1")).json() as { difference: number; adjusted_by: number; adjusted_by_name: string; adjusted_at: string }[];
      assert.equal(rows.length, 2);
      assert.equal(rows[1].difference, 6);
      assert.equal(rows[0].difference, -10);
      assert.equal(rows[0].adjusted_by, 1);
      assert.equal(rows[0].adjusted_by_name, "Synthetic HSE Admin");
      assert.ok(rows[0].adjusted_at);
    });
    await t.test("negative/fractional quantities and missing reasons rejected atomically", async () => {
      for (const a of [await adjustment(-1), await adjustment(2.5), await adjustment(8, { reason: "  " })]) {
        assert.equal((await request("/items/1", "PATCH", { name: "MUST NOT SAVE", stockAdjustment: a })).status, 400);
      }
      assert.equal((await snapshot()).quantity, 10);
      assert.equal((await stock()).name, "SYNTHETIC Helmet");
    });
    await t.test("authorization denied for ordinary, HR, DC, pending and anonymous; ordinary detail editing retained", async () => {
      const a = await adjustment(12);
      for (const user of [2, 3, 4, 5, null]) {
        assert.ok([401,403].includes((await request("/items/1", "PATCH", { stockAdjustment: a }, user)).status));
      }
      assert.equal((await request("/items/1", "PATCH", { minStock: 10 }, 2)).status, 200);
      assert.equal((await request("/items/1", "PATCH", { stockAdjustment: a }, 6)).status, 200);
    });
    await t.test("stale form is rejected and simultaneous corrections cannot both apply", async () => {
      const a = await adjustment(20);
      const b = { ...a, newQuantity: 18, requestId: randomUUID() };
      const responses = await Promise.all([request("/items/1", "PATCH", { stockAdjustment: a }), request("/items/1", "PATCH", { stockAdjustment: b })]);
      assert.deepEqual(responses.map(r => r.status).sort(), [200,409]);
      assert.equal((await request("/items/1", "PATCH", { stockAdjustment: { ...a, requestId: randomUUID() } })).status, 409);
    });
    await t.test("equal-balance movement changes still invalidate a stale snapshot", async () => {
      const a = await adjustment(15);
      // Synthetic no-op receipt edit bumps the stock revision while keeping balance.
      await pool!.query("UPDATE hse_ppe_receipts SET quantity=quantity WHERE item_id=1");
      assert.equal((await request("/items/1", "PATCH", { stockAdjustment: a })).status, 409);
    });
    await t.test("ledger cannot be updated, erased or truncated; existing movement history preserved", async () => {
      for (const query of ["UPDATE hse_ppe_adjustments SET reason='erase'", "DELETE FROM hse_ppe_adjustments", "TRUNCATE hse_ppe_adjustments"]) {
        await assert.rejects(pool!.query(query), /append-only/);
      }
      assert.deepEqual((await pool!.query("SELECT to_jsonb(r) AS row FROM hse_ppe_receipts r UNION ALL SELECT to_jsonb(i) FROM hse_ppe_issuance i")).rows, historyBefore);
    });
    await t.test("location adjustments feed inventory, dashboard, critical and reorder calculations", async () => {
      await pool!.query(`INSERT INTO hse_ppe_items(id,name,unit,min_stock,reorder_level) VALUES(2,'SYNTHETIC Site Gloves','pair',10,12);
        INSERT INTO hse_ppe_receipts(item_id,quantity,location_id) VALUES(2,20,1);
        INSERT INTO hse_ppe_issuance(item_id,holder_name,quantity,location_id) VALUES(2,'Synthetic Site Holder',6,1)`);
      const current = await (await request("/items/2/stock-snapshot?locationId=1")).json() as { quantity: number; revision: string };
      assert.equal(current.quantity,14);
      const a = { previousQuantity: 14, newQuantity: 12, expectedRevision: current.revision,
        reason: "Inventory Reconciliation", requestId: randomUUID(), locationId: 1 };
      assert.equal((await request("/items/2", "PATCH", { stockAdjustment: a })).status,200);
      const siteStock = await (await request("/stock?locationId=1")).json() as { id: number; on_hand: number; status: string }[];
      assert.equal(siteStock.find(row => row.id===2)?.on_hand,12);
      assert.equal(siteStock.find(row => row.id===2)?.status,"reorder");
      const allStock = await (await request("/stock")).json() as { id: number; on_hand: number }[];
      assert.equal(allStock.find(row => row.id===2)?.on_hand,12);
      const dashboard = await (await fetch(`${origin}/api/hse/dashboard?locationId=1`, { headers: { Cookie: "session=ppe-test-1" } })).json() as { ppe: { stock: { name: string; on_hand: number; status: string }[] } };
      assert.equal(dashboard.ppe.stock.find(row => row.name==="SYNTHETIC Site Gloves")?.on_hand,12);
      assert.equal(dashboard.ppe.stock.find(row => row.name==="SYNTHETIC Site Gloves")?.status,"reorder");
      const scopedHistory = await (await request("/adjustments?itemId=2&locationId=1")).json() as { location_name: string }[];
      assert.equal(scopedHistory[0].location_name,"Synthetic Site");
      // All existing stock units (pcs, pair, box) require whole quantities.
      for (const unit of ["pair","box"]) {
        assert.equal((await request("/items/2","PATCH",{ unit })).status,200);
        const latest = await (await request("/items/2/stock-snapshot?locationId=1")).json() as { revision: string };
        assert.equal((await request("/items/2","PATCH",{ stockAdjustment: { ...a, previousQuantity:12, expectedRevision:latest.revision, newQuantity:10.5, requestId:randomUUID() } })).status,400);
      }
    });
    await t.test("startup refuses to serve when stock audit protection is missing", async () => {
      await pool!.query("DROP TRIGGER hse_ppe_adjustment_immutable ON hse_ppe_adjustments");
      await assert.rejects(applyStartupMigrations(runtimePool!), /PPE stock protection unavailable/);
      await pool!.query(readFileSync(path.join(root,"lib/db/migrations/016_hse_ppe_stock_adjustments.sql"),"utf8"));
      await applyStartupMigrations(runtimePool!);
    });
    // Restore known balance using a genuine adjustment for readable browser assertions.
    assert.equal((await request("/items/1", "PATCH", { stockAdjustment: await adjustment(14) })).status, 200);
    await t.test("browser confirmation, cancel, required reason, immediate table update, refresh, audit and permissions", async () => {
      vite = spawn(process.execPath, [path.join(root,"artifacts/data-app/node_modules/vite/bin/vite.js"), "--host", "127.0.0.1"], {
        cwd: path.join(root,"artifacts/data-app"), env: { ...process.env, PORT: "24479", BASE_PATH: "/", API_PROXY_TARGET: origin }, stdio: "ignore",
      });
      const uiOrigin = "http://127.0.0.1:24479";
      for (let attempt=0; ; attempt++) {
        try { if ((await fetch(uiOrigin)).ok) break; } catch { /* Starting. */ }
        if (attempt>100) throw new Error("Vite did not start");
        await new Promise(resolve => setTimeout(resolve,200));
      }
      browser = await chromium.launch({ executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox"] });
      const context = await browser.newContext();
      await context.addCookies([{ name: "session", value: "ppe-test-1", url: uiOrigin }]);
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", err => errors.push(err.message));
      await page.goto(`${uiOrigin}/hse/ppe`);
      const open = async () => {
        await page.getByRole("row").filter({ hasText: "SYNTHETIC Helmet" }).getByRole("button", { name: "Edit", exact: true }).click();
        await page.getByLabel("New On-Hand Quantity", { exact: true }).waitFor();
        await page.waitForFunction(`document.getElementById("ppe-new-quantity")?.value !== ""`);
      };
      await open();
      assert.equal(await page.getByLabel("Current On-Hand Quantity", { exact: true }).inputValue(), "14");
      assert.equal(await page.getByLabel("New On-Hand Quantity", { exact: true }).inputValue(), "14");
      await page.getByLabel("New On-Hand Quantity", { exact: true }).fill("20");
      assert.equal(await page.getByRole("button", { name: "Review Adjustment", exact: true }).isDisabled(), true);
      await page.getByLabel("Reason for Adjustment", { exact: true }).fill("Physical Stock Count Correction");
      await page.getByRole("button", { name: "Review Adjustment", exact: true }).click();
      let confirmation = page.getByRole("alertdialog");
      await confirmation.waitFor();
      const content = await confirmation.innerText();
      for (const value of ["SYNTHETIC Helmet", "Previous On-Hand Quantity: 14", "New On-Hand Quantity: 20", "Adjustment Difference: +6", "Physical Stock Count Correction"]) assert.ok(content.includes(value), content);
      assert.equal((await snapshot()).quantity,14, "opening confirmation must not change stock");
      await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
      assert.equal((await snapshot()).quantity,14);
      await page.getByRole("button", { name: "Review Adjustment", exact: true }).click();
      await confirmation.getByRole("button", { name: "Confirm Adjustment", exact: true }).click();
      await page.getByRole("heading", { name: "Edit PPE Item", exact: true }).waitFor({ state: "hidden" });
      await page.waitForFunction(`[...document.querySelectorAll("tr")].some(r => r.textContent?.includes("SYNTHETIC Helmet") && r.querySelectorAll("td")[6]?.textContent === "20")`);
      await page.reload();
      await open();
      assert.equal(await page.getByLabel("Current On-Hand Quantity", { exact: true }).inputValue(),"20");
      await page.getByRole("region", { name: "Stock Adjustment History" }).getByText("14 → 20 (+6)", { exact: false }).first().waitFor();
      // Receipt changes after the form opened: review must reset to latest quantity.
      await page.getByLabel("New On-Hand Quantity", { exact: true }).fill("10");
      await page.getByLabel("Reason for Adjustment", { exact: true }).fill("Inventory Reconciliation");
      await pool!.query("INSERT INTO hse_ppe_receipts(item_id,quantity) VALUES(1,1)");
      await page.getByRole("button", { name: "Review Adjustment", exact: true }).click();
      await page.getByText("Stock has changed. Review the latest quantity, enter your correction again and confirm.", { exact: true }).waitFor();
      assert.equal(await page.getByLabel("New On-Hand Quantity", { exact: true }).inputValue(),"21");
      await page.getByLabel("New On-Hand Quantity", { exact: true }).fill("10");
      await page.getByRole("button", { name: "Review Adjustment", exact: true }).click();
      await confirmation.waitFor();
      // A second change after confirmation is shown is rejected by the backend.
      await pool!.query("INSERT INTO hse_ppe_receipts(item_id,quantity) VALUES(1,1)");
      await confirmation.getByRole("button", { name: "Confirm Adjustment", exact: true }).click();
      await page.waitForFunction(`document.getElementById("ppe-new-quantity")?.value === "22"`);
      assert.equal((await snapshot()).quantity,22);
      await page.getByLabel("New On-Hand Quantity", { exact: true }).fill("10");
      await page.getByRole("button", { name: "Review Adjustment", exact: true }).click();
      await confirmation.getByRole("button", { name: "Confirm Adjustment", exact: true }).click();
      await page.getByRole("heading", { name: "Edit PPE Item", exact: true }).waitFor({ state: "hidden" });
      await page.waitForFunction(`[...document.querySelectorAll("tr")].some(r => r.textContent?.includes("SYNTHETIC Helmet") && r.querySelectorAll("td")[6]?.textContent === "10")`);
      assert.equal((await snapshot()).quantity,10);
      await context.clearCookies();
      await context.addCookies([{ name: "session", value: "ppe-test-2", url: uiOrigin }]);
      await page.reload();
      await page.getByRole("row").filter({ hasText: "SYNTHETIC Helmet" }).getByRole("button", { name: "Edit", exact: true }).click();
      await page.getByLabel("Current On-Hand Quantity", { exact: true }).waitFor();
      assert.equal(await page.getByLabel("New On-Hand Quantity", { exact: true }).count(),0);
      assert.deepEqual(errors,[]);
      await context.close();
    });
  } finally {
    await browser?.close();
    vite?.kill("SIGTERM");
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await runtimePool?.end();
    await pool?.end();
    if (started) execFileSync("pg_ctl", ["-D",pgData,"-m","immediate","stop"], { stdio: "pipe" });
    rmSync(directory, { recursive: true, force: true });
  }
});
