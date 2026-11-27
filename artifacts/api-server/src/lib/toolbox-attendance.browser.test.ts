import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";
import {
  MANPOWER_TYPES,
  MANPOWER_TYPE_LABELS,
} from "@workspace/db/toolbox-categories";

// Synthetic API fixtures: this suite checks UI behavior without production writes.
test("mobile category cards require one choice, wrap labels, submit all six values and render administrator reports", async () => {
  const browser = await chromium.launch({
    executablePath:
      process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
      "/repl/tools/bin/chromium",
    headless: true,
    args: ["--no-sandbox"],
  });
  const origin = process.env.TOOLBOX_BROWSER_URL || "http://127.0.0.1:24452";
  const meeting = {
    id: 9001,
    meetingDate: "2026-11-13",
    meetingTime: "07:00",
    location: "Test location",
    subLocation: null,
    title: "Daily Attendance Form / TBM",
    topics: ["Synthetic toolbox briefing"],
    ledBy: "Test leader",
    wlWs: null,
    checklist: [],
    otherTopics: null,
    attendanceToken: "synthetic-token",
    attendanceOpen: true,
    refNo: "TEST-TBM-9001",
    createdAt: "2026-11-13T00:00:00Z",
    updatedAt: "2026-11-13T00:00:00Z",
    photos: [],
    attendees: MANPOWER_TYPES.map((manpowerType, index) => ({
      id: index + 1,
      meetingId: 9001,
      name: `Test attendee ${index}`,
      nric: `TEST-${index}`,
      position: "Tester",
      company: "Synthetic",
      manpowerType,
      registeredAt: "2026-11-13T07:00:00Z",
    })),
  };
  try {
    for (const width of [320, 375, 390, 412]) {
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      const page = await context.newPage();
      const submitted: string[] = [];
      await page.route("**/api/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        const json = (body: unknown) =>
          route.fulfill({
            contentType: "application/json",
            body: JSON.stringify(body),
          });
        if (path.endsWith("/attend")) {
          const body = route.request().postDataJSON();
          submitted.push(body.manpowerType);
          return json({ ok: true, name: body.name });
        }
        if (path.startsWith("/api/public/toolbox/")) return json(meeting);
        return json([]);
      });
      for (const value of MANPOWER_TYPES) {
        // The UI waits below verify readiness without waiting for external font downloads.
        await page.goto(`${origin}/toolbox-attendance/synthetic-token`, {
          waitUntil: "domcontentloaded",
        });
        await page.getByRole("group", { name: "Attendee Category" }).waitFor();
        assert.equal(await page.getByRole("radio").count(), 6);
        assert.equal(
          await page.getByRole("radio", { checked: true }).count(),
          0,
        );
        const inputs = page.locator("input:not([type=radio])");
        await inputs.nth(0).fill("Synthetic attendee");
        await inputs.nth(1).fill("TEST-NRIC");
        const submit = page.getByRole("button", { name: "Sign in to meeting" });
        assert.equal(await submit.isDisabled(), true);
        const cards = page.locator("fieldset label");
        const boxes = await cards.evaluateAll((labels) =>
          labels.map((el) => {
            const box = el.getBoundingClientRect();
            const text = el.querySelector("span span")!;
            return {
              x: box.x,
              y: box.y,
              width: box.width,
              height: box.height,
              clipped:
                text.scrollWidth > text.clientWidth ||
                text.scrollHeight > text.clientHeight,
            };
          }),
        );
        assert.equal(new Set(boxes.map((b) => b.x)).size, 2);
        assert.equal(new Set(boxes.map((b) => b.y)).size, 3);
        assert.ok(boxes.every((b) => b.height >= 44 && !b.clipped));
        assert.equal(
          await page.evaluate(
            "document.documentElement.scrollWidth > innerWidth",
          ),
          false,
        );
        // Click labels to exercise the same touch targets as a phone user.
        await page
          .getByText(MANPOWER_TYPE_LABELS[value], { exact: true })
          .click();
        assert.equal(
          await page.getByRole("radio", { checked: true }).count(),
          1,
        );
        assert.equal(
          await page
            .getByRole("radio", {
              name: MANPOWER_TYPE_LABELS[value],
              exact: true,
            })
            .isChecked(),
          true,
        );
        const selectedCard = page.locator(`input[value="${value}"] + span`);
        assert.equal(await selectedCard.locator("svg").isVisible(), true);
        assert.match(
          (await selectedCard.getAttribute("class")) || "",
          /border-emerald-500/,
        );
        // Switch category and return: no second selection may remain checked.
        const other = value === "visitor" ? "client" : "visitor";
        await page
          .getByText(MANPOWER_TYPE_LABELS[other], { exact: true })
          .click();
        await page
          .getByText(MANPOWER_TYPE_LABELS[value], { exact: true })
          .click();
        assert.equal(
          await page.getByRole("radio", { checked: true }).count(),
          1,
        );
        assert.equal(await submit.isEnabled(), true);
        await submit.click();
        await page
          .getByText("Thank you, Synthetic attendee", { exact: true })
          .waitFor();
      }
      assert.deepEqual(submitted, [...MANPOWER_TYPES]);
      await context.close();
    }
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
    });
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const json = (body: unknown) =>
        route.fulfill({
          contentType: "application/json",
          body: JSON.stringify(body),
        });
      if (path === "/api/auth/me")
        return json({
          user: {
            id: 999,
            firstName: "Synthetic",
            lastName: "Admin",
            role: "super_admin",
            status: "approved",
            companyType: "lenog",
            department: "Operation",
            moduleAccess: ["hse"],
            moduleViewOnly: [],
          },
        });
      if (path === "/api/hse/toolbox") return json([meeting]);
      return json([]);
    });
    await page.goto(`${origin}/hse/toolbox`, { waitUntil: "domcontentloaded" });
    await page
      .getByText("Synthetic toolbox briefing", { exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Signed in (6)", { exact: true }).waitFor();
    for (const value of MANPOWER_TYPES) {
      assert.equal(
        await dialog
          .getByLabel(`Attendee Category: ${MANPOWER_TYPE_LABELS[value]}`, {
            exact: true,
          })
          .count(),
        1,
      );
    }
    const stats = dialog.getByRole("definition");
    assert.equal(await stats.count(), 6);
    assert.deepEqual(await stats.allTextContents(), [
      "1",
      "1",
      "1",
      "1",
      "1",
      "1",
    ]);
    const report = page.locator(".toolbox-meeting-print-area");
    assert.match(await report.innerText(), /Attendee Category/);
    for (const label of Object.values(MANPOWER_TYPE_LABELS))
      assert.ok((await report.innerText()).includes(label));
    // Generate Report uses the existing browser print/PDF export path.
    await page.evaluate(
      "window.testPrinted = false; window.print = () => { window.testPrinted = true; }",
    );
    await dialog.getByRole("button", { name: "Generate Report" }).click();
    await page.waitForFunction("window.testPrinted === true");
    await page.close();
  } finally {
    await browser.close();
  }
});
