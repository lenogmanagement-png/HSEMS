import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

test("entry readiness and all eleven expiry sorts, filters, refresh and module isolation", { timeout: 90000 }, async () => {
  const origin = "http://127.0.0.1:24453";
  const vite = spawn(process.execPath, [new URL("../../../data-app/node_modules/vite/bin/vite.js", import.meta.url).pathname, "--host", "127.0.0.1"], {
    cwd: new URL("../../../data-app/", import.meta.url), env: { ...process.env, PORT: "24453", BASE_PATH: "/", NODE_ENV: "development" }, stdio: "ignore",
  });
  let browser;
  try {
    for (let attempt = 0; ; attempt++) {
      try { if ((await fetch(origin)).ok) break; } catch { /* Starting. */ }
      if (attempt > 100) throw new Error("Vite did not start");
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    browser = await chromium.launch({ executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox"] });
    const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } });
    page.setDefaultTimeout(10000);
    await page.clock.setFixedTime(new Date("2026-12-04T04:00:00Z"));
    const columns = [
      ["PIMS validity", "pimsValidity"], ["OGSP", "ogspValidity"], ["CIDB", "cidbValidity"], ["Medical", "medicalValidity"], ["E-Vetting", "eVettingValidity"], ["Safety Briefing", "safetyBriefingValidity"],
      ["WAH", "wahValidity"], ["Confined Space", "confinedSpaceValidity"], ["SHOC", "shocValidity"], ["Work Leader", "workLeaderValidity"], ["Receiving Authority", "receivingAuthorityValidity"],
    ];
    const offsets = [-5000, -1, 0, 30, 31, 60, 61, 90, 91, null];
    const dateFor = (days: number | null) => days === null ? null : new Date(Date.parse("2026-12-04") + days * 86400000).toISOString().slice(0, 10);
    let records: Record<string, any>[] = [-5000, -1, 0, 30, 31, 60, 61, 90, 91, null].map((days, i) => {
      const date = days === null ? null : new Date(Date.parse("2026-12-04") + days * 86400000).toISOString().slice(0, 10);
      return { id: i + 1, name: `Worker ${i}`, nric: `TEST-${i}`, phone: "TEST-ONLY", position: "Test", specification: "plant_entry", contractAttachedTo: i % 2 ? "B" : "A", archivedAt: null,
        ...Object.fromEntries(columns.map(([, key], col) => [key, col === 0 ? date : dateFor(offsets[(i + col) % offsets.length])])), pimsExpiryDate: date };
    });
    const original = structuredClone(records);
    const expectedOrder = (key: string, descending = false, scope = records) => [...scope].sort((a, b) => {
      if (!a[key]) return b[key] ? 1 : 0;
      if (!b[key]) return -1;
      return (Date.parse(a[key]) - Date.parse(b[key])) * (descending ? -1 : 1);
    }).map(r => r.name);
    const writes: string[] = [];
    await page.route("**/api/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const json = (body: unknown) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
      if (req.method() !== "GET") writes.push(`${req.method()} ${path}`);
      if (path === "/api/auth/me") return json({ user: { id: 99, role: "hse_super_admin", status: "approved", firstName: "Test", lastName: "Admin", moduleAccess: ["hse"], moduleViewOnly: [] } });
      if (path === "/api/hse/manpower/9" && req.method() === "PATCH") {
        const body = req.postDataJSON();
        records = records.map(r => r.id === 9 ? { ...r, ...body, pimsValidity: body.pimsExpiryDate } : r);
        return json(records.find(r => r.id === 9));
      }
      if (path === "/api/hse/manpower" || path === "/api/hse/manpower-database") return json(records);
      return json([]);
    });
    await page.goto(`${origin}/hse/manpower`);
    const labels = ["Total Personnel", "Valid", "Expiring in 30 days", "Expiring in 60 days", "Expiring in 90 days", "Expired", "Incomplete"];
    const tiles = page.locator("button.report-surface");
    const checkCounts = async (expected: number[]) => {
      await tiles.nth(6).waitFor();
      assert.deepEqual(await tiles.locator("p.font-display").allTextContents(), expected.map(String));
      assert.equal(expected.slice(1).reduce((a, b) => a + b, 0), expected[0]);
    };
    await page.getByRole("button", { name: /Total Personnel/ }).waitFor();
    assert.deepEqual(await tiles.locator("p.uppercase").allTextContents(), labels);
    await checkCounts([10, 1, 2, 2, 2, 2, 1]);
    await page.getByRole("button", { name: "Break down by contract (2)", exact: true }).click();
    const contractTable = page.locator("table").filter({ has: page.locator("th").filter({ hasText: /^Contract$/ }) }).first();
    await contractTable.waitFor();
    assert.deepEqual(await contractTable.locator("thead th").allTextContents(), ["Contract", ...labels.slice(1)]);
    assert.deepEqual(await contractTable.locator("tbody tr").first().locator("td").allTextContents(), ["A", "1", "1", "1", "1", "1", "0"]);
    for (const [i, label] of labels.entries()) {
      await page.getByRole("button", { name: new RegExp(label) }).click();
      if (i === 0) await page.getByRole("tab", { name: "Manpower Register", exact: true }).click();
      const expected = [10, 1, 2, 2, 2, 2, 1][i];
      assert.equal(await page.locator("tbody tr").count(), expected);
      await page.getByRole("button", { name: /Total Personnel/ }).click();
    }
    const rowIds = () => page.locator("tbody tr td:first-child").allTextContents();
    const baseline = await rowIds();
    for (const [label, key] of columns) {
      const header = page.locator("th").filter({ has: page.getByRole("button", { name: label, exact: true }) });
      const button = header.getByRole("button");
      await button.click();
      assert.equal(await header.getAttribute("aria-sort"), "ascending");
      assert.deepEqual(await rowIds(), expectedOrder(key));
      assert.equal(await page.locator('[aria-sort]').count(), 1);
      await button.click();
      assert.equal(await header.getAttribute("aria-sort"), "descending");
      assert.deepEqual(await rowIds(), expectedOrder(key, true));
      // Whole rows keep their original identity/date associations in either direction.
      for (const row of await page.locator("tbody tr").all()) {
        const name = await row.locator("td").first().innerText();
        const fixture = records.find(r => r.name === name)! as Record<string, unknown>;
        const columnIndex = columns.findIndex(([, columnKey]) => columnKey === key);
        const cell = row.locator("td").nth(5 + columnIndex);
        if (fixture[key]) {
          const expected = key === "pimsValidity" ? String(fixture[key]).split("-").reverse().join("/") : String(fixture[key]);
          assert.ok((await cell.innerText()).includes(expected));
        } else {
          assert.ok((await cell.innerText()).includes(key === "pimsValidity" ? "Incomplete" : "Not Provided") || (await cell.innerText()).includes("Missing"));
        }
      }
      await button.click();
      assert.equal(await header.getAttribute("aria-sort"), null);
      assert.deepEqual(await rowIds(), baseline);
    }
    await page.getByRole("button", { name: "OGSP", exact: true }).click();
    await page.getByRole("button", { name: "WAH", exact: true }).click();
    assert.equal(await page.locator('[aria-sort]').count(), 1);
    await page.getByPlaceholder("Search manpower name…").fill("Worker 9");
    await checkCounts([1, 0, 0, 0, 0, 0, 1]);
    assert.deepEqual(await rowIds(), ["Worker 9"]);
    await page.getByPlaceholder("Search manpower name…").fill("");
    await page.getByRole("combobox").click();
    await page.getByRole("option", { name: "A", exact: true }).click();
    await checkCounts([5, 1, 1, 1, 1, 1, 0]);
    assert.deepEqual(await rowIds(), expectedOrder("wahValidity", false, records.filter(r => r.contractAttachedTo === "A")));
    assert.ok(await page.locator('thead').getByText("PIMS inputs", { exact: true }).count());
    assert.ok(await page.locator('thead').getByText("Independent certificates", { exact: true }).count());
    const scroll = page.locator("table").locator("..");
    await page.setViewportSize({ width: 700, height: 1000 });
    assert.ok(await scroll.evaluate(node => node.scrollWidth > node.clientWidth));
    await scroll.evaluate(node => { node.scrollLeft = node.scrollWidth; });
    await page.getByRole("button", { name: "Receiving Authority", exact: true }).click();
    assert.equal(await page.locator('[aria-sort]').count(), 1);
    assert.deepEqual(writes, [], "sorting/filtering never writes data");
    // Save through the real form against a mocked API; counts update without reloading.
    await page.setViewportSize({ width: 1700, height: 1000 });
    await page.getByPlaceholder("Search manpower name…").fill("Worker 8");
    const editedRow = page.locator("tbody tr").filter({ hasText: "Worker 8" });
    await editedRow.getByTitle("Edit", { exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("PIMS Expiry Date", { exact: true }).fill("03/12/2026");
    await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    await checkCounts([1, 0, 0, 0, 0, 1, 0]);
    await page.getByPlaceholder("Search manpower name…").fill("");
    await page.getByRole("combobox").click();
    await page.getByRole("option", { name: "All contracts", exact: true }).click();
    await checkCounts([10, 0, 2, 2, 2, 3, 1]);
    await page.goto(`${origin}/hse/manpower-database`);
    await page.getByRole("button", { name: /Expiring Soon/ }).waitFor();
    assert.equal(await tiles.count(), 5);
    await page.getByRole("tab", { name: "Manpower Register", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: "OGSP", exact: true }).count(), 0);
    assert.deepEqual(writes, ["PATCH /api/hse/manpower/9"]);
    assert.deepEqual(original.map(r => (r as Record<string, unknown>).ogspValidity), records.map(r => (r as Record<string, unknown>).ogspValidity));
  } finally {
    await browser?.close();
    vite.kill();
  }
});
