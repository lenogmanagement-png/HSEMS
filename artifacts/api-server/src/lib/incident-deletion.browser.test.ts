import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

test("incident UI: admin visibility, two cancellable confirmations, exact reference, network failure, deletion and refresh", async () => {
  const origin = "http://127.0.0.1:24459";
  const vite = spawn(process.execPath, [new URL("../../../data-app/node_modules/vite/bin/vite.js", import.meta.url).pathname, "--host", "127.0.0.1"], {
    cwd: new URL("../../../data-app/", import.meta.url), env: { ...process.env, PORT: "24459", BASE_PATH: "/", NODE_ENV: "development" }, stdio: "ignore",
  });
  let browser;
  try {
    for (let attempt = 0; ; attempt++) {
      try { if ((await fetch(origin)).ok) break; } catch { /* Vite starting. */ }
      if (attempt > 100) throw new Error("Isolated Vite server did not start");
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    browser = await chromium.launch({ executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox"] });
    const page = await browser.newPage();
    let role = "hse_super_admin";
    let deleted = false;
    let failNetwork = false;
    const deletes: unknown[] = [];
    const record = { id: 1, referenceNo: "TEST-UI-DELETE", incidentDate: "2026-10-01", incidentType: "near_miss", location: "Synthetic site", projectName: "Synthetic project", severity: "high", severityScore: 4, description: "Synthetic incident", injuries: "Synthetic injury", status: "open" };
    await page.route("**/api/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const json = (body: unknown) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
      if (path === "/api/auth/me") return json({ user: { id: 99, role, status: "approved", firstName: "Synthetic", lastName: "Admin", moduleAccess: ["hse"], moduleViewOnly: [] } });
      if (req.method() === "DELETE") {
        assert.equal(path, "/api/hse/incidents/1");
        deletes.push(req.postDataJSON());
        if (failNetwork) return route.abort("failed");
        deleted = true;
        return json({ id: 1, deleted: true });
      }
      if (path === "/api/hse/incidents") return json(deleted ? [] : [record]);
      return json([]);
    });
    await page.goto(`${origin}/hse/incidents`);
    const deleteAction = page.getByRole("button", { name: "Delete incident TEST-UI-DELETE", exact: true });
    await deleteAction.waitFor();
    const checkKpis = async (value: string) => {
      for (const label of ["Total Incidents", "High Severity", "With Injuries", "Near Miss", "Open", "Closed"]) {
        const tile = page.locator(".report-surface").filter({ has: page.locator("p").getByText(label, { exact: true }) });
        assert.equal(await tile.locator("p.font-display").innerText(), label === "Closed" ? "0" : value);
      }
    };
    await checkKpis("1");
    await deleteAction.click();
    const dialog = page.getByRole("dialog");
    await page.getByRole("heading", { name: "Delete Incident Record?", exact: true }).waitFor();
    for (const value of ["TEST-UI-DELETE", "2026-10-01", "Near Miss", "Synthetic project"]) assert.equal(await dialog.getByText(value, { exact: true }).count(), 1);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await dialog.count(), 0);
    assert.equal(deletes.length, 0);
    await deleteAction.click();
    await dialog.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("heading", { name: "Final Confirmation Required", exact: true }).waitFor();
    const finalDelete = dialog.getByRole("button", { name: "Delete Permanently", exact: true });
    assert.equal(await finalDelete.isDisabled(), true);
    const input = dialog.getByLabel("Type the exact incident reference number");
    for (const value of ["WRONG", "test-ui-delete", "TEST-UI-DELETE "]) {
      await input.fill(value);
      assert.equal(await finalDelete.isDisabled(), true);
    }
    await input.fill("TEST-UI-DELETE");
    assert.equal(await finalDelete.isEnabled(), true);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(deletes.length, 0);
    await deleteAction.click();
    await dialog.getByRole("button", { name: "Continue", exact: true }).click();
    assert.equal(await input.inputValue(), "");
    await input.fill("TEST-UI-DELETE");
    failNetwork = true;
    await finalDelete.click();
    await page.getByText("Unable to delete incident", { exact: true }).first().waitFor();
    assert.equal(deleted, false);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await deleteAction.waitFor();
    await deleteAction.click();
    await dialog.getByRole("button", { name: "Continue", exact: true }).click();
    await input.fill("TEST-UI-DELETE");
    failNetwork = false;
    await finalDelete.click();
    await page.getByText("No incidents recorded yet.", { exact: true }).waitFor();
    assert.equal(deleted, true);
    await checkKpis("0");
    assert.deepEqual(deletes, [{ referenceNo: "TEST-UI-DELETE", warningConfirmed: true }, { referenceNo: "TEST-UI-DELETE", warningConfirmed: true }]);
    await page.reload();
    await page.getByText("No incidents recorded yet.", { exact: true }).waitFor();
    assert.equal(await deleteAction.count(), 0);
    deleted = false;
    for (role of ["user", "hr_super_admin", "dc_super_admin", "developer"]) {
      await page.reload();
      await page.getByRole("cell", { name: "TEST-UI-DELETE", exact: true }).waitFor();
      assert.equal(await deleteAction.count(), 0);
    }
    role = "super_admin";
    await page.reload();
    await deleteAction.waitFor();
  } finally {
    await browser?.close();
    vite.kill("SIGTERM");
  }
});
