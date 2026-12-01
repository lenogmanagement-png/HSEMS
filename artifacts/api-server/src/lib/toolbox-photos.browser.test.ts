import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
test("evidence previews survive reload/relogin/reopen and print includes photos or a clear missing message", async () => {
  const browser = await chromium.launch({ executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox"] });
  const origin = process.env.TOOLBOX_BROWSER_URL || "http://127.0.0.1:24452";
  const meeting = { id: 9001, meetingDate: "2026-11-30", meetingTime: "07:00", location: "Synthetic", subLocation: null,
    title: "Photo persistence test", topics: ["Synthetic photo test"], ledBy: "Tester", wlWs: null, checklist: [], otherTopics: null,
    attendanceToken: "synthetic-only", attendanceOpen: true, refNo: "TEST-PHOTOS", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), attendees: [], photos: [] as any[] };
  let signedIn = true;
  try {
    const page = await browser.newPage();
    await page.route("**/api/**", async route => {
      const url = new URL(route.request().url());
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (url.pathname === "/api/auth/me") return json({ user: signedIn ? { id: 999, firstName: "Test", lastName: "Admin", role: "super_admin", status: "approved", moduleAccess: ["hse"], moduleViewOnly: [] } : null });
      if (url.pathname === "/api/hse/toolbox") return json([meeting]);
      if (url.pathname === "/api/hse/toolbox/9001/photos") {
        const count = (route.request().postDataBuffer()!.toString("latin1").match(/filename=/g) || []).length;
        for (let i=0;i<count;i++) meeting.photos.push({ id: meeting.photos.length + 1, meetingId: 9001, originalName: `test-${meeting.photos.length+1}.png` });
        return json(meeting.photos, 201);
      }
      if (/\/photos\/\d+\/file$/.test(url.pathname)) {
        if (url.pathname.includes("/photos/3/")) return json({error:"Original file missing"},404);
        return route.fulfill({ contentType: "image/png", body: png });
      }
      return json([]);
    });
    const reopen = async () => {
      await page.goto(`${origin}/hse/toolbox`, { waitUntil: "domcontentloaded" });
      await page.getByText("Synthetic photo test", {exact:true}).first().click();
      await page.getByRole("dialog").getByText(/Photographic evidence/).waitFor();
    };
    const checkPhotos = async (count: number) => {
      const images = page.getByRole("dialog").locator('img[alt^="test-"]');
      await page.waitForFunction(`document.querySelectorAll('[role="dialog"] img[alt^="test-"]').length === ${count} && [...document.querySelectorAll('[role="dialog"] img[alt^="test-"]')].every(img => img.complete && img.naturalWidth > 0)`);
      assert.equal(await images.count(),count);
    };
    await reopen();
    await page.getByRole("dialog").locator('input[type="file"]').setInputFiles({ name: "one.png", mimeType: "image/png", buffer: png });
    await checkPhotos(1);
    await page.getByRole("dialog").locator('input[type="file"]').setInputFiles([{name:"two.png",mimeType:"image/png",buffer:png},{name:"three.png",mimeType:"image/png",buffer:png}]);
    await checkPhotos(2);
    await page.getByRole("dialog").getByText(/Photograph unavailable/).waitFor();
    assert.equal(await page.getByRole("button",{name:/Maximum 3 photos/}).isDisabled(),true);
    await reopen(); await checkPhotos(2);
    signedIn = false;
    await page.reload({waitUntil:"domcontentloaded"});
    signedIn = true;
    await reopen(); await checkPhotos(2);
    await page.evaluate("window.testPrinted=false; window.print=()=>{window.testPrinted=true;}");
    await page.getByRole("button",{name:"Generate Report"}).click();
    await page.waitForFunction("window.testPrinted === true");
    const report = page.locator(".toolbox-meeting-print-area");
    assert.equal(await report.locator('img[alt^="test-"]').count(),2);
    assert.match(await report.innerText(),/Photograph unavailable/);
  } finally { await browser.close(); }
});
