import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { chromium } from "playwright-core";
import {
  trainingInputSchema,
  type TrainingSession,
  type TrainingSummary,
} from "@workspace/db/hse-training";

test("training validation rejects invalid dates, times and participant estimates", () => {
  const valid = {
    title: "Synthetic training",
    category: "HSE Awareness",
    trainingDate: "2026-11-01",
    venue: "Synthetic classroom",
  };
  assert.ok(trainingInputSchema.safeParse(valid).success);
  for (const patch of [
    { title: " " },
    { category: "unknown" },
    { trainingDate: "2026-02-30" },
    { trainingDate: "invalid" },
    { startTime: "25:00" },
    { startTime: "12:00", endTime: "11:00" },
    { endTime: "12:00" },
    { plannedParticipants: -1 },
    { plannedParticipants: 1.5 },
    { referenceNo: "MANUAL" },
  ])
    assert.equal(
      trainingInputSchema.safeParse({ ...valid, ...patch }).success,
      false,
      JSON.stringify(patch),
    );
});

test(
  "Phase 1: isolated PostgreSQL, authenticated API and browser workflows",
  { timeout: 180_000 },
  async (t) => {
    const root = path.resolve(import.meta.dirname, "../../../..");
    const directory = mkdtempSync(path.join(tmpdir(), "hse-training-"));
    const data = path.join(directory, "data");
    let started = false;
    let pool: pg.Pool | undefined;
    let runtimePool: pg.Pool | undefined;
    let server: ReturnType<import("express").Express["listen"]> | undefined;
    let vite: ChildProcess | undefined;
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      execFileSync(
        "initdb",
        ["-D", data, "-U", "training_test", "--auth=trust", "--no-locale"],
        { stdio: "pipe" },
      );
      execFileSync(
        "pg_ctl",
        [
          "-D",
          data,
          "-l",
          path.join(directory, "postgres.log"),
          "-o",
          `-k ${directory} -p 55469 -c listen_addresses=''`,
          "-w",
          "start",
        ],
        { stdio: "pipe" },
      );
      started = true;
      const url = new URL(
        "postgresql://training_test@127.0.0.1:55469/postgres",
      );
      url.searchParams.set("host", directory);
      // Always overwrite both URLs; never use the workspace/production database.
      process.env.APP_DATABASE_URL = url.href;
      process.env.DATABASE_URL = url.href;
      process.env.PREVIEW_OPEN_ACCESS = "false";
      execFileSync(
        "pnpm",
        ["--filter", "@workspace/db", "exec", "drizzle-kit", "push", "--force"],
        { cwd: root, env: process.env, stdio: "pipe" },
      );
      pool = new pg.Pool({ connectionString: url.href });
      // Only this disposable cluster: remove dependent draft foreign keys when recreating training tables.
      // Exercise the SQL migration on absent tables, rather than only Drizzle's schema.
      await pool.query(
        "DROP TABLE hse_training_attendance_audit, hse_training_attendance, hse_training_registration, hse_training_attendance_rate_limits CASCADE; DROP TABLE hse_training_audit; DROP TABLE hse_training_sessions CASCADE; DROP SEQUENCE hse_training_reference_seq",
      );
      const migration = readFileSync(
        path.join(root, "lib/db/migrations/011_hse_training.sql"),
        "utf8",
      );
      await pool.query(migration);
      await pool.query(migration);
      await pool.query(`INSERT INTO users(id,first_name,last_name,email,password_hash,phone,company_type,department,status,role,module_access,module_view_only)
      VALUES (1,'Synthetic','Admin','training-admin@example.test','!SSO','','lenog','Operation','approved','hse_super_admin','{hse}','{}'),
      (2,'Synthetic','Writer','training-writer@example.test','!SSO','','lenog','Operation','approved','user','{hse}','{}'),
      (3,'Synthetic','Reader','training-reader@example.test','!SSO','','lenog','Operation','approved','user','{hse}','{hse}'),
      (4,'Synthetic','Denied','training-denied@example.test','!SSO','','lenog','Other','approved','user','{}','{}'),
      (5,'Synthetic','Pending','training-pending@example.test','!SSO','','lenog','Operation','pending','super_admin','{hse}','{}');
      INSERT INTO sessions(token,user_id,expires_at) SELECT 'training-test-'||id,id,now()+interval '1 hour' FROM users;
      INSERT INTO hse_awareness_programs(program_date, program_title) VALUES ('2026-01-01','SYNTHETIC-LEGACY-AWARENESS');
      INSERT INTO hse_toolbox_meetings(meeting_date,attendance_token) VALUES ('2026-01-01','synthetic-legacy-toolbox');`);
      const originalAwareness = (
        await pool.query(
          "SELECT to_jsonb(t) AS record FROM hse_awareness_programs t",
        )
      ).rows;
      const originalToolbox = (
        await pool.query(
          "SELECT to_jsonb(t) AS record FROM hse_toolbox_meetings t",
        )
      ).rows;
      const { applyStartupMigrations } = await import("./startup-migrations");
      await applyStartupMigrations(pool);
      await applyStartupMigrations(pool);
      const app = (await import("../app")).default;
      runtimePool = (await import("@workspace/db")).pool;
      server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const port = (server.address() as { port: number }).port;
      const api = `http://127.0.0.1:${port}/api/hse/training`;
      const request = (
        suffix = "",
        method = "GET",
        body?: unknown,
        user: number | null = 1,
      ) =>
        fetch(api + suffix, {
          method,
          headers: {
            "content-type": "application/json",
            ...(user ? { cookie: `session=training-test-${user}` } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      const fixture = trainingInputSchema.parse({
        title: "Synthetic fire response",
        category: "Emergency Response Training",
        trainingDate: "2026-03-17",
        startTime: "09:00",
        endTime: "11:00",
        venue: "Synthetic classroom",
        plannedParticipants: 20,
        status: "Scheduled",
      });
      let first: TrainingSession;
      await t.test(
        "authentication and server authorization cover all write endpoints",
        async () => {
          for (const user of [null, 3, 4, 5]) {
            const code = user === null ? 401 : 403;
            assert.equal(
              (await request("", "POST", fixture, user)).status,
              code,
            );
            for (const suffix of ["", "/status", "/archive"])
              assert.equal(
                (
                  await request(
                    `/00000000-0000-4000-8000-000000000000${suffix}`,
                    "PATCH",
                    { version: 1 },
                    user,
                  )
                ).status,
                code,
              );
          }
          assert.equal((await request("", "GET", undefined, null)).status, 401);
          assert.equal((await request("", "GET", undefined, 4)).status, 403);
          assert.equal((await request("", "GET", undefined, 3)).status, 200);
        },
      );
      await t.test(
        "create, search, calendar, unique references and filters",
        async () => {
          const created = await request("", "POST", fixture, 2);
          assert.equal(created.status, 201, await created.clone().text());
          first = (await created.json()) as TrainingSession;
          assert.match(first.referenceNo, /^HSE-TR-\d+$/);
          assert.equal(
            (
              await request("", "POST", {
                ...fixture,
                referenceNo: first.referenceNo,
              })
            ).status,
            400,
          );
          const other = (await (
            await request("", "POST", {
              ...fixture,
              title: "Synthetic cancelled",
              trainingDate: "2026-04-10",
              status: "Cancelled",
            })
          ).json()) as TrainingSession;
          assert.notEqual(other.referenceNo, first.referenceNo);
          const nextYear = new Date().getUTCFullYear() + 1;
          assert.equal(
            (
              await request("", "POST", {
                ...fixture,
                title: "Synthetic upcoming",
                trainingDate: `${nextYear}-01-10`,
              })
            ).status,
            201,
          );
          const results = (await (
            await request(
              "/calendar?year=2026&month=3&status=Scheduled&category=Emergency+Response+Training&search=fire",
            )
          ).json()) as TrainingSession[];
          assert.deepEqual(
            results.map((r) => r.id),
            [first.id],
          );
          assert.equal(results[0].trainingDate, "2026-03-17");
          assert.equal((await request("?month=3")).status, 400);
          assert.equal((await request("?year=2026&month=13")).status, 400);
          assert.equal(
            (await request("?year=2026&status=Unknown")).status,
            400,
          );
          assert.equal(
            ((await (await request("?search=%25")).json()) as TrainingSession[])
              .length,
            0,
          );
          const parallel = await Promise.all(
            Array.from({ length: 5 }, (_, n) =>
              request("", "POST", {
                ...fixture,
                title: `Synthetic concurrent ${n}`,
                trainingDate: "2025-01-01",
              }),
            ),
          );
          const refs = await Promise.all(
            parallel.map(async (r) => {
              assert.equal(r.status, 201);
              return ((await r.json()) as TrainingSession).referenceNo;
            }),
          );
          assert.equal(new Set(refs).size, 5);
        },
      );
      await t.test(
        "update and reschedule share data; reject stale edits and invalid transitions",
        async () => {
          const updated = await request(
            `/${first.id}`,
            "PATCH",
            {
              ...fixture,
              trainingDate: "2026-03-18",
              title: "Synthetic rescheduled training",
              version: first.version,
            },
            2,
          );
          assert.equal(updated.status, 200, await updated.clone().text());
          first = (await updated.json()) as TrainingSession;
          const calendar = (await (
            await request("/calendar?year=2026&month=3")
          ).json()) as TrainingSession[];
          assert.equal(calendar[0].trainingDate, "2026-03-18");
          assert.equal(calendar[0].title, "Synthetic rescheduled training");
          assert.equal(
            (await request(`/${first.id}`, "PATCH", { ...fixture, version: 1 }))
              .status,
            409,
          );
          const completed = await request(
            `/${first.id}/status`,
            "PATCH",
            { version: first.version, status: "Completed" },
            2,
          );
          assert.equal(completed.status, 200);
          first = (await completed.json()) as TrainingSession;
          assert.equal(
            (
              await request(`/${first.id}/status`, "PATCH", {
                version: first.version,
                status: "Scheduled",
              })
            ).status,
            409,
          );
          assert.equal(
            (
              await request("", "POST", {
                ...fixture,
                status: "Completed",
                trainingDate: "2199-01-01",
              })
            ).status,
            400,
          );
          const detail = (await (
            await request(`/${first.id}`)
          ).json()) as TrainingSession;
          assert.equal(detail.status, "Completed");
          assert.equal(detail.version, 3);
        },
      );
      await t.test(
        "dashboard reflects saved and filtered data with zero initial attendance",
        async () => {
          const summary = (await (
            await request("/statistics?year=2026")
          ).json()) as Record<string, unknown>;
          assert.equal(summary.total, 2);
          assert.equal(summary.completed, 1);
          assert.equal(summary.cancelled, 1);
          assert.equal(summary.totalAttendances, 0);
          assert.equal(summary.uniqueParticipants, 0);
          assert.equal(summary.trainingHours, 2);
          assert.equal(summary.incompleteDurations, 0);
          const filtered = (await (
            await request("/statistics?year=2026&month=3&status=Completed")
          ).json()) as Record<string, unknown>;
          assert.equal(filtered.total, 1);
          assert.equal(filtered.completed, 1);
          const upcoming = (await (
            await request(`/statistics?year=${new Date().getUTCFullYear() + 1}`)
          ).json()) as Record<string, unknown>;
          assert.equal(upcoming.upcoming, 1);
          assert.equal(upcoming.trainingHours, 0);
        },
      );
      await t.test(
        "archive and restore require administrator confirmation and preserve history",
        async () => {
          assert.equal(
            (
              await request(
                `/${first.id}/archive`,
                "PATCH",
                {
                  version: first.version,
                  archived: true,
                  confirmation: first.referenceNo,
                },
                2,
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await request(`/${first.id}/archive`, "PATCH", {
                version: first.version,
                archived: true,
                confirmation: "wrong",
              })
            ).status,
            400,
          );
          const archived = await request(`/${first.id}/archive`, "PATCH", {
            version: first.version,
            archived: true,
            confirmation: first.referenceNo,
          });
          assert.equal(archived.status, 200);
          first = (await archived.json()) as TrainingSession;
          assert.equal(
            ((await (await request("?year=2026&month=3")).json()) as unknown[])
              .length,
            0,
          );
          assert.equal(
            (
              (await (
                await request("?year=2026&archived=true")
              ).json()) as unknown[]
            ).length,
            1,
          );
          assert.equal(
            (
              await request(`/${first.id}/status`, "PATCH", {
                version: first.version,
                status: "Completed",
              })
            ).status,
            409,
          );
          const restored = await request(`/${first.id}/archive`, "PATCH", {
            version: first.version,
            archived: false,
            confirmation: first.referenceNo,
          });
          assert.equal(restored.status, 200);
          first = (await restored.json()) as TrainingSession;
          const actions = (
            await pool!.query(
              "SELECT action FROM hse_training_audit WHERE session_id=$1 ORDER BY created_at",
              [first.id],
            )
          ).rows.map((r) => r.action);
          assert.deepEqual(actions, [
            "CREATE",
            "UPDATE",
            "STATUS",
            "ARCHIVE",
            "RESTORE",
          ]);
          assert.equal((await request(`/${first.id}`, "DELETE")).status, 404);
          await assert.rejects(
            pool!.query(
              "INSERT INTO hse_training_sessions(reference_no,title,category,training_date,venue,created_by,updated_by) VALUES ($1,'Test','Other','2026-01-01','Synthetic',1,1)",
              [first.referenceNo],
            ),
            /unique/i,
          );
          await assert.rejects(
            pool!.query(
              "UPDATE hse_training_sessions SET planned_participants=-1 WHERE id=$1",
              [first.id],
            ),
            /check/i,
          );
          await pool!.query(migration);
          assert.equal(
            (
              await pool!.query(
                "SELECT count(*)::int AS total FROM hse_training_audit WHERE session_id=$1",
                [first.id],
              )
            ).rows[0].total,
            5,
          );
        },
      );
      const hoursRecords: TrainingSession[] = [];
      const hoursSummary = async (query = "year=2024") => {
        const response = await request(`/statistics?${query}`);
        assert.equal(response.status, 200);
        return (await response.json()) as TrainingSummary;
      };
      const editHoursRecord = async (
        record: TrainingSession,
        patch: object,
      ) => {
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
        } = record;
        const response = await request(`/${id}`, "PATCH", {
          ...input,
          ...patch,
          version,
        });
        assert.equal(response.status, 200, await response.clone().text());
        return (await response.json()) as TrainingSession;
      };
      await t.test(
        "Overview hours sum completed durations only, share filters and never use participant estimates",
        async () => {
          for (const patch of [
            {
              title: "Synthetic hours two",
              status: "Completed",
              endTime: "11:00",
            },
            {
              title: "Synthetic hours half",
              status: "Completed",
              endTime: "10:30",
              category: "External Training",
            },
            {
              title: "Synthetic hours planned",
              status: "Planned",
              endTime: "13:00",
            },
            {
              title: "Synthetic hours scheduled",
              status: "Scheduled",
              endTime: "15:00",
            },
            {
              title: "Synthetic hours cancelled",
              status: "Cancelled",
              endTime: "19:00",
            },
          ]) {
            const response = await request("", "POST", {
              ...fixture,
              trainingDate: "2024-05-01",
              plannedParticipants: 500,
              ...patch,
            });
            assert.equal(response.status, 201, await response.clone().text());
            hoursRecords.push((await response.json()) as TrainingSession);
          }
          assert.equal((await hoursSummary()).trainingHours, 3.5);
          assert.equal((await hoursSummary()).incompleteDurations, 0);
          assert.equal(
            (await hoursSummary("year=2024&month=6")).trainingHours,
            0,
          );
          assert.equal(
            (await hoursSummary("year=2024&category=External%20Training"))
              .trainingHours,
            1.5,
          );
          assert.equal(
            (await hoursSummary("year=2024&search=hours%20two")).trainingHours,
            2,
          );
          for (const status of ["Planned", "Scheduled", "Cancelled"])
            assert.equal(
              (await hoursSummary(`year=2024&status=${status}`)).trainingHours,
              0,
            );
          hoursRecords[0] = await editHoursRecord(hoursRecords[0], {
            endTime: "11:30",
          });
          assert.equal((await hoursSummary()).trainingHours, 4);
          hoursRecords[2] = await editHoursRecord(hoursRecords[2], {
            status: "Completed",
          });
          assert.equal((await hoursSummary()).trainingHours, 8);
          hoursRecords[0] = await editHoursRecord(hoursRecords[0], {
            startTime: "",
            endTime: "",
          });
          assert.equal((await hoursSummary()).trainingHours, null);
          assert.equal((await hoursSummary()).incompleteDurations, 1);
          assert.equal(
            (await hoursSummary("year=2024&category=External%20Training"))
              .trainingHours,
            1.5,
          );
          // Leave this synthetic missing-duration record for the browser's incomplete-state check.
          assert.equal((await hoursSummary()).cancelled, 1);
          assert.equal((await hoursSummary()).uniqueParticipants, 0);
        },
      );
      await t.test(
        "browser saves, refreshes, filters, reschedules, navigates calendar and respects view-only",
        async () => {
          const uiPort = 24469;
          vite = spawn("pnpm", ["--filter", "@workspace/data-app", "dev"], {
            cwd: root,
            env: {
              ...process.env,
              PORT: String(uiPort),
              BASE_PATH: "/",
              API_PROXY_TARGET: `http://127.0.0.1:${port}`,
              NODE_ENV: "test",
            },
            stdio: "pipe",
          });
          let viteOutput = "";
          vite.stdout!.on("data", (data) => {
            viteOutput += data;
          });
          vite.stderr!.on("data", (data) => {
            viteOutput += data;
          });
          const origin = `http://127.0.0.1:${uiPort}`;
          for (let attempt = 0; ; attempt++) {
            try {
              if ((await fetch(origin)).ok) break;
            } catch {
              /* Vite starting. */
            }
            if (attempt > 100) throw new Error(viteOutput);
            await new Promise((resolve) => setTimeout(resolve, 100));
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
            { name: "session", value: "training-test-1", url: origin },
          ]);
          const page = await context.newPage();
          const errors: string[] = [];
          page.on("pageerror", (e) => errors.push(e.message));
          await page.goto(`${origin}/hse/training/register`);
          await page
            .getByRole("button", { name: "HSE Training", exact: true })
            .waitFor();
          await page
            .getByRole("button", { name: "Add training", exact: true })
            .click();
          const dialog = page.getByRole("dialog");
          await dialog
            .getByLabel("Training Title", { exact: false })
            .fill("Synthetic browser training");
          await dialog
            .getByLabel("Training Date", { exact: false })
            .fill(`${new Date().getUTCFullYear()}-06-14`);
          await dialog
            .getByLabel("Training Venue / Location", { exact: false })
            .fill("Synthetic browser venue");
          await dialog
            .getByLabel("Planned Number of Participants", { exact: true })
            .fill("12");
          await dialog
            .getByRole("button", { name: "Save training", exact: true })
            .click();
          await dialog.waitFor({ state: "hidden" });
          await page
            .getByRole("button", {
              name: "Synthetic browser training",
              exact: true,
            })
            .waitFor();
          await page.reload();
          await page
            .getByRole("button", {
              name: "Synthetic browser training",
              exact: true,
            })
            .click();
          await page
            .getByRole("button", { name: "Edit training", exact: true })
            .click();
          await dialog
            .getByLabel("Training Date", { exact: false })
            .fill(`${new Date().getUTCFullYear()}-07-21`);
          await dialog
            .getByLabel("Training Status", { exact: true })
            .selectOption("Scheduled");
          await dialog
            .getByRole("button", { name: "Save changes", exact: true })
            .click();
          await dialog.waitFor({ state: "hidden" });
          await page
            .getByLabel("Search training", { exact: true })
            .fill("browser");
          await page
            .getByLabel("Status", { exact: true })
            .selectOption("Scheduled");
          await page
            .getByRole("button", {
              name: "Synthetic browser training",
              exact: true,
            })
            .waitFor();
          await page.goto(`${origin}/hse/training/planner`);
          await page.getByLabel("Month", { exact: true }).selectOption("7");
          const date = `${new Date().getUTCFullYear()}-07-21`;
          await page
            .locator(`[data-date="${date}"]`)
            .getByRole("button", {
              name: "Synthetic browser training",
              exact: true,
            })
            .waitFor();
          await page
            .getByRole("button", { name: `Select ${date}`, exact: true })
            .click();
          await page
            .getByRole("button", { name: "Schedule on this date", exact: true })
            .click();
          assert.equal(
            await dialog
              .getByLabel("Training Date", { exact: false })
              .inputValue(),
            date,
          );
          await dialog
            .getByRole("button", { name: "Cancel", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Yearly", exact: true })
            .click();
          await page
            .getByRole("button", { name: /July.*1 sessions/ })
            .waitFor();
          await page
            .getByRole("button", { name: "Next period", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Previous period", exact: true })
            .click();
          await page.goto(`${origin}/hse/training/overview`);
          await page
            .getByTestId("training-kpi-0")
            .filter({ hasText: "3" })
            .waitFor();
          await page.getByLabel("Month", { exact: true }).selectOption("7");
          await page
            .getByTestId("training-kpi-0")
            .filter({ hasText: "1" })
            .waitFor();
          const kpis = page.locator('[data-testid^="training-kpi-"]');
          assert.equal(await kpis.count(), 5);
          const labels = [
            "Total Training Sessions",
            "Completed Training Sessions",
            "Upcoming Training Sessions",
            "Total Training Attendances",
            "Hours of Training",
          ];
          const grid = page
            .locator("div.grid")
            .filter({ has: page.getByTestId("training-kpi-4") })
            .last();
          assert.deepEqual(
            await grid.locator("p.uppercase").allTextContents(),
            labels,
          );
          assert.equal(
            await page
              .getByText("Cancelled Training Sessions", { exact: true })
              .count(),
            0,
          );
          assert.equal(
            await page
              .getByText("Unique Participants", { exact: true })
              .count(),
            0,
          );
          assert.equal(
            await page.getByTestId("training-kpi-4").textContent(),
            "0",
          );
          await page.evaluate("document.fonts.ready");
          const boxes = await Promise.all(
            labels.map((_, i) =>
              page.getByTestId(`training-kpi-${i}`).boundingBox(),
            ),
          );
          assert.ok(
            boxes.every((box) => box && Math.abs(box.y - boxes[0]!.y) <= 1),
            JSON.stringify(boxes),
          );
          const tiles = await grid.locator(":scope > div").all();
          const tileBoxes = await Promise.all(
            tiles.map((tile) => tile.boundingBox()),
          );
          assert.equal(tileBoxes.length, 5);
          assert.ok(
            tileBoxes.every(
              (box) =>
                box &&
                box.y === tileBoxes[0]!.y &&
                box.height === tileBoxes[0]!.height &&
                Math.abs(box.width - tileBoxes[0]!.width) < 1,
            ),
          );
          await page.getByLabel("Year", { exact: true }).selectOption("2024");
          await page.getByLabel("Month", { exact: true }).selectOption("");
          await page
            .getByTestId("training-kpi-4")
            .filter({ hasText: "Not Available" })
            .waitFor();
          await page
            .getByRole("status")
            .filter({ hasText: "Duration information is incomplete for 1" })
            .waitFor();
          hoursRecords[0] = await editHoursRecord(hoursRecords[0], {
            startTime: "09:00",
            endTime: "11:30",
          });
          await page
            .getByTestId("training-kpi-4")
            .filter({ hasText: "8" })
            .waitFor({ timeout: 12000 });
          hoursRecords[3] = await editHoursRecord(hoursRecords[3], {
            status: "Completed",
          });
          await page
            .getByTestId("training-kpi-4")
            .filter({ hasText: "14" })
            .waitFor({ timeout: 12000 });
          await page
            .getByTestId("training-kpi-1")
            .filter({ hasText: "4" })
            .waitFor();
          await page
            .getByLabel("Category", { exact: true })
            .selectOption("External Training");
          await page
            .getByTestId("training-kpi-4")
            .filter({ hasText: "1.5" })
            .waitFor();
          assert.equal(
            await page.getByTestId("training-kpi-0").textContent(),
            "1",
          );
          await page.getByLabel("Category", { exact: true }).selectOption("");
          await page
            .getByTestId("training-kpi-4")
            .filter({ hasText: "14" })
            .waitFor();
          const shots = path.join(
            root,
            "artifacts/test-results/training-overview",
          );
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
          await page.setViewportSize({ width: 390, height: 844 });
          await page.reload();
          await page.getByTestId("training-kpi-0").waitFor();
          assert.equal(
            await page.locator('[data-testid^="training-kpi-"]').count(),
            5,
          );
          assert.ok(
            await page.evaluate(
              "document.documentElement.scrollWidth <= innerWidth",
            ),
          );
          await page.screenshot({
            path: path.join(shots, "mobile-dark.png"),
            fullPage: true,
          });
          assert.deepEqual(errors, []);
          await context.close();
          const reader = await browser.newContext();
          await reader.addCookies([
            { name: "session", value: "training-test-3", url: origin },
          ]);
          const readerPage = await reader.newPage();
          await readerPage.goto(`${origin}/hse/training/register`);
          await readerPage
            .getByRole("button", { name: "Add training", exact: true })
            .waitFor();
          assert.equal(
            await readerPage
              .getByRole("button", { name: "Add training", exact: true })
              .isDisabled(),
            true,
          );
          await reader.close();
        },
      );
      await t.test(
        "existing HSE modules remain reachable and their saved rows are unchanged",
        async () => {
          for (const route of [
            "awareness-programs",
            "toolbox",
            "manpower",
            "manpower-database",
            "incidents",
            "risks",
            "inspections",
          ]) {
            const response = await fetch(
              `http://127.0.0.1:${port}/api/hse/${route}`,
              { headers: { cookie: "session=training-test-1" } },
            );
            assert.equal(
              response.status,
              200,
              `${route}: ${await response.text()}`,
            );
          }
          assert.deepEqual(
            (
              await pool!.query(
                "SELECT to_jsonb(t) AS record FROM hse_awareness_programs t",
              )
            ).rows,
            originalAwareness,
          );
          assert.deepEqual(
            (
              await pool!.query(
                "SELECT to_jsonb(t) AS record FROM hse_toolbox_meetings t",
              )
            ).rows,
            originalToolbox,
          );
          assert.equal(
            (
              await pool!.query(
                "SELECT count(*)::int AS total FROM hse_manpower_database",
              )
            ).rows[0].total,
            0,
          );
        },
      );
    } finally {
      await browser?.close();
      if (vite && vite.exitCode === null) {
        vite.kill("SIGTERM");
      }
      if (server)
        await new Promise<void>((resolve, reject) =>
          server!.close((e) => (e ? reject(e) : resolve())),
        );
      await runtimePool?.end();
      await pool?.end();
      if (started)
        execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], {
          stdio: "pipe",
        });
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
