import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

// Local development UI only; every API request is intercepted with synthetic data.
// Run against Vite on MANPOWER_TEST_UI_URL (default http://127.0.0.1:24453).
for (const module of ["manpower", "manpower-database"] as const) test(`${module}: form accepts optional dates; editing and reports preserve certificate states`, async () => {
  const apiPath = `/api/hse/${module}`;
  const browser = await chromium.launch({
    executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/repl/tools/bin/chromium",
    headless: true, args: ["--no-sandbox"],
  });
  const origin = process.env.MANPOWER_TEST_UI_URL || "http://127.0.0.1:24453";
  const keys = ["workLeaderValidity", "receivingAuthorityValidity", "shocValidity", "wahValidity", "confinedSpaceValidity"];
  const emptyDates = Object.fromEntries([...keys, "ogspValidity", "cidbValidity", "medicalValidity", "eVettingValidity", "safetyBriefingValidity"].map(key => [key, null]));
  const fixture = {
    ...emptyDates, id: 9001, name: "Synthetic historical worker", nric: "TEST-ONLY-HISTORY", phone: "TEST-ONLY",
    position: "Test role", specification: "plant_entry", contractAttachedTo: null,
    pimsValidity: null, archivedAt: null, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
    workLeaderValidity: "2020-01-01", wahValidity: "2099-01-01",
  };
  let records: Record<string, unknown>[] = [{ ...fixture }];
  const writes: { method: string; body: Record<string, unknown> }[] = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.route("**/api/**", async route => {
      const req = route.request();
      const pathname = new URL(req.url()).pathname;
      const json = (body: unknown) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
      if (pathname === "/api/auth/me") return json({ user: { id: 999, firstName: "Synthetic", lastName: "Tester", role: "super_admin", status: "approved", companyType: "lenog", department: "Operation", moduleAccess: ["hse"], moduleViewOnly: [] } });
      if (pathname === apiPath && req.method() === "GET") return json(records);
      if ((pathname === apiPath || pathname.startsWith(apiPath + "/")) && ["POST", "PATCH"].includes(req.method())) {
        const body = req.postDataJSON();
        writes.push({ method: req.method(), body });
        const saved = { ...fixture, ...body, id: req.method() === "POST" ? 9100 + writes.length : 9001 };
        records = req.method() === "POST" ? [...records, saved] : records.map(row => row.id === 9001 ? saved : row);
        return json(saved);
      }
      return json([]);
    });
    await page.goto(`${origin}/hse/${module}`);
    const scenarios: [string, Record<string, string>, string][] = [
      ["WAH", { wahValidity: "2099-01-01" }, "All"],
      ["WL", { workLeaderValidity: "2099-02-01" }, "All"],
      ["RA", { receivingAuthorityValidity: "2099-03-01" }, "All"],
      ["SHOC", { shocValidity: "2099-04-01" }, "All"],
      ["multiple", { shocValidity: "2099-04-01", confinedSpaceValidity: "2099-05-01" }, "All"],
      ["blank", {}, "All"],
      ["plant-entry-single", { workLeaderValidity: "2099-01-01" }, "Plant Entry"],
      ["wah-single", { workLeaderValidity: "2099-01-01" }, "WAH"],
      ["confined-single", { workLeaderValidity: "2099-01-01" }, "Confined Space"],
    ];
    for (const [name, dates, specification] of scenarios) {
      await page.getByRole("button", { name: "Register manpower", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Full name", { exact: true }).fill(`Synthetic ${name}`);
      await dialog.getByLabel("NRIC", { exact: true }).fill(`TEST-ONLY-${name}`);
      await dialog.getByLabel("Phone number", { exact: true }).fill("TEST-ONLY");
      await dialog.getByLabel("Position", { exact: true }).fill("Test role");
      for (const key of keys) assert.equal(await dialog.locator(`#${key}`).count(), 1, `${key} remains available under Plant Entry`);
      // All formerly required all five certificates; verify that rule is gone.
      await dialog.getByRole("combobox").last().click();
      await page.getByRole("option", { name: specification, exact: true }).click();
      for (const [key, date] of Object.entries(dates)) await dialog.locator(`#${key}`).fill(date);
      const sent = page.waitForRequest(req => new URL(req.url()).pathname === apiPath && req.method() === "POST");
      await dialog.getByRole("button", { name: "Register", exact: true }).click();
      await sent;
      await dialog.waitFor({ state: "hidden" });
      const saved = writes.at(-1)!.body;
      assert.equal(saved.specification, ({ "All": "all", "Plant Entry": "plant_entry", "WAH": "wah", "Confined Space": "confined_space" } as Record<string, string>)[specification]);
      for (const key of keys) assert.equal(saved[key], dates[key] || null, `${name}: ${key}`);
    }
    await page.getByRole("tab", { name: "Manpower Register", exact: true }).click();
    const row = page.getByRole("row").filter({ hasText: "Synthetic historical worker" });
    assert.equal(await row.getByText("Not Provided", { exact: true }).count(), 3);
    assert.equal(await row.getByText("Missing", { exact: true }).count(), 5, "PIMS input handling is unchanged");
    assert.ok((await row.getByText("2020-01-01", { exact: true }).getAttribute("class"))?.includes("text-destructive"));
    assert.ok(!(await row.getByText("2099-01-01", { exact: true }).getAttribute("class"))?.includes("text-destructive"));
    for (const cell of await row.getByText("Not Provided", { exact: true }).all()) {
      assert.ok(!(await cell.getAttribute("class"))?.includes("text-destructive"));
      assert.equal(await cell.locator("..").evaluate(node => (node as unknown as { style: { background: string } }).style.background), "");
    }
    await row.getByTitle("Edit", { exact: true }).click();
    const edit = page.getByRole("dialog");
    assert.equal(await edit.locator("#workLeaderValidity").inputValue(), "2020-01-01");
    await edit.locator("#receivingAuthorityValidity").fill("2099-06-01");
    const patched = page.waitForRequest(req => req.method() === "PATCH" && req.url().endsWith(`${apiPath}/9001`));
    await edit.getByRole("button", { name: "Save changes", exact: true }).click();
    await patched;
    await edit.waitFor({ state: "hidden" });
    assert.equal(writes.at(-1)!.body.workLeaderValidity, "2020-01-01");
    assert.equal(writes.at(-1)!.body.wahValidity, "2099-01-01");
    assert.equal(writes.at(-1)!.body.receivingAuthorityValidity, "2099-06-01");
    // Clearing a saved date is allowed, including under All.
    await row.getByTitle("Edit", { exact: true }).click();
    await edit.getByRole("combobox").last().click();
    await page.getByRole("option", { name: "All", exact: true }).click();
    await edit.locator("#receivingAuthorityValidity").fill("");
    const cleared = page.waitForRequest(req => req.method() === "PATCH" && req.url().endsWith(`${apiPath}/9001`));
    await edit.getByRole("button", { name: "Save changes", exact: true }).click();
    await cleared;
    await edit.waitFor({ state: "hidden" });
    assert.equal(writes.at(-1)!.body.receivingAuthorityValidity, null);
    assert.equal(writes.at(-1)!.body.workLeaderValidity, "2020-01-01");
    assert.equal(writes.at(-1)!.body.wahValidity, "2099-01-01");
    await page.getByRole("tab", { name: "Dashboard", exact: true }).click();
    // Only the historical expired certificate is due; blanks never enter the alert list.
    const due = page.getByRole("table").filter({ has: page.getByRole("cell", { name: /^expires$/i }) });
    await due.waitFor();
    const dueRows = due.getByRole("row");
    assert.equal(await dueRows.count(), 2);
    assert.ok((await dueRows.nth(1).innerText()).includes("2020-01-01"));
    assert.ok((await dueRows.nth(1).innerText()).includes("Expired"));
    await page.getByRole("button", { name: "Break down by certificate (10)", exact: true }).click();
    const coverage = page.getByRole("table").filter({ has: page.getByRole("cell", { name: /^not provided$/i }) });
    await coverage.waitFor();
    const wah = coverage.getByRole("row").filter({ has: page.getByRole("cell", { name: "WAH", exact: true }) });
    const values = await wah.getByRole("cell").allTextContents();
    assert.deepEqual(values, ["WAH", "10", "2", "0", "0", "8"], "blank WAH dates are Not Provided; supplied valid dates count even under Plant Entry");
    assert.equal(writes.length, 11);
  } finally {
    await browser.close();
  }
});
