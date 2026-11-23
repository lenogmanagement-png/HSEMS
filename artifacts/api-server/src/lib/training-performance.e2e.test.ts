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
import type { TrainingPerformance } from "@workspace/db/hse-training-performance";

test(
  "main dashboard training: isolated database, history, confirmed attendance and UI isolation",
  { timeout: 240_000 },
  async (t) => {
    const root = path.resolve(import.meta.dirname, "../../../..");
    const directory = mkdtempSync(path.join(tmpdir(), "training-performance-"));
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
          `-k ${directory} -p 55477 -c listen_addresses=''`,
          "-w",
          "start",
        ],
        { stdio: "pipe" },
      );
      started = true;
      const url = new URL(
        "postgresql://analytics_test@127.0.0.1:55477/postgres",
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
        const r = await request(`/dashboard-summary?${query}`);
        assert.equal(r.status, 200, await r.clone().text());
        return (await r.json()) as TrainingPerformance;
      };
      const main = async () => {
        const r = await fetch(`${origin}/api/hse/dashboard`, {
          headers: { cookie: "session=analytics-test-1" },
        });
        assert.equal(r.status, 200, await r.clone().text());
        return r.json();
      };
      const mainBefore = await main();
      const fixture = {
        title: "Synthetic training",
        category: "HSE Awareness",
        trainingDate: "2026-01-10",
        startTime: "09:00",
        endTime: "10:30",
        venue: "Synthetic classroom",
        projectDepartment: "Project A",
        plannedParticipants: 500,
        status: "Planned",
      };
      const create = async (patch: object) => {
        const r = await request("", 1, "POST", { ...fixture, ...patch });
        assert.equal(r.status, 201, await r.clone().text());
        return (await r.json()) as TrainingSession;
      };
      const update = async (s: TrainingSession, patch: object) => {
        const {
          id,
          referenceNo,
          version,
          createdAt,
          updatedAt,
          createdBy,
          updatedBy,
          archivedAt,
          ...input
        } = s;
        const r = await request(`/${id}`, 1, "PATCH", {
          ...input,
          ...patch,
          version,
        });
        assert.equal(r.status, 200, await r.clone().text());
        return (await r.json()) as TrainingSession;
      };
      let rescheduled: TrainingSession, completed: TrainingSession;
      await t.test(
        "planned and conducted cohorts use independent dates and preserve one original planning record",
        async () => {
          rescheduled = await create({
            title: "Synthetic rescheduled training",
          });
          assert.equal((await get()).kpis.planned, 1);
          rescheduled = await update(rescheduled, {
            trainingDate: "2026-02-10",
            status: "Scheduled",
          });
          rescheduled = await update(rescheduled, { status: "Completed" });
          completed = await create({
            title: "Synthetic induction",
            category: "Safety Induction",
            status: "Completed",
            endTime: "11:00",
          });
          let prior = await create({
            title: "Synthetic prior-year plan",
            trainingDate: "2025-12-20",
            startTime: "09:00",
            endTime: "09:30",
          });
          prior = await update(prior, {
            trainingDate: "2026-01-05",
            status: "Completed",
          });
          await create({ status: "Cancelled" });
          const archived = await create({ status: "Completed" });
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
          await create({
            title: "Synthetic missing duration",
            status: "Completed",
            projectDepartment: "Project B",
            startTime: "",
            endTime: "",
          });
          for (let i = 7; i >= 1; i--)
            await create({
              title: `Synthetic upcoming ${i}`,
              trainingDate: `2026-12-${String(i).padStart(2, "0")}`,
              status: "Scheduled",
            });
          const d = await get("year=2026&project=Project%20A");
          assert.deepEqual(d.kpis, {
            planned: 9,
            conducted: 3,
            trainingHours: 4,
            totalAttendances: 0,
          });
          assert.equal(d.monthly[0].planned, 2);
          assert.equal(d.monthly[1].planned, 0);
          assert.equal(d.monthly[1].conducted, 1);
          assert.equal(d.upcoming.length, 5);
          assert.equal(d.upcoming[0].title, "Synthetic upcoming 1");
          const jan = await get("year=2026&month=1&project=Project%20A");
          assert.equal(jan.kpis.planned, 2);
          assert.equal(jan.kpis.conducted, 2);
          assert.equal(jan.kpis.trainingHours, 2.5);
          const feb = await get("year=2026&month=2&project=Project%20A");
          assert.equal(feb.kpis.planned, 0);
          assert.equal(feb.kpis.conducted, 1);
          const old = await get("year=2025");
          assert.equal(old.kpis.planned, 1);
          assert.equal(old.kpis.conducted, 0);
          assert.equal((await get()).kpis.trainingHours, null);
          assert.equal((await get()).quality.missingDurations, 1);
        },
      );
      await t.test(
        "QR and manual attendance count completed sessions only, prevent duplicates and never expose personal fields",
        async () => {
          const participant = {
            name: "Synthetic Confidential Name",
            identification: "PRIVATE1234",
            company: "Synthetic",
            participantType: "External Participant",
          };
          assert.equal(
            (
              await request(`/${rescheduled.id}/attendance`, 1, "POST", {
                participant,
              })
            ).status,
            201,
          );
          assert.equal(
            (
              await request(`/${completed.id}/attendance`, 1, "POST", {
                participant,
              })
            ).status,
            201,
          );
          assert.equal(
            (await request(`/${rescheduled.id}/attendance/qr`, 1, "POST"))
              .status,
            200,
          );
          const token = (
            await pool!.query(
              "SELECT token FROM hse_training_registration WHERE session_id=$1",
              [rescheduled.id],
            )
          ).rows[0].token;
          assert.equal(
            (
              await request(
                `/${rescheduled.id}/attendance/registration`,
                1,
                "PATCH",
                { attendanceOpen: true },
              )
            ).status,
            200,
          );
          const submit = (identification: string) =>
            fetch(`${origin}/api/public/training/${token}/attend`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ...participant, identification }),
            });
          assert.equal((await submit("PRIVATE5678")).status, 201);
          assert.equal((await submit("private-56 78")).status, 409);
          // Manual and QR attempts for the same session/identity also share the uniqueness rule.
          assert.equal(
            (
              await request(`/${rescheduled.id}/attendance`, 1, "POST", {
                participant: { ...participant, identification: "PRIVATE5678" },
              })
            ).status,
            409,
          );
          const future = (
            await pool!.query(
              "SELECT id FROM hse_training_sessions WHERE title='Synthetic upcoming 1'",
            )
          ).rows[0].id;
          assert.equal(
            (await request(`/${future}/attendance`, 1, "POST", { participant }))
              .status,
            201,
          );
          const d = await get("year=2026&project=Project%20A");
          assert.equal(d.kpis.totalAttendances, 3);
          assert.equal(d.monthly[0].attendances, 1);
          assert.equal(d.monthly[1].attendances, 2);
          assert.equal(
            d.monthly.reduce((sum, m) => sum + m.attendances, 0),
            3,
          );
          const induction = await get(
            "year=2026&category=Safety%20Induction&project=Project%20A",
          );
          assert.deepEqual(induction.kpis, {
            planned: 1,
            conducted: 1,
            trainingHours: 2,
            totalAttendances: 1,
          });
          assert.deepEqual(induction.categories, [
            { name: "Safety Induction", sessions: 1 },
          ]);
          assert.equal(induction.upcoming.length, 0);
          assert.equal(induction.monthly[0].attendances, 1);
          assert.equal(
            (await get("year=2026&month=2")).kpis.totalAttendances,
            2,
          );
          assert.equal(
            (await get("year=2026&month=1")).kpis.totalAttendances,
            1,
          );
          assert.equal(
            (await get("year=2026&month=12")).kpis.totalAttendances,
            0,
          );
          for (const secret of [
            participant.name,
            "PRIVATE1234",
            "PRIVATE5678",
            "identification",
            "manpowerId",
            token,
          ])
            assert.ok(!JSON.stringify(d).includes(secret));
          assert.equal(
            d.categories.find((c) => c.name === "Safety Induction")?.sessions,
            1,
          );
          assert.equal(
            d.categories.find((c) => c.name === "HSE Awareness")?.sessions,
            2,
          );
          const edited = await update(rescheduled, { endTime: "11:00" });
          rescheduled = edited;
          assert.equal(
            (await get("year=2026&project=Project%20A")).kpis.trainingHours,
            4.5,
          );
        },
      );
      await t.test(
        "authentication, approved HSE view access and filter validation use existing policies",
        async () => {
          const path = "/dashboard-summary?year=2026";
          assert.equal((await request(path, null)).status, 401);
          assert.equal((await request(path, 2)).status, 200);
          assert.equal((await request(path, 3)).status, 403);
          assert.equal((await request(path, 4)).status, 403);
          for (const query of [
            "month=2",
            "year=2026&month=13",
            "year=2026&category=invalid",
            "year=2026&projectId=1",
            "year=2026&identification=secret",
          ])
            assert.equal(
              (await request(`/dashboard-summary?${query}`)).status,
              400,
            );
          const r = await request(path);
          assert.equal(r.headers.get("cache-control"), "no-store");
        },
      );
      await t.test(
        "main dashboard calculations and all source rows are unchanged by summary reads",
        async () => {
          const snapshots = await pool!.query(
            "SELECT to_jsonb(s) AS row FROM hse_training_sessions s ORDER BY id",
          );
          await get();
          await get("year=2026&month=2");
          assert.deepEqual(
            (
              await pool!.query(
                "SELECT to_jsonb(s) AS row FROM hse_training_sessions s ORDER BY id",
              )
            ).rows,
            snapshots.rows,
          );
          assert.deepEqual(await main(), mainBefore);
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
        "dashboard browser: automatic current-year training, single Overview graph, global-filter isolation, live completion and attendance",
        async () => {
          const uiPort = 24477;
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
          const mainFixture = (await main()) as {
            manhours: { byYear: { year: number; manhours: string }[] };
            toolbox: {
              byMonth: { month: string; sort_key: string; value: number }[];
            };
            incidents: {
              byYearMonth: { year: number; month: number; value: number }[];
            };
          };
          mainFixture.manhours.byYear = [
            { year: 2025, manhours: "0" },
            { year: 2026, manhours: "0" },
          ];
          mainFixture.toolbox.byMonth = Array.from({ length: 12 }, (_, i) => ({
            month:
              new Date(Date.UTC(2026, i, 1)).toLocaleString("en", {
                month: "short",
                timeZone: "UTC",
              }) + " 26",
            sort_key: `2026-${String(i + 1).padStart(2, "0")}`,
            value: i + 1,
          }));
          mainFixture.incidents.byYearMonth = [
            { year: 2025, month: 1, value: 1 },
            { year: 2026, month: 3, value: 2 },
          ];
          await page.route("**/api/hse/dashboard?*", (route) =>
            route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify(mainFixture),
            }),
          );
          const year = new Date().getUTCFullYear();
          assert.equal(year, 2026, "Synthetic reporting fixtures use 2026");
          let toComplete = await create({
            title: "Synthetic live completion",
            trainingDate: "2026-03-15",
            status: "Scheduled",
          });
          const summaryRequests: URL[] = [];
          page.on("request", (r) => {
            const url = new URL(r.url());
            if (url.pathname === "/api/hse/training/dashboard-summary")
              summaryRequests.push(url);
          });
          await page.goto(`${ui}/hse/dashboard`);
          const overview = page.getByRole("region", {
            name: "Training Conducted",
            exact: true,
          });
          const section = page.getByRole("region", {
            name: "HSE Training Performance",
            exact: true,
          });
          const months = [
            "Jan",
            "Feb",
            "Mar",
            "Apr",
            "May",
            "Jun",
            "Jul",
            "Aug",
            "Sep",
            "Oct",
            "Nov",
            "Dec",
          ];
          const expectOverview = async (count: number) => {
            await overview
              .getByRole("img", {
                name: `Training conducted in ${year}: ${count} completed sessions`,
                exact: true,
              })
              .waitFor({ timeout: 20000 });
            assert.deepEqual(
              await overview
                .locator(".recharts-xAxis .recharts-cartesian-axis-tick-value")
                .allTextContents(),
              months,
            );
            assert.equal(
              await overview.locator(".recharts-wrapper").count(),
              1,
            );
            assert.equal(
              await overview
                .locator('[data-testid^="training-performance-"]')
                .count(),
              0,
            );
            assert.equal(await section.count(), 0);
          };
          let expected = await get(`year=${year}`);
          await expectOverview(expected.kpis.conducted);
          const leadingCard = page.locator(".report-surface").filter({
            has: page.getByText("Leading KPI Trend", { exact: true }),
          });
          const incidentsCard = page.locator(".report-surface").filter({
            has: page.getByText("Recorded Incidents by Month", { exact: true }),
          });
          const trainingCard = overview.locator(".report-surface");
          const trendCards = [leadingCard, incidentsCard, trainingCard];
          for (const [width, columns] of [
            [1440, 3],
            [1280, 3],
            [1024, 2],
            [768, 1],
            [390, 1],
          ]) {
            await page.setViewportSize({ width, height: 1000 });
            const [leading, incidents, training] = await Promise.all(
              trendCards.map(async (card) => {
                await card
                  .locator(".recharts-cartesian-axis-tick-value")
                  .first()
                  .waitFor();
                const box = await card.boundingBox();
                assert.ok(box);
                return box;
              }),
            );
            assert.equal(leading.height, incidents.height);
            assert.equal(leading.height, training.height);
            if (columns >= 2) {
              assert.equal(leading.y, incidents.y);
              assert.ok(leading.x + leading.width < incidents.x);
            } else {
              assert.ok(leading.y + leading.height < incidents.y);
            }
            if (columns === 3) {
              assert.equal(incidents.y, training.y);
              assert.ok(incidents.x + incidents.width < training.x);
            } else {
              assert.ok(incidents.y + incidents.height < training.y);
            }
            await page.waitForFunction(`() => {
              const ticks = [...document.querySelectorAll('[aria-label="Training Conducted"] .recharts-xAxis text')];
              const bounds = ticks.map(tick => tick.getBoundingClientRect());
              return bounds.length === 12 && bounds.every((box, i) => box.width > 0 && (!i || box.left >= bounds[i - 1].right));
            }`);
            assert.ok(
              await page.evaluate(
                "document.documentElement.scrollWidth <= innerWidth",
              ),
            );
          }
          await page.setViewportSize({ width: 1440, height: 1000 });
          for (const [card, series] of [
            [leadingCard, /Toolbox/],
            [incidentsCard, /2026/],
          ] as const) {
            await card
              .locator(".recharts-legend-wrapper")
              .getByText(series)
              .first()
              .waitFor();
            await card
              .getByRole("button", { name: "Table", exact: true })
              .click();
            assert.equal(await card.getByRole("row").count(), 13);
            await card
              .getByRole("button", { name: "Chart", exact: true })
              .click();
          }
          assert.equal(await overview.count(), 1);
          assert.equal(await overview.locator("input,select").count(), 0);
          assert.ok(
            (await overview
              .locator('.recharts-bar-rectangle path[fill="#03B08C"]')
              .count()) > 0,
          );
          const firstBar = overview
            .locator(".recharts-bar-rectangle path")
            .first();
          await firstBar.hover();
          await overview
            .locator(".recharts-tooltip-wrapper")
            .filter({ hasText: "Completed training sessions" })
            .waitFor();
          // Completing a real synthetic Register session updates Overview automatically.
          const beforeConducted = expected.kpis.conducted;
          toComplete = await update(toComplete, { status: "Completed" });
          expected = await get(`year=${year}`);
          assert.equal(expected.kpis.conducted, beforeConducted + 1);
          assert.equal(expected.monthly[2].conducted, 1);
          await expectOverview(expected.kpis.conducted);
          const shots = path.join(root, "artifacts/training-performance-qa");
          mkdirSync(shots, { recursive: true });
          await page.mouse.move(0, 0);
          await page.evaluate(
            "document.documentElement.classList.remove('dark')",
          );
          await overview.screenshot({
            path: path.join(shots, "overview-conducted-light.png"),
          });
          const tabNames = [
            "Overview",
            "General Indicator",
            "Safe Manhour",
            "UAUC",
            "Audit & Inspection",
            "Incidents",
            "Training",
          ];
          assert.deepEqual(
            (await page.getByRole("tab").allTextContents()).map((name) =>
              name.trim(),
            ),
            tabNames,
          );
          for (const name of tabNames) {
            const tab = page.getByRole("tab", { name, exact: true });
            await tab.click();
            assert.equal(await tab.getAttribute("aria-selected"), "true");
            assert.ok(await page.getByRole("tabpanel").isVisible());
          }
          const expectTraining = async () => {
            await section.getByTestId("training-performance-planned").waitFor();
            for (const [testId, value] of [
              ["planned", String(expected.kpis.planned)],
              ["conducted", String(expected.kpis.conducted)],
              [
                "hours",
                expected.kpis.trainingHours === null
                  ? "Not Available"
                  : expected.kpis.trainingHours.toLocaleString("en", {
                      maximumFractionDigits: 1,
                    }),
              ],
              ["attendances", String(expected.kpis.totalAttendances)],
            ])
              assert.equal(
                await section
                  .getByTestId(`training-performance-${testId}`)
                  .textContent(),
                value,
              );
          };
          await expectTraining();
          assert.equal(
            await section
              .locator("input,select,[role=combobox],[role=searchbox]")
              .count(),
            0,
          );
          assert.equal(
            await section
              .getByRole("button", { name: /reset|search|create|edit|delete/i })
              .count(),
            0,
          );
          assert.equal(
            await section
              .locator('[data-testid^="training-performance-"]')
              .count(),
            4,
          );
          assert.equal(await section.locator(".recharts-wrapper").count(), 3);
          assert.equal(
            await section
              .getByRole("link", { name: "View HSE Training" })
              .getAttribute("href"),
            "/hse/training/overview",
          );
          assert.equal(
            await section
              .getByRole("link", { name: "View Training Planner" })
              .getAttribute("href"),
            "/hse/training/planner",
          );
          assert.ok(
            !(await section.textContent())!.includes(
              "These controls apply only to training",
            ),
          );
          const monthly = section
            .locator(".report-surface")
            .filter({ hasText: "Monthly Training Performance" });
          await monthly
            .getByRole("button", { name: "Table", exact: true })
            .click();
          const rows = monthly.getByRole("row");
          assert.equal(await rows.count(), 13);
          for (let i = 0; i < 12; i++)
            assert.deepEqual(
              await rows
                .nth(i + 1)
                .getByRole("cell")
                .allTextContents(),
              [
                months[i],
                String(expected.monthly[i].planned),
                String(expected.monthly[i].conducted),
              ],
            );
          await monthly
            .getByRole("button", { name: "Chart", exact: true })
            .click();
          // Global controls remain operational but never change either Training view.
          await page
            .getByRole("button", { name: "Year: All", exact: true })
            .click();
          await page.getByRole("button", { name: "2025", exact: true }).click();
          await page.keyboard.press("Escape");
          await page
            .getByRole("button", { name: "Year: 2025", exact: true })
            .waitFor();
          await expectTraining();
          await page
            .getByRole("button", { name: "Location: All", exact: true })
            .waitFor();
          await page
            .getByRole("button", { name: "Project: All", exact: true })
            .waitFor();
          await page
            .getByRole("tab", { name: "Overview", exact: true })
            .click();
          await expectOverview(expected.kpis.conducted);
          await page
            .getByRole("button", { name: "Reset", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Year: All", exact: true })
            .waitFor();
          await page
            .getByRole("tab", { name: "Training", exact: true })
            .click();
          // Existing manual and QR writes remain in their own module; monitoring refreshes.
          assert.equal(
            (
              await request(`/${rescheduled.id}/attendance`, 1, "POST", {
                participant: {
                  name: "Synthetic live update",
                  identification: "PRIVATE9999",
                  company: "Synthetic",
                  participantType: "External Participant",
                },
              })
            ).status,
            201,
          );
          expected = await get(`year=${year}`);
          await section
            .getByTestId("training-performance-attendances")
            .filter({ hasText: String(expected.kpis.totalAttendances) })
            .waitFor({ timeout: 20000 });
          const token = (
            await pool!.query(
              "SELECT token FROM hse_training_registration WHERE session_id=$1",
              [rescheduled.id],
            )
          ).rows[0].token;
          assert.equal(
            (
              await fetch(`${origin}/api/public/training/${token}/attend`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  name: "Synthetic QR live update",
                  identification: "PRIVATE8888",
                  company: "Synthetic",
                  participantType: "External Participant",
                }),
              })
            ).status,
            201,
          );
          expected = await get(`year=${year}`);
          await section
            .getByTestId("training-performance-attendances")
            .filter({ hasText: String(expected.kpis.totalAttendances) })
            .waitFor({ timeout: 20000 });
          await expectTraining();
          const trend = section
            .locator(".report-surface")
            .filter({ hasText: "Monthly Attendance Trend" });
          await trend
            .getByRole("button", { name: "Table", exact: true })
            .click();
          assert.deepEqual(
            await trend
              .getByRole("row")
              .filter({ hasText: "Feb" })
              .getByRole("cell")
              .allTextContents(),
            ["Feb", "4"],
          );
          await trend
            .getByRole("button", { name: "Chart", exact: true })
            .click();
          const assertTableTheme = async () => {
            await page.waitForFunction(
              `() => {
              const element = document.querySelector('section[aria-label="HSE Training Performance"]');
              const probe = document.createElement('span');
              probe.style.color = 'hsl(var(--foreground))';
              element.appendChild(probe);
              const expected = getComputedStyle(probe).color;
              probe.remove();
              return getComputedStyle(element.querySelector('tbody td')).color === expected;
            }`,
              undefined,
              { timeout: 5000 },
            );
          };
          await assertTableTheme();
          await page
            .getByRole("tab", { name: "Training", exact: true })
            .scrollIntoViewIfNeeded();
          await page.screenshot({
            path: path.join(shots, "desktop-light.png"),
            fullPage: true,
          });
          await page.evaluate("document.documentElement.classList.add('dark')");
          await assertTableTheme();
          await page.screenshot({
            path: path.join(shots, "desktop-dark.png"),
            fullPage: true,
          });
          await page.setViewportSize({ width: 390, height: 844 });
          await page
            .getByRole("tab", { name: "Incidents", exact: true })
            .click();
          await page
            .getByRole("tab", { name: "Training", exact: true })
            .click();
          await expectTraining();
          const hoursBox = await section
            .getByTestId("training-performance-hours")
            .boundingBox();
          assert.ok(hoursBox && hoursBox.height < 40);
          await page.screenshot({
            path: path.join(shots, "mobile-dark.png"),
            fullPage: true,
          });
          assert.ok(
            await page.evaluate(
              "document.documentElement.scrollWidth <= innerWidth",
            ),
          );
          await page
            .getByRole("tab", { name: "Overview", exact: true })
            .click();
          await expectOverview(expected.kpis.conducted);
          await overview.screenshot({
            path: path.join(shots, "overview-conducted-mobile-dark.png"),
          });
          assert.ok(
            await page.evaluate(
              "document.documentElement.scrollWidth <= innerWidth",
            ),
          );
          await page.setViewportSize({ width: 1440, height: 1000 });
          // Only current-year requests are sent, regardless of any global filter or tab.
          assert.ok(summaryRequests.length > 0);
          for (const url of summaryRequests)
            assert.deepEqual(
              [...url.searchParams.entries()],
              [["year", String(year)]],
            );
          // Empty results retain all twelve months and a clear message.
          const empty = {
            ...expected,
            kpis: { ...expected.kpis, conducted: 0 },
            monthly: expected.monthly.map((m) => ({ ...m, conducted: 0 })),
          };
          await page.route("**/api/hse/training/dashboard-summary?*", (route) =>
            route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify(empty),
            }),
          );
          await page.reload();
          await expectOverview(0);
          await overview
            .getByText(`No training conducted in ${year}.`, { exact: true })
            .waitFor();
          await page.unroute("**/api/hse/training/dashboard-summary?*");
          // Failures stay local; original tabs remain available and retry restores data.
          await page.route("**/api/hse/training/dashboard-summary?*", (route) =>
            route.fulfill({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({
                error: "Synthetic training service unavailable",
              }),
            }),
          );
          await page.reload();
          await overview.getByRole("alert").waitFor({ timeout: 15000 });
          await page
            .getByRole("heading", { name: "HSE MS Dashboard", exact: true })
            .waitFor();
          await page
            .getByRole("tab", { name: "Training", exact: true })
            .click();
          await section.getByRole("alert").waitFor({ timeout: 15000 });
          await page
            .getByRole("tab", { name: "General Indicator", exact: true })
            .click();
          await page
            .getByText("Safety and Incident Cases", { exact: true })
            .waitFor();
          await page
            .getByRole("tab", { name: "Overview", exact: true })
            .click();
          await overview.getByRole("alert").waitFor({ timeout: 15000 });
          await overview
            .getByRole("button", { name: "Retry training statistics" })
            .click();
          await page.unroute("**/api/hse/training/dashboard-summary?*");
          await expectOverview(expected.kpis.conducted);
          assert.deepEqual(await main(), mainBefore);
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
