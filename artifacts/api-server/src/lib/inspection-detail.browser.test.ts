import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

// Browser-only synthetic fixtures. All API requests are intercepted; this test
// never connects to a database or writes real inspections/sessions/references.
test("inspection viewers preserve saved details, distinguish errors, retry and never write on open", async () => {
  const browser = await chromium.launch({
    executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/repl/tools/bin/chromium",
    headless: true, args: ["--no-sandbox"],
  });
  try {
    for (const category of ["ppe", "site"] as const) {
      for (const mode of ["saved", "empty", "partial", "401", "403", "500", "large"] as const) {
        if (category === "site" && mode === "large") continue;
        const page = await browser.newPage();
        const writes: string[] = [];
        const checklistRequests: string[] = [];
        let fail = /^\d/.test(mode);
        const record = {
          id: 9001, contractId: null, ctrNumber: null, inspectionDate: "2026-09-21",
          inspectionType: category === "ppe" ? "PPE Inspection" : "Site Inspection",
          inspectionTime: "09:15", refNo: `TEST-ONLY-${category}-${mode}`,
          ledBy: null, inspectedBy: "Synthetic inspector", preparedBy: "Synthetic preparer",
          location: "Synthetic location", area: "Synthetic area", subLocation: "Synthetic bay",
          workActivity: "Synthetic activity", finding: "Synthetic saved finding", result: "fail",
          correctiveActionImmediate: "Synthetic corrective action", correctiveActionDueDate: "2026-09-30",
          preventiveAction: "Synthetic preventive action", preventiveActionDueDate: "2026-10-01",
          caseStatus: "open", caseClosedAt: null, createdAt: "2026-09-21T00:00:00Z", updatedAt: "2026-09-21T00:00:00Z",
        };
        const answers = [
          { id: 9101, manpowerId: 9201, inspectionId: 9001, itemKey: "head.1", compliance: "no", remark: "Synthetic item remark", photoFileName: null },
          { id: 9102, manpowerId: 9201, inspectionId: 9001, itemKey: "head.2", compliance: "yes", remark: "Synthetic retired remark", photoFileName: null },
          { id: 9103, manpowerId: 9201, inspectionId: 9001, itemKey: "legacy.test", compliance: "na", remark: "Synthetic unknown-key remark", photoFileName: null },
        ];
        const large = Array.from({ length: 3 }, (_, person) => ({
          id: 9201 + person, inspectionId: 9001, name: `Synthetic worker ${person + 1}`,
          nric: `TEST-ONLY-${person}`, position: "Test role", sortOrder: person,
          items: Array.from({ length: 43 }, (_, index) => ({
            id: 10000 + person * 100 + index, manpowerId: 9201 + person,
            itemKey: index === 0 ? "head.1" : `legacy.synthetic.${index}`, compliance: ["yes", "no", "na"][index % 3],
            remark: `Synthetic large answer ${person}-${index}`, photoFileName: null,
          })),
        }));
        const saved = category === "ppe" ? mode === "large" ? large : [{ id: 9201, inspectionId: 9001, name: "Synthetic worker", nric: "TEST-ONLY", position: "Test role", sortOrder: 0, items: answers }]
          : { items: answers, findings: [{ id: 9301, inspectionId: 9001, sortOrder: 0, finding: "Synthetic detailed finding", correctiveAction: "Synthetic detailed correction", status: "open", issuedBy: "Synthetic issuer", actionParty: "Synthetic owner", location: "Synthetic finding location", findingDate: "2026-09-21", photos: [] }] };
        const empty = category === "ppe" ? [] : { items: [], findings: [] };
        const partial = category === "ppe" ? [{ id: 9201, inspectionId: 9001, name: "Synthetic worker", nric: "TEST-ONLY", position: null, sortOrder: 0, items: [] }]
          : { items: [], findings: (saved as { findings: unknown[] }).findings };
        await page.route("**/api/**", async route => {
          const req = route.request();
          const path = new URL(req.url()).pathname;
          if (req.method() !== "GET") writes.push(`${req.method()} ${path}`);
          const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
          if (path === "/api/auth/me") return json({ user: { id: 999, firstName: "Synthetic", lastName: "Viewer", role: mode === "large" ? "super_admin" : "user", status: "approved", companyType: "lenog", department: "Operation", moduleAccess: ["hse"], moduleViewOnly: mode === "large" ? [] : ["hse"] } });
          if (path === "/api/hse/inspections") return json([record]);
          if (path === `/api/hse/inspections/9001/${category}`) {
            checklistRequests.push(path);
            if (fail) return json({ error: `Synthetic ${mode} failure` }, Number(mode));
            return json(mode === "empty" ? empty : mode === "partial" ? partial : saved);
          }
          return json([]);
        });
        await page.goto("http://127.0.0.1:24452/hse/inspections");
        await page.getByTitle(category === "ppe" ? "View PPE checklist" : "View site inspection", { exact: true }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByLabel("Saved inspection details").waitFor();
        const text = await dialog.innerText();
        for (const expected of [record.refNo, record.inspectionDate, record.inspectedBy, record.location, record.area, record.finding, record.correctiveActionImmediate, record.result]) assert.ok(text.includes(expected), `${category}/${mode}: ${expected}`);
        assert.equal(await dialog.getByTitle("Edit reference number").count(), 0);
        assert.equal(await dialog.locator("input, textarea, select").count(), 0);
        if (fail) {
          await dialog.getByRole("alert").waitFor();
          assert.ok((await dialog.innerText()).includes(`Synthetic ${mode} failure`));
          assert.ok(!(await dialog.innerText()).includes("No checklist responses were returned"));
          fail = false;
          await dialog.getByRole("button", { name: "Retry checklist" }).click();
          await dialog.getByText("Synthetic item remark", { exact: true }).waitFor();
        } else if (mode === "empty") {
          await dialog.getByText(/No checklist responses were returned/).waitFor();
          assert.equal(await dialog.getByRole("button", { name: "Generate Report" }).count(), 0);
        } else if (mode === "partial") {
          await dialog.getByText(category === "ppe" ? /no checklist responses returned/ : "Synthetic detailed finding", { exact: category !== "ppe" }).waitFor();
          assert.ok(!(await dialog.innerText()).includes("fully compliant"));
        } else if (mode === "large") {
          await dialog.getByText("Synthetic large answer 2-42", { exact: true }).waitFor();
          await dialog.getByText("3 personnel · 129 saved checklist responses", { exact: true }).waitFor();
          assert.equal(await dialog.locator("[data-checklist-person]").count(), 3);
          assert.equal(await dialog.locator("[data-checklist-answer]").count(), 129);
          for (const person of large) {
            assert.equal(await dialog.locator(`[data-checklist-person="${person.id}"] [data-checklist-answer]`).count(), 43);
          }
        } else {
          await dialog.getByText("Synthetic item remark", { exact: true }).waitFor();
          await dialog.getByText("Synthetic unknown-key remark", { exact: true }).waitFor();
          if (category === "ppe") await dialog.getByText(/Is the safety helmet tamper with chemical paint/).waitFor();
          else await dialog.getByText("Synthetic detailed correction", { exact: true }).waitFor();
          assert.equal(await dialog.getByRole("button", { name: "Generate Report" }).count(), 1);
        }
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await page.getByTitle(category === "ppe" ? "View PPE checklist" : "View site inspection", { exact: true }).click();
        await page.getByRole("dialog").getByLabel("Saved inspection details").waitFor();
        assert.ok(checklistRequests.length >= 1);
        assert.deepEqual(writes, [], `${category}/${mode}: opening/reopening must only read`);
        await page.close();
      }
    }
  } finally { await browser.close(); }
});
