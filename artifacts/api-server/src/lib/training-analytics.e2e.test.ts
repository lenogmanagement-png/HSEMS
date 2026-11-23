import type { TrainingSession } from "@workspace/db/hse-training";
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { chromium } from "playwright-core";
import * as XLSX from "xlsx";
import { PDFDocument } from "pdf-lib";
import type { TrainingAnalytics } from "@workspace/db/hse-training-analytics";

test(
  "analytics: isolated PostgreSQL, authorization, source integration, exports and responsive dashboard",
  { timeout: 240_000 },
  async (t) => {
    const root = path.resolve(import.meta.dirname, "../../../..");
    const directory = mkdtempSync(path.join(tmpdir(), "training-analytics-"));
    const pgData = path.join(directory, "postgres");
    let started = false,
      pool: pg.Pool | undefined,
      runtimePool: pg.Pool | undefined;
    let server: ReturnType<import("express").Express["listen"]> | undefined;
    let vite: ChildProcess | undefined,
      browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      execFileSync(
        "initdb",
        ["-D", pgData, "-U", "analytics_test", "--auth=trust", "--no-locale"],
        { stdio: "pipe" },
      );
      execFileSync(
        "pg_ctl",
        [
          "-D",
          pgData,
          "-l",
          path.join(directory, "postgres.log"),
          "-o",
          `-k ${directory} -p 55473 -c listen_addresses=''`,
          "-w",
          "start",
        ],
        { stdio: "pipe" },
      );
      started = true;
      const url = new URL(
        "postgresql://analytics_test@127.0.0.1:55473/postgres",
      );
      url.searchParams.set("host", directory);
      process.env.APP_DATABASE_URL = url.href;
      process.env.DATABASE_URL = url.href;
      process.env.PREVIEW_OPEN_ACCESS = "false";
      process.env.HSE_PUBLIC_APP_URL = "https://hse.example.test";
      execFileSync(
        "pnpm",
        ["--filter", "@workspace/db", "exec", "drizzle-kit", "push", "--force"],
        { cwd: root, env: process.env, stdio: "pipe" },
      );
      pool = new pg.Pool({ connectionString: url.href });
      // Apply only to the newly created test cluster. Never read or modify the workspace database.
      await pool.query(
        readFileSync(
          path.join(root, "lib/db/migrations/011_hse_training.sql"),
          "utf8",
        ),
      );
      await pool.query(
        readFileSync(
          path.join(
            root,
            "lib/db/migrations/012_hse_training_qr_attendance.sql",
          ),
          "utf8",
        ),
      );
      await pool.query(`INSERT INTO users(id,first_name,last_name,email,password_hash,phone,company_type,department,status,role,module_access,module_view_only)
      VALUES (1,'Synthetic','HSE','analytics-admin@example.test','!SSO','','lenog','Operation','approved','hse_super_admin','{hse}','{}'),
      (2,'Synthetic','Reader','analytics-reader@example.test','!SSO','','lenog','Operation','approved','user','{hse}','{hse}'),
      (3,'Synthetic','Denied','analytics-denied@example.test','!SSO','','lenog','Finance','approved','user','{}','{}'),
      (4,'Synthetic','Pending','analytics-pending@example.test','!SSO','','lenog','Operation','pending','super_admin','{hse}','{}');
      INSERT INTO sessions(token,user_id,expires_at) SELECT 'analytics-test-'||id,id,now()+interval '1 hour' FROM users;
      INSERT INTO hse_awareness_programs(program_date, program_title) VALUES ('2026-01-01','SYNTHETIC-UNCHANGED');`);
      const before = (
        await pool.query(
          "SELECT to_jsonb(t) AS row FROM hse_awareness_programs t",
        )
      ).rows;
      const app = (await import("../app")).default;
      runtimePool = (await import("@workspace/db")).pool;
      server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const request = (
        suffix = "",
        user: number | null = 1,
        method = "GET",
        body?: unknown,
      ) =>
        fetch(`${origin}/api/hse/training${suffix}`, {
          method,
          headers: {
            "content-type": "application/json",
            ...(user ? { cookie: `session=analytics-test-${user}` } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      const get = async (query = "year=2026") => {
        const response = await request(`/analytics?${query}`);
        assert.equal(response.status, 200, await response.clone().text());
        return (await response.json()) as TrainingAnalytics;
      };
      let january: TrainingSession,
        february: TrainingSession,
        rescheduled: TrainingSession;
      await t.test(
        "existing register and planner provide single source without duplicate records",
        async () => {
          const fixture = {
            title: "Synthetic Fire Awareness",
            category: "HSE Awareness",
            trainingDate: "2026-01-10",
            startTime: "09:00",
            endTime: "10:30",
            venue: "Synthetic room",
            projectDepartment: "Project A",
            plannedParticipants: 100,
            status: "Completed",
          };
          const create = async (patch: object) => {
            const r = await request("", 1, "POST", { ...fixture, ...patch });
            assert.equal(r.status, 201, await r.clone().text());
            return (await r.json()) as TrainingSession;
          };
          january = await create({});
          february = await create({
            title: "Synthetic Competency",
            category: "Competency Training",
            trainingDate: "2026-02-10",
            projectDepartment: "Project B",
            endTime: "11:00",
          });
          rescheduled = await create({
            title: "Synthetic rescheduled",
            trainingDate: "2026-01-01",
            status: "Scheduled",
          });
          const changed = await request(`/${rescheduled.id}`, 1, "PATCH", {
            ...fixture,
            title: "Synthetic rescheduled",
            trainingDate: "2026-12-20",
            status: "Scheduled",
            version: rescheduled.version,
          });
          assert.equal(changed.status, 200);
          rescheduled = (await changed.json()) as TrainingSession;
          await create({
            title: "Synthetic cancelled",
            status: "Cancelled",
          });
          const archived = await create({ title: "Synthetic archived" });
          assert.equal(
            (
              await request(`/${archived.id}/archive`, 1, "PATCH", {
                version: archived.version,
                archived: true,
                confirmation: archived.referenceNo,
              })
            ).status,
            200,
          );
          assert.equal(
            ((await (await request("?year=2026")).json()) as TrainingSession[])
              .length,
            4,
          );
          assert.equal(
            (
              (await (
                await request("/calendar?year=2026&month=12")
              ).json()) as TrainingSession[]
            )[0].id,
            rescheduled.id,
          );
        },
      );
      await t.test(
        "QR and manual attendance update analytics; duplicate rejected, no sensitive response data",
        async () => {
          const participant = {
            name: "Synthetic Confidential Participant",
            identification: "SECRET1234",
            company: "Synthetic",
            participantType: "External Participant",
          };
          assert.equal(
            (
              await request(`/${january.id}/attendance`, 1, "POST", {
                participant,
              })
            ).status,
            201,
          );
          const regResponse = await request(
            `/${february.id}/attendance/qr`,
            1,
            "POST",
          );
          assert.equal(
            regResponse.status,
            200,
            await regResponse.clone().text(),
          );
          const reg = await regResponse.json();
          // Existing QR lifecycle endpoint below uses the same flow as attendance dialog.
          const token = (
            await pool!.query(
              "SELECT token FROM hse_training_registration WHERE session_id=$1",
              [february.id],
            )
          ).rows[0].token;
          assert.equal(
            (
              await request(
                `/${february.id}/attendance/registration`,
                1,
                "PATCH",
                { attendanceOpen: true },
              )
            ).status,
            200,
          );
          const qr = () =>
            fetch(`${origin}/api/public/training/${token}/attend`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(participant),
            });
          assert.equal((await qr()).status, 201);
          assert.equal((await qr()).status, 409);
          const d = await get();
          assert.equal(d.kpis.totalAttendances, 2);
          assert.equal(d.kpis.uniqueParticipants, 1);
          assert.equal(d.kpis.trainingHours, 3.5);
          assert.equal(d.kpis.manHours, null);
          assert.equal(d.kpis.completed, 2);
          assert.equal(d.kpis.completionRate, 50);
          const serialized = JSON.stringify(d);
          for (const secret of [
            "SECRET1234",
            participant.name,
            "identification",
            "manpowerId",
            token,
          ])
            assert.ok(!serialized.includes(secret));
          assert.equal(d.quality.manualAttendances, 1);
          assert.equal(d.quality.qrAttendances, 1);
          assert.equal(
            d.statuses.find((s) => s.name === "Overdue")?.sessions,
            0,
          );
          assert.ok(reg);
        },
      );
      await t.test(
        "authorization and filter validation protect analytics and both exports",
        async () => {
          for (const suffix of [
            "/analytics?year=2026",
            "/analytics/export/xlsx?year=2026",
            "/analytics/export/pdf?year=2026",
          ]) {
            assert.equal((await request(suffix, null)).status, 401);
            assert.equal((await request(suffix, 3)).status, 403);
            assert.equal((await request(suffix, 4)).status, 403);
            assert.equal((await request(suffix, 2)).status, 200);
          }
          assert.equal(
            (await request("/analytics?year=2026&month=13")).status,
            400,
          );
          assert.equal(
            (await request("/analytics?year=2026&identification=secret"))
              .status,
            400,
          );
          assert.equal(
            (await request("/analytics/export/csv?year=2026")).status,
            400,
          );
          assert.equal(
            (
              await get(
                "year=2026&month=2&category=Competency%20Training&project=Project%20B&status=Completed",
              )
            ).kpis.total,
            1,
          );
          assert.equal((await get("year=2025")).kpis.total, 0);
        },
      );
      await t.test(
        "Excel/PDF exports respect all filters, return proper MIME types and do not mutate records",
        async () => {
          const snapshot = (
            await pool!.query(
              "SELECT to_jsonb(t) AS row FROM hse_training_sessions t ORDER BY id",
            )
          ).rows;
          const response = await request(
            "/analytics/export/xlsx?year=2026&month=2",
          );
          assert.equal(response.status, 200);
          assert.ok(
            response.headers.get("content-type")?.includes("spreadsheetml"),
          );
          const book = XLSX.read(Buffer.from(await response.arrayBuffer()));
          const rows = XLSX.utils.sheet_to_json(
            book.Sheets["Training records"],
          );
          assert.equal(rows.length, 1);
          assert.equal((rows[0] as any).title, "Synthetic Competency");
          assert.ok(!JSON.stringify(book).includes("SECRET1234"));
          const pdfResponse = await request(
            "/analytics/export/pdf?year=2026&month=2",
          );
          assert.equal(
            pdfResponse.headers.get("content-type"),
            "application/pdf",
          );
          assert.ok(
            (
              await PDFDocument.load(await pdfResponse.arrayBuffer())
            ).getPageCount() > 0,
          );
          assert.deepEqual(
            (
              await pool!.query(
                "SELECT to_jsonb(t) AS row FROM hse_training_sessions t ORDER BY id",
              )
            ).rows,
            snapshot,
          );
          assert.deepEqual(
            (
              await pool!.query(
                "SELECT to_jsonb(t) AS row FROM hse_awareness_programs t",
              )
            ).rows,
            before,
          );
        },
      );
      await t.test(
        "browser: charts, filters, downloads, live updates, dark/light, mobile and empty/error states",
        async () => {
          const uiPort = 24473;
          vite = spawn("pnpm", ["--filter", "@workspace/data-app", "dev"], {
            cwd: root,
            env: {
              ...process.env,
              PORT: String(uiPort),
              BASE_PATH: "/",
              API_PROXY_TARGET: origin,
              NODE_ENV: "test",
            },
            stdio: "pipe",
          });
          let output = "";
          vite.stdout!.on("data", (d) => (output += d));
          vite.stderr!.on("data", (d) => (output += d));
          const ui = `http://127.0.0.1:${uiPort}`;
          for (let i = 0; ; i++) {
            try {
              if ((await fetch(ui)).ok) break;
            } catch {}
            if (i > 150) throw new Error(output);
            await new Promise((r) => setTimeout(r, 100));
          }
          browser = await chromium.launch({
            executablePath:
              process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
              "/repl/tools/bin/chromium",
            headless: true,
            args: ["--no-sandbox"],
          });
          const context = await browser.newContext({
            viewport: { width: 1440, height: 1000 },
          });
          await context.addCookies([
            { name: "session", value: "analytics-test-1", url: ui },
          ]);
          const page = await context.newPage();
          const errors: string[] = [];
          page.on("pageerror", (e) => errors.push(e.message));
          await page.goto(`${ui}/hse/training/analytics`);
          await page.getByLabel("Analytics year").fill("2026");
          await page
            .getByTestId("analytics-total")
            .filter({ hasText: "4" })
            .waitFor();
          assert.equal(await page.locator(".recharts-wrapper").count(), 6);
          const downloadExcel = page.waitForEvent("download");
          await page.getByRole("button", { name: "Export Excel" }).click();
          assert.ok(
            (await downloadExcel).suggestedFilename().endsWith(".xlsx"),
          );
          const downloadPdf = page.waitForEvent("download");
          await page.getByRole("button", { name: "Export PDF" }).click();
          assert.ok((await downloadPdf).suggestedFilename().endsWith(".pdf"));
          await page.getByLabel("Analytics month").selectOption("2");
          await page
            .getByTestId("analytics-total")
            .filter({ hasText: "1" })
            .waitFor();
          await page
            .getByLabel("Analytics category")
            .selectOption("Competency Training");
          await page
            .getByLabel("Analytics project")
            .selectOption(JSON.stringify("Project B"));
          await page.getByLabel("Analytics status").selectOption("Completed");
          await page
            .getByTestId("analytics-total")
            .filter({ hasText: "1" })
            .waitFor();
          await page.getByLabel("Analytics month").selectOption("");
          await page.getByLabel("Analytics category").selectOption("");
          await page.getByLabel("Analytics project").selectOption("");
          await page.getByLabel("Analytics status").selectOption("");
          await page
            .getByTestId("analytics-total")
            .filter({ hasText: "4" })
            .waitFor();
          const manual = await request(`/${january.id}/attendance`, 1, "POST", {
            participant: {
              name: "Synthetic new attendee",
              identification: "PRIVATE5678",
              company: "Synthetic",
              participantType: "External Participant",
            },
          });
          assert.equal(manual.status, 201);
          await page
            .getByTestId("analytics-totalAttendances")
            .filter({ hasText: "3" })
            .waitFor({ timeout: 15000 });
          const edit = await request(`/${rescheduled.id}`, 1, "PATCH", {
            title: "Synthetic edited topic",
            category: rescheduled.category,
            trainingDate: "2026-01-01",
            startTime: "09:00",
            endTime: "10:30",
            venue: "Synthetic room",
            projectDepartment: "Project A",
            status: "Scheduled",
            version: rescheduled.version,
          });
          assert.equal(edit.status, 200);
          await page
            .getByText("Synthetic edited topic", { exact: true })
            .waitFor({ timeout: 15000 });
          const shots = path.join(root, "artifacts/training-analytics-qa");
          mkdirSync(shots, { recursive: true });
          await page.evaluate(
            "document.documentElement.classList.remove('dark')",
          );
          await page.screenshot({
            path: path.join(shots, "desktop-light.png"),
            fullPage: true,
          });
          await page.evaluate("document.documentElement.classList.add('dark')");
          await page.screenshot({
            path: path.join(shots, "desktop-dark.png"),
            fullPage: true,
          });
          await page
            .getByText("Monthly Training Performance", { exact: true })
            .scrollIntoViewIfNeeded();
          await page.screenshot({
            path: path.join(shots, "desktop-charts-dark.png"),
          });
          await page.setViewportSize({ width: 390, height: 844 });
          await page
            .getByRole("heading", { name: "Training Analytics Dashboard" })
            .scrollIntoViewIfNeeded();
          await page.screenshot({
            path: path.join(shots, "mobile-dark.png"),
            fullPage: true,
          });
          assert.ok(
            await page.evaluate(
              "document.documentElement.scrollWidth <= window.innerWidth",
            ),
          );
          await page.getByLabel("Analytics year").fill("2025");
          await page
            .getByText("No training sessions match these filters.", {
              exact: true,
            })
            .waitFor();
          await page.route("**/api/hse/training/analytics?*", (route) =>
            route.fulfill({
              status: 500,
              contentType: "application/json",
              body: JSON.stringify({ error: "Synthetic analytics failure" }),
            }),
          );
          await page.getByLabel("Analytics year").fill("2024");
          await page
            .getByRole("alert")
            .filter({ hasText: "Synthetic analytics failure" })
            .waitFor({ timeout: 20000 });
          assert.deepEqual(errors, []);
          await context.close();
        },
      );
    } finally {
      await browser?.close();
      if (vite && vite.exitCode === null) vite.kill("SIGTERM");
      if (server)
        await new Promise<void>((resolve, reject) =>
          server!.close((e) => (e ? reject(e) : resolve())),
        );
      await runtimePool?.end();
      await pool?.end();
      if (started)
        execFileSync(
          "pg_ctl",
          ["-D", pgData, "-m", "immediate", "-w", "stop"],
          { stdio: "pipe" },
        );
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
