import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

// Uses the development frontend with intercepted public API responses only.
// No database, sessions, real credentials or identity provider are used.
test("login distinguishes unavailable configuration from disabled SSO and can retry", { timeout: 60_000 }, async () => {
  const browser = await chromium.launch({
    executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/repl/tools/bin/chromium",
    headless: true,
    args: ["--no-sandbox"],
  });
  try {
    for (const scenario of ["unavailable", "invalid", "disabled", "enabled"]) {
      const context = await browser.newContext();
      let recovered = false;
      await context.route("**/api/**", async route => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === "/api/auth/me") {
          await route.fulfill({ status: 401, json: { error: "Not authenticated" } });
        } else if (pathname === "/api/auth/sso/config") {
          if (scenario === "unavailable" && !recovered) {
            await route.fulfill({ status: 500, contentType: "text/plain", body: "" });
          } else if (scenario === "invalid" && !recovered) {
            await route.fulfill({ status: 200, contentType: "text/html", body: "<html></html>" });
          } else {
            await route.fulfill({ json: { enabled: scenario !== "disabled", portalUrl: null } });
          }
        } else {
          await route.fulfill({ json: { enabled: false } });
        }
      });
      const page = await context.newPage();
      await page.goto("http://127.0.0.1:24452/login");
      if (scenario === "unavailable" || scenario === "invalid") {
        await page.getByRole("alert").filter({ hasText: "Unable to check Lenog sign-in" }).waitFor();
        assert.equal(await page.getByText("Lenog sign-in isn't configured", { exact: false }).count(), 0);
        recovered = true;
        await page.getByRole("button", { name: "Try again", exact: true }).click();
        await page.getByRole("button", { name: "Sign in with Lenog", exact: true }).waitFor();
      } else if (scenario === "disabled") {
        await page.getByText("Lenog sign-in isn't configured", { exact: false }).waitFor();
        assert.equal(await page.getByRole("button", { name: "Sign in with Lenog", exact: true }).count(), 0);
      } else {
        await page.getByRole("button", { name: "Sign in with Lenog", exact: true }).waitFor();
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
});
