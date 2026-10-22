import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

test("PPE wizard defaults, six reversed questions, evidence, three-person save, viewing/report and legacy preservation", async () => {
  const keys = ["head.9", "eye_face.8", "foot.9", "hands.4", "body.6", "other.15"];
  const browser = await chromium.launch({ executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    type Item = { itemKey: string; compliance: string; remark: string | null; id?: number; evaluationVersion?: number | null };
    type Person = { name: string; nric: string; items: Item[]; id?: number };
    let savedPeople: Person[] = [];
    let payload: { manpower: Person[]; submissionId?: string } | undefined;
    const attempts: string[] = [];
    let committedCreations = 0;
    let legacy = false;
    const writes: string[] = [];
    const record = { id: 9100, inspectionDate: "2026-10-22", inspectionType: "PPE Inspection", refNo: "TEST-ONLY-PPE-EVALUATION", inspectedBy: "Synthetic inspector", finding: "2 non-compliances out of 129 items checked across 3 personnel.", result: "fail", location: "Synthetic location", caseStatus: "open" };
    await page.route("**/api/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() !== "GET") writes.push(`${req.method()} ${path}`);
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (path === "/api/auth/me") return json({ user: { id: 999, role: "super_admin", status: "approved", firstName: "Synthetic", lastName: "Tester", moduleAccess: ["hse"], moduleViewOnly: [] } });
      if (path === "/api/hse/inspections/ppe" && req.method() === "POST") {
        payload = req.postDataJSON();
        attempts.push(JSON.stringify(payload));
        if (attempts.length === 1) return json({ code: "PPE_SCHEMA_NOT_READY", error: "PPE database setup is incomplete. Retry after migration." }, 503);
        if (!savedPeople.length) {
          committedCreations++;
          savedPeople = payload!.manpower.map((person, p) => ({ ...person, id: 9300 + p,
            items: person.items.map((item, i) => ({ ...item, id: 10000 + p * 100 + i, evaluationVersion: 2 })),
          }));
        }
        if (attempts.length === 2) return route.abort("failed"); // Commit succeeded; HTTP response lost.
        return json({ ...record, manpower: savedPeople }, 201);
      }
      if (/\/ppe-items\/\d+\/photo$/.test(path)) return json({});
      if (path === "/api/hse/inspections") return json(savedPeople.length ? [record] : []);
      if (path === "/api/hse/inspections/9100/ppe") return json(legacy
        ? [{ id: 9300, name: "Synthetic legacy worker", nric: "TEST-ONLY", items: keys.map((itemKey, i) => ({ id: 10000 + i, itemKey, compliance: "no", evaluationVersion: null, remark: "Saved legacy remark" })) }]
        : savedPeople);
      return json([]);
    });
    await page.goto("http://127.0.0.1:24452/hse/inspections");
    await page.getByRole("button", { name: "Record inspection", exact: true }).click();
    await page.getByRole("button", { name: /PPE Inspection/ }).click();
    await page.getByLabel("Date", { exact: true }).fill("2026-10-22");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const defaults = async () => {
      assert.equal(await dialog.locator("[data-ppe-item]").count(), 43);
      for (const row of await dialog.locator("[data-ppe-item]").all()) {
        const key = await row.getAttribute("data-ppe-item");
        assert.equal(await row.getByRole("combobox").innerText(), keys.includes(key!) ? "No" : "Yes");
      }
    };
    const select = async (key: string, answer: "Yes" | "No" | "N/A") => {
      await dialog.locator(`[data-ppe-item="${key}"]`).getByRole("combobox").click();
      await page.getByRole("option", { name: answer, exact: true }).click();
      await dialog.locator(`[data-ppe-item="${key}"]`).getByRole("combobox").getByText(answer, { exact: true }).waitFor();
    };
    await page.getByLabel("Full name").fill("Synthetic first worker");
    await page.getByLabel("NRIC", { exact: true }).fill("TEST-ONLY-1");
    await defaults();
    for (const key of keys) {
      const row = dialog.locator(`[data-ppe-item="${key}"]`);
      assert.equal(await row.locator('input[type="file"]').count(), 0);
      assert.equal(await row.getByPlaceholder("Remark").getAttribute("required"), null);
      await select(key, "Yes");
      assert.equal(await row.getByPlaceholder("Remark").getAttribute("required"), "");
      assert.equal(await row.getByPlaceholder("Remark").getAttribute("aria-invalid"), "true");
      await row.getByRole("alert").getByText("Remark is required for a non-compliant PPE response.", { exact: true }).waitFor();
      // Both completion and navigation must validate, even with whitespace.
      for (const value of ["", "  \t"]) {
        await row.getByPlaceholder("Remark").fill(value);
        await dialog.getByRole("button", { name: "Complete form" }).click();
        await dialog.getByRole("button", { name: "Next manpower" }).click();
        assert.equal(await page.getByLabel("Full name").inputValue(), "Synthetic first worker");
        assert.equal(writes.length, 0, `${key}: invalid remarks must never send a save request`);
      }
      await row.getByPlaceholder("Remark").fill(`Synthetic corrective remark ${key}`);
      assert.equal(await row.getByPlaceholder("Remark").getAttribute("aria-invalid"), "false");
      assert.equal(await row.getByRole("alert").count(), 0);
      assert.equal(await row.locator('input[type="file"]').count(), 1);
      await dialog.getByText("1 non-compliance recorded — a snapshot can be attached to each.", { exact: true }).waitFor();
      await select(key, "N/A");
      assert.equal(await row.locator('input[type="file"]').count(), 0);
      await select(key, "No");
      assert.equal(await row.getByPlaceholder("Remark").getAttribute("required"), null);
      await dialog.getByText("No non-compliance recorded for this person.", { exact: true }).waitFor();
      assert.equal(await row.getByPlaceholder("Remark").inputValue(), `Synthetic corrective remark ${key}`);
    }
    // Normal questions across several sections stay Yes-pass/No-fail, with
    // mandatory remarks on their failing No responses.
    for (const key of ["head.5", "eye_face.5", "foot.5", "hands.1", "body.1", "other.1"]) {
      const row = dialog.locator(`[data-ppe-item="${key}"]`);
      assert.equal(await row.getByRole("combobox").innerText(), "Yes");
      assert.equal(await row.getByPlaceholder("Remark").getAttribute("required"), null);
      await select(key, "No");
      assert.equal(await row.locator('input[type="file"]').count(), 1);
      assert.equal(await row.getByPlaceholder("Remark").getAttribute("aria-invalid"), "true");
      await row.getByRole("alert").getByText("Remark is required for a non-compliant PPE response.", { exact: true }).waitFor();
      await dialog.getByRole("button", { name: "Complete form" }).click();
      await dialog.getByRole("button", { name: "Next manpower" }).click();
      assert.equal(writes.length, 0, `${key}: normal No without remark must not save`);
      await row.getByPlaceholder("Remark").fill(`Normal correction ${key}`);
      assert.equal(await row.getByPlaceholder("Remark").getAttribute("aria-invalid"), "false");
      await select(key, "Yes");
      assert.equal(await row.getByPlaceholder("Remark").getAttribute("required"), null);
    }
    await select("head.9", "Yes");
    await dialog.locator('[data-ppe-item="head.9"] input[type="file"]').setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: Buffer.from("synthetic test evidence") });
    // Changing back to compliant clears stale evidence, while retaining remarks.
    await select("head.9", "No");
    await select("head.9", "Yes");
    assert.equal(await dialog.getByText(/synthetic.png/).count(), 0);
    await dialog.locator('[data-ppe-item="head.9"] input[type="file"]').setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: Buffer.from("synthetic test evidence") });
    await dialog.getByRole("button", { name: "Next manpower" }).click();
    await defaults();
    await page.getByLabel("Full name").fill("Synthetic second worker");
    await page.getByLabel("NRIC", { exact: true }).fill("TEST-ONLY-2");
    await select("body.6", "Yes");
    await dialog.getByRole("button", { name: "Complete form" }).click();
    assert.equal(writes.length, 0, "a later worker's missing remark blocks the whole inspection");
    await dialog.locator('[data-ppe-item="body.6"]').getByPlaceholder("Remark").fill("Synthetic replacement action");
    await dialog.getByRole("button", { name: "Next manpower" }).click();
    await defaults();
    await page.getByLabel("Full name").fill("Synthetic third worker");
    await page.getByLabel("NRIC", { exact: true }).fill("TEST-ONLY-3");
    await dialog.getByRole("button", { name: "Complete form" }).click();
    await page.getByText(/PPE database setup is incomplete\. Retry after migration\./).waitFor();
    assert.equal(await page.getByLabel("Full name").inputValue(), "Synthetic third worker");
    assert.equal(await page.getByLabel("NRIC", { exact: true }).inputValue(), "TEST-ONLY-3");
    assert.equal(savedPeople.length, 0);
    await dialog.getByRole("button", { name: "Complete form" }).click();
    await page.getByText(/Failed to fetch.*answers and remarks have been retained/).waitFor();
    assert.equal(await dialog.isVisible(), true);
    await dialog.getByRole("button", { name: "Complete form" }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(attempts.length, 3);
    assert.equal(new Set(attempts).size, 1, "answers, remarks and submission UUID must be identical across retries");
    assert.match(payload!.submissionId!, /^[0-9a-f-]{36}$/);
    assert.equal(committedCreations, 1);
    assert.equal(payload!.manpower.length, 3);
    assert.equal(payload!.manpower.flatMap(person => person.items).length, 129);
    assert.equal(payload!.manpower[0].items.find(item => item.itemKey === "head.9")!.compliance, "yes");
    assert.equal(payload!.manpower[1].items.find(item => item.itemKey === "body.6")!.remark, "Synthetic replacement action");
    assert.equal(writes.filter(value => value.includes("/photo")).length, 1);
    const writesBeforeView = writes.length;
    await page.getByTitle("Edit inspection", { exact: true }).click();
    assert.equal(await page.getByLabel("Finding", { exact: true }).getAttribute("readonly"), "");
    assert.equal(await dialog.getByRole("combobox").last().isDisabled(), true);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.getByTitle("View PPE checklist", { exact: true }).click();
    await dialog.getByText("3 personnel · 129 saved checklist responses", { exact: true }).waitFor();
    const firstHead = dialog.locator('[data-checklist-person="9300"] [data-checklist-answer]').filter({ hasText: "Head protection needed for replacement" });
    assert.equal(await firstHead.locator("span.text-destructive").innerText(), "Yes");
    assert.ok((await firstHead.innerText()).includes("Synthetic corrective remark head.9"));
    assert.equal(await firstHead.locator("span.truncate").count(), 0, "saved remarks must be fully visible");
    const thirdHead = dialog.locator('[data-checklist-person="9302"] [data-checklist-answer]').filter({ hasText: "Head protection needed for replacement" });
    assert.equal(await thirdHead.locator("span.text-emerald-700").innerText(), "No");
    assert.ok((await dialog.locator('[data-checklist-person="9302"]').innerText()).includes("fully compliant"));
    // Existing printable document preserves literal answers/remarks, not an inverted stored response.
    const printRows = page.locator(".ppe-inspection-print-area tr").filter({ hasText: "Head protection needed for replacement" });
    assert.equal(await printRows.count(), 3);
    assert.equal(await printRows.nth(0).locator("td").nth(2).textContent(), "✓");
    assert.ok((await printRows.nth(0).textContent())!.includes("Synthetic corrective remark head.9"));
    assert.equal(await printRows.nth(2).locator("td").nth(3).textContent(), "✓");
    assert.equal(writes.length, writesBeforeView);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    legacy = true;
    await page.reload();
    await page.getByTitle("View PPE checklist", { exact: true }).click();
    await dialog.getByText("6 non-compliances", { exact: false }).waitFor();
    assert.equal(await dialog.locator("[data-checklist-answer] span.text-destructive").count(), 6);
    assert.equal(writes.length, writesBeforeView, "viewing historical rows must never rewrite their answers or results");
  } finally { await browser.close(); }
});
