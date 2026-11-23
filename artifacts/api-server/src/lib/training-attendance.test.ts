import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { chromium } from "playwright-core";
import {
  trainingAttendeeInputSchema,
  normalizeTrainingIdentity,
  type TrainingSession,
  type TrainingAttendanceData,
} from "@workspace/db/hse-training";

test("training participant validation normalizes identification and limits collected information", () => {
  assert.equal(normalizeTrainingIdentity(" ab-12 34 "), "AB1234");
  const valid = {
    name: "Synthetic Participant",
    identification: " pa-ss1234 ",
    company: "Synthetic Co",
    participantType: "External Participant",
  };
  assert.equal(
    trainingAttendeeInputSchema.parse(valid).identification,
    "PASS1234",
  );
  for (const patch of [
    { name: " " },
    { company: " " },
    { identification: " " },
    { identification: "ab.c123" },
    { identification: "A" },
    { identification: "X".repeat(61) },
    { participantType: "invalid" },
    { manpowerId: 123 },
    { status: "Present" },
  ])
    assert.equal(
      trainingAttendeeInputSchema.safeParse({ ...valid, ...patch }).success,
      false,
      JSON.stringify(patch),
    );
});

test(
  "training QR attendance: isolated database, public APIs, staff controls and mobile browsers",
  { timeout: 240_000 },
  async (t) => {
    const root = path.resolve(import.meta.dirname, "../../../..");
    const directory = mkdtempSync(path.join(tmpdir(), "training-qr-test-"));
    const data = path.join(directory, "data");
    const uiPort = 24471;
    let started = false;
    let setup: pg.Pool | undefined;
    let runtimePool: pg.Pool | undefined;
    let server: ReturnType<import("express").Express["listen"]> | undefined;
    let vite: ChildProcess | undefined;
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      execFileSync(
        "initdb",
        ["-D", data, "-U", "training_qr_test", "--auth=trust", "--no-locale"],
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
          `-k ${directory} -p 55471 -c listen_addresses=''`,
          "-w",
          "start",
        ],
        { stdio: "pipe" },
      );
      started = true;
      const url = new URL(
        "postgresql://training_qr_test@127.0.0.1:55471/postgres",
      );
      url.searchParams.set("host", directory);
      // Only the throwaway cluster is reachable through either application DB variable.
      process.env.APP_DATABASE_URL = url.href;
      process.env.DATABASE_URL = url.href;
      process.env.PREVIEW_OPEN_ACCESS = "false";
      process.env.HSE_PUBLIC_APP_URL = "https://hse.example.test";
      execFileSync(
        "pnpm",
        ["--filter", "@workspace/db", "exec", "drizzle-kit", "push", "--force"],
        { cwd: root, env: process.env, stdio: "pipe" },
      );
      setup = new pg.Pool({ connectionString: url.href });
      // Verify the migration creates its own tables/checks, independently of Drizzle push.
      await setup.query(
        "DROP TABLE hse_training_attendance_audit, hse_training_attendance, hse_training_registration, hse_training_attendance_rate_limits",
      );
      const migration = readFileSync(
        path.join(root, "lib/db/migrations/012_hse_training_qr_attendance.sql"),
        "utf8",
      );
      await setup.query(migration);
      await setup.query(migration);
      await setup.query(`INSERT INTO users(id,first_name,last_name,email,password_hash,phone,company_type,department,status,role,module_access,module_view_only)
      VALUES (1,'Synthetic','HSE','qr-admin@example.test','!SSO','','lenog','Operation','approved','hse_super_admin','{hse}','{}'),
      (2,'Synthetic','Writer','qr-writer@example.test','!SSO','','lenog','Operation','approved','user','{hse}','{}'),
      (3,'Synthetic','Reader','qr-reader@example.test','!SSO','','lenog','Operation','approved','user','{hse}','{hse}'),
      (4,'Synthetic','Denied','qr-denied@example.test','!SSO','','lenog','Finance','approved','user','{}','{}'),
      (5,'Synthetic','Pending','qr-pending@example.test','!SSO','','lenog','Operation','pending','super_admin','{hse}','{}');
      INSERT INTO sessions(token,user_id,expires_at) SELECT 'synthetic-qr-session-'||id,id,now()+interval '1 hour' FROM users;
      INSERT INTO hse_manpower_database(id,name,nric,phone,position,specification) VALUES
      (101,'Synthetic matched profile','PASS-1234','','Synthetic engineer','plant_entry'),
      (102,'Synthetic different profile','OTHER-1234','','Synthetic engineer','plant_entry');
      INSERT INTO hse_toolbox_meetings(meeting_date,topics,attendance_token,attendance_open)
      VALUES ('2026-01-01','["Synthetic legacy toolbox"]','synthetic-legacy-qr-token',false);
      INSERT INTO hse_toolbox_attendees(meeting_id,name,nric,manpower_type) VALUES(1,'Synthetic legacy attendee','LEGACY001','contract');`);
      const manpowerBefore = (
        await setup.query(
          "SELECT to_jsonb(t) AS row FROM hse_manpower_database t ORDER BY id",
        )
      ).rows;
      const legacyToolbox = (
        await setup.query(
          "SELECT to_jsonb(t) AS row FROM hse_toolbox_attendees t WHERE meeting_id=1",
        )
      ).rows;
      const { applyStartupMigrations } = await import("./startup-migrations");
      await applyStartupMigrations(setup);
      await applyStartupMigrations(setup);
      const app = (await import("../app")).default;
      runtimePool = (await import("@workspace/db")).pool;
      const service = await import("./hse-training-attendance");
      server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const port = (server.address() as { port: number }).port;
      const origin = `http://127.0.0.1:${port}`;
      const ui = `http://127.0.0.1:${uiPort}`;
      const req = (
        route: string,
        method = "GET",
        body?: unknown,
        user: number | null = 1,
      ) =>
        fetch(`${origin}/api${route}`, {
          method,
          headers: {
            "content-type": "application/json",
            ...(user ? { cookie: `session=synthetic-qr-session-${user}` } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      const create = async (title: string) => {
        const response = await req(
          "/hse/training",
          "POST",
          {
            title,
            category: "HSE Awareness",
            trainingDate: `${new Date().getUTCFullYear()}-06-14`,
            venue: "Synthetic training venue",
            trainer: "Synthetic trainer",
            organizer: "Synthetic organizer",
            status: "Scheduled",
            plannedParticipants: 25,
          },
          2,
        );
        assert.equal(response.status, 201, await response.clone().text());
        return (await response.json()) as TrainingSession;
      };
      const first = await create("Synthetic QR training one");
      const second = await create("Synthetic QR training two");
      const base = `/hse/training/${first.id}/attendance`;
      const firstAttendee = {
        name: "Synthetic QR Participant",
        identification: "pass-1234",
        company: "Synthetic Co",
        position: "Synthetic engineer",
        participantType: "Contract Manpower",
      };
      let token = "";
      let token2 = "";
      let attendanceId = "";
      const publicPath = () => `/public/training/${token}`;
      const list = async (filters = "") => {
        const response = await req(`${base}${filters}`);
        assert.equal(response.status, 200, await response.clone().text());
        return (await response.json()) as TrainingAttendanceData;
      };
      const statistics = async () =>
        (await (
          await req(
            `/hse/training/statistics?year=${new Date().getUTCFullYear()}`,
          )
        ).json()) as { totalAttendances: number; uniqueParticipants: number };
      await t.test(
        "configured public address is required and rejects preview/unsafe origins",
        async () => {
          for (const value of [
            undefined,
            "not-a-url",
            "http://public.example.test",
            "https://preview.replit.dev",
            "https://user:secret@hse.example.test",
            "https://hse.example.test/?secret=test",
          ]) {
            if (value === undefined) delete process.env.HSE_PUBLIC_APP_URL;
            else process.env.HSE_PUBLIC_APP_URL = value;
            assert.throws(
              () => service.publicTrainingAttendanceUrl("synthetic"),
              /HSE_PUBLIC_APP_URL/,
            );
            const response = await req(`${base}/qr`, "POST", {}, 2);
            assert.equal(response.status, 503);
          }
          assert.equal(
            (
              await setup!.query(
                "SELECT count(*)::int AS n FROM hse_training_registration",
              )
            ).rows[0].n,
            0,
          );
          process.env.HSE_PUBLIC_APP_URL = "https://hse.example.test/hse/";
          assert.equal(
            service.publicTrainingAttendanceUrl("synthetic"),
            "https://hse.example.test/hse/training-attendance/synthetic",
          );
          process.env.HSE_PUBLIC_APP_URL = "https://hse.example.test";
        },
      );
      await t.test(
        "QR generation creates distinct stable unguessable tokens, closed by default",
        async () => {
          const generated = await req(`${base}/qr`, "POST", {}, 2);
          assert.equal(generated.status, 200);
          const data = (await generated.json()) as { attendanceUrl: string };
          assert.match(
            data.attendanceUrl,
            /^https:\/\/hse\.example\.test\/training-attendance\/[a-f0-9]{64}$/,
          );
          assert.ok(!data.attendanceUrl.includes(first.id));
          token = data.attendanceUrl.split("/").at(-1)!;
          assert.equal(
            (
              (await (await req(`${base}/qr`, "POST", {}, 2)).json()) as {
                attendanceUrl: string;
              }
            ).attendanceUrl,
            data.attendanceUrl,
          );
          const generated2 = (await (
            await req(`/hse/training/${second.id}/attendance/qr`, "POST", {}, 2)
          ).json()) as { attendanceUrl: string };
          token2 = generated2.attendanceUrl.split("/").at(-1)!;
          assert.notEqual(token, token2);
          assert.equal((await list()).registration.attendanceOpen, false);
          assert.equal(
            (await req(`${publicPath()}/attend`, "POST", firstAttendee, null))
              .status,
            403,
          );
          assert.equal(
            (
              await req(
                `${base}/registration`,
                "PATCH",
                { attendanceOpen: true },
                2,
              )
            ).status,
            200,
          );
          assert.equal(
            (
              await req(
                `/hse/training/${second.id}/attendance/registration`,
                "PATCH",
                { attendanceOpen: true },
                2,
              )
            ).status,
            200,
          );
        },
      );
      await t.test(
        "public data is minimal and validates submissions without leaking personal data",
        async () => {
          const response = await req(publicPath(), "GET", undefined, null);
          assert.equal(response.status, 200);
          assert.equal(response.headers.get("cache-control"), "no-store");
          const data = (await response.json()) as Record<string, unknown>;
          assert.deepEqual(
            Object.keys(data).sort(),
            [
              "title",
              "trainingDate",
              "venue",
              "trainer",
              "organizer",
              "attendanceOpen",
            ].sort(),
          );
          assert.equal(
            (await req("/public/training/invalid", "GET", undefined, null))
              .status,
            404,
          );
          assert.equal(
            (
              await req(
                `${publicPath()}/attend`,
                "POST",
                { ...firstAttendee, company: "" },
                null,
              )
            ).status,
            400,
          );
          assert.equal(
            (
              await req(
                `${publicPath()}/attend`,
                "POST",
                { ...firstAttendee, manpowerId: 101 },
                null,
              )
            ).status,
            400,
          );
          assert.equal(
            (
              await req(
                `${publicPath()}/attend`,
                "POST",
                { ...firstAttendee, status: "Cancelled" },
                null,
              )
            ).status,
            400,
          );
        },
      );
      await t.test(
        "concurrent duplicate submissions create one attendee; another session accepts the same person",
        async () => {
          const responses = await Promise.all(
            Array.from({ length: 4 }, () =>
              req(`${publicPath()}/attend`, "POST", firstAttendee, null),
            ),
          );
          assert.equal(responses.filter((r) => r.status === 201).length, 1);
          assert.equal(responses.filter((r) => r.status === 409).length, 3);
          const successful = await responses
            .find((r) => r.status === 201)!
            .json();
          assert.deepEqual(successful, { ok: true });
          const duplicate = await req(
            `${publicPath()}/attend`,
            "POST",
            {
              ...firstAttendee,
              identification: " PASS 1234 ",
              name: "Attempted overwrite",
            },
            null,
          );
          assert.equal(duplicate.status, 409);
          const message = await duplicate.text();
          assert.match(message, /already been recorded/);
          assert.ok(!message.includes("PASS1234"));
          assert.ok(!message.includes(firstAttendee.name));
          const current = await list();
          assert.equal(current.summary.registered, 1);
          assert.equal(current.summary.confirmed, 1);
          assert.equal(current.attendees[0].name, firstAttendee.name);
          assert.equal(current.attendees[0].identification, "PASS1234");
          assert.equal(current.attendees[0].manpowerId, null);
          attendanceId = current.attendees[0].id;
          assert.equal(
            (
              await req(
                `/public/training/${token2}/attend`,
                "POST",
                firstAttendee,
                null,
              )
            ).status,
            201,
          );
          assert.deepEqual(await statistics(), {
            ...(await statistics()),
            totalAttendances: 2,
            uniqueParticipants: 1,
          });
          await assert.rejects(
            setup!.query(
              "INSERT INTO hse_training_attendance(session_id,name,identification,company,participant_type,source) VALUES($1,'Synthetic','PASS1234','Synthetic','External Participant','Manual')",
              [first.id],
            ),
            /unique/i,
          );
        },
      );
      await t.test(
        "management endpoints enforce existing permissions, including exports and manpower data",
        async () => {
          for (const user of [null, 3, 4, 5]) {
            const code = user === null ? 401 : 403;
            for (const [path, method, body] of [
              [`${base}/qr`, "POST", {}],
              [`${base}/registration`, "PATCH", { attendanceOpen: false }],
              [base, "POST", { participant: firstAttendee }],
              [
                `${base}/${attendanceId}`,
                "PATCH",
                { status: "Cancelled", expectedStatus: "Present" },
              ],
              [
                `${base}/${attendanceId}/manpower`,
                "PATCH",
                { manpowerId: 101 },
              ],
            ] as const)
              assert.equal(
                (await req(path, method, body, user)).status,
                code,
                `${user} ${method} ${path}`,
              );
            if (user !== 3)
              for (const path of [
                base,
                `${base}/export`,
                `${base}/${attendanceId}/manpower-matches`,
              ])
                assert.equal(
                  (await req(path, "GET", undefined, user)).status,
                  code,
                );
          }
          assert.equal((await req(base, "GET", undefined, 3)).status, 200);
          assert.equal(
            (await req(`${base}/export`, "GET", undefined, 3)).status,
            200,
          );
          assert.equal(
            (
              await req(
                `/hse/training/${second.id}/attendance/${attendanceId}/manpower-matches`,
              )
            ).status,
            404,
          );
        },
      );
      await t.test(
        "manual attendance, status correction and cancellation update totals without changing planned estimates",
        async () => {
          assert.equal(
            (
              await req(
                base,
                "POST",
                {
                  participant: {
                    ...firstAttendee,
                    name: "Synthetic Pending",
                    identification: "PENDING123",
                    participantType: "LENOG Staff",
                  },
                  status: "Pending",
                },
                2,
              )
            ).status,
            201,
          );
          assert.equal(
            (await req(base, "POST", { participant: firstAttendee }, 2)).status,
            409,
          );
          let current = await list();
          assert.equal(current.summary.registered, 2);
          assert.equal(current.summary.confirmed, 1);
          assert.equal(current.summary.byType["LENOG Staff"], 1);
          const pending = current.attendees.find(
            (a) => a.status === "Pending",
          )!;
          assert.equal(
            (
              await req(
                `${base}/${pending.id}`,
                "PATCH",
                { status: "Present", expectedStatus: "Pending" },
                2,
              )
            ).status,
            200,
          );
          assert.equal(
            (
              await req(
                `${base}/${pending.id}`,
                "PATCH",
                { status: "Absent", expectedStatus: "Pending" },
                2,
              )
            ).status,
            409,
          );
          assert.equal((await list()).summary.confirmed, 2);
          assert.equal(
            (
              await req(
                `${base}/${pending.id}`,
                "PATCH",
                { status: "Cancelled", expectedStatus: "Present" },
                2,
              )
            ).status,
            200,
          );
          current = await list();
          assert.equal(current.summary.registered, 1);
          assert.equal(current.summary.confirmed, 1);
          assert.equal(current.attendees.length, 2);
          assert.equal(
            (
              (await (
                await req(`/hse/training/${first.id}`)
              ).json()) as TrainingSession
            ).plannedParticipants,
            25,
          );
          assert.equal((await statistics()).totalAttendances, 2);
          assert.equal((await statistics()).uniqueParticipants, 1);
        },
      );
      await t.test(
        "manpower matching is authorized, explicit, exact and never creates profiles",
        async () => {
          const matchesResponse = await req(
            `${base}/${attendanceId}/manpower-matches`,
          );
          const matches = (await matchesResponse.json()) as {
            id: number;
            name: string;
            position: string;
          }[];
          assert.equal(matches.length, 1);
          assert.equal(matches[0].id, 101);
          assert.deepEqual(Object.keys(matches[0]).sort(), [
            "id",
            "name",
            "position",
          ]);
          assert.equal(
            (
              await req(
                `${base}/${attendanceId}/manpower`,
                "PATCH",
                { manpowerId: 102 },
                2,
              )
            ).status,
            400,
          );
          assert.equal(
            (
              await req(
                `${base}/${attendanceId}/manpower`,
                "PATCH",
                { manpowerId: 101 },
                2,
              )
            ).status,
            200,
          );
          assert.equal(
            (await list()).attendees.find((a) => a.id === attendanceId)
              ?.manpowerId,
            101,
          );
          assert.deepEqual(
            (
              await setup!.query(
                "SELECT to_jsonb(t) AS row FROM hse_manpower_database t ORDER BY id",
              )
            ).rows,
            manpowerBefore,
          );
        },
      );
      await t.test(
        "filtered attendance export includes timestamps and protects spreadsheet formula cells",
        async () => {
          assert.equal(
            (
              await req(
                base,
                "POST",
                {
                  participant: {
                    ...firstAttendee,
                    name: '=HYPERLINK("https://example.test")',
                    identification: "EXPORT123",
                    company: "+Synthetic",
                    participantType: "External Participant",
                  },
                  status: "Present",
                },
                2,
              )
            ).status,
            201,
          );
          const response = await req(
            `${base}/export?status=Present&participantType=External+Participant`,
          );
          assert.equal(response.status, 200);
          assert.match(
            response.headers.get("content-disposition") || "",
            /attendance\.csv/,
          );
          assert.match(response.headers.get("content-type") || "", /text\/csv/);
          const csv = await response.text();
          assert.match(csv, /Registered At \(UTC\)/);
          assert.match(csv, /"'=HYPERLINK/);
          assert.match(csv, /"'\+Synthetic"/);
          assert.ok(!csv.includes("PASS1234"));
          assert.ok(!csv.includes("PENDING123"));
        },
      );
      await t.test(
        "closing and cancelling training immediately reject new public attendance and preserve audit",
        async () => {
          assert.equal(
            (
              await req(
                `${base}/registration`,
                "PATCH",
                { attendanceOpen: false },
                2,
              )
            ).status,
            200,
          );
          const before = (
            await setup!.query(
              "SELECT count(*)::int AS n FROM hse_training_attendance",
            )
          ).rows[0].n;
          const closed = await req(
            `${publicPath()}/attend`,
            "POST",
            { ...firstAttendee, identification: "CLOSED123" },
            null,
          );
          assert.equal(closed.status, 403);
          assert.equal(
            ((await closed.json()) as { error: string }).error,
            service.ATTENDANCE_CLOSED,
          );
          assert.equal(
            (
              await setup!.query(
                "SELECT count(*)::int AS n FROM hse_training_attendance",
              )
            ).rows[0].n,
            before,
          );
          await req(
            `${base}/registration`,
            "PATCH",
            { attendanceOpen: true },
            2,
          );
          const state = (await (
            await req(`/hse/training/${first.id}`)
          ).json()) as TrainingSession;
          assert.equal(
            (
              await req(
                `/hse/training/${first.id}/status`,
                "PATCH",
                { status: "Cancelled", version: state.version },
                2,
              )
            ).status,
            200,
          );
          assert.equal((await list()).summary.confirmed, 0);
          assert.equal((await statistics()).totalAttendances, 1);
          const cancelled = await req(
            `${publicPath()}/attend`,
            "POST",
            { ...firstAttendee, identification: "CANCELLED123" },
            null,
          );
          assert.equal(cancelled.status, 403);
          const changed = (await (
            await req(`/hse/training/${first.id}`)
          ).json()) as TrainingSession;
          assert.equal(
            (
              await req(
                `/hse/training/${first.id}/status`,
                "PATCH",
                { status: "Scheduled", version: changed.version },
                2,
              )
            ).status,
            200,
          );
          assert.equal(
            (await list()).registration.attendanceOpen,
            false,
            "Rescheduling cancelled training does not silently reopen attendance",
          );
          const auditBefore = (
            await setup!.query(
              "SELECT count(*)::int AS n FROM hse_training_attendance_audit",
            )
          ).rows[0].n;
          for (const query of [
            "UPDATE hse_training_attendance_audit SET action='changed'",
            "DELETE FROM hse_training_attendance_audit",
            "TRUNCATE hse_training_attendance_audit",
          ])
            await assert.rejects(setup!.query(query), /immutable/);
          await setup!.query(migration);
          assert.equal(
            (
              await setup!.query(
                "SELECT count(*)::int AS n FROM hse_training_attendance_audit",
              )
            ).rows[0].n,
            auditBefore,
          );
          assert.ok(
            (
              await setup!.query(
                "SELECT 1 FROM hse_training_attendance_audit WHERE action='QR_REGISTER' AND actor_id IS NULL",
              )
            ).rowCount,
          );
          await req(
            `${base}/registration`,
            "PATCH",
            { attendanceOpen: true },
            2,
          );
        },
      );
      await t.test(
        "database-backed public rate limiting rejects excess attempts without writes",
        async () => {
          const key = createHash("sha256")
            .update("submit:ip:127.0.0.1")
            .digest("hex");
          await setup!.query(
            "INSERT INTO hse_training_attendance_rate_limits(key,attempts,expires_at) VALUES($1,60,now()+interval '1 minute') ON CONFLICT(key) DO UPDATE SET attempts=60,expires_at=now()+interval '1 minute'",
            [key],
          );
          const response = await req(
            `${publicPath()}/attend`,
            "POST",
            { ...firstAttendee, identification: "RATELIMIT123" },
            null,
          );
          assert.equal(response.status, 429);
          assert.ok(Number(response.headers.get("retry-after")) > 0);
          assert.equal(
            (
              await setup!.query(
                "SELECT count(*)::int AS n FROM hse_training_attendance WHERE identification='RATELIMIT123'",
              )
            ).rows[0].n,
            0,
          );
          await setup!.query("DELETE FROM hse_training_attendance_rate_limits");
        },
      );
      await t.test(
        "mobile public registration and staff polling, QR download, CSV export and closed form",
        async () => {
          process.env.HSE_PUBLIC_APP_URL = ui;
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
          vite.stdout!.on("data", (chunk) => {
            output += chunk;
          });
          vite.stderr!.on("data", (chunk) => {
            output += chunk;
          });
          for (let attempt = 0; ; attempt++) {
            try {
              if ((await fetch(ui)).ok) break;
            } catch {
              /* Vite startup */
            }
            if (attempt > 150) throw new Error(output);
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          browser = await chromium.launch({
            executablePath:
              process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
              "/repl/tools/bin/chromium",
            headless: true,
            args: ["--no-sandbox"],
          });
          const admin = await browser.newContext({
            viewport: { width: 1440, height: 1000 },
          });
          await admin.addCookies([
            { name: "session", value: "synthetic-qr-session-1", url: ui },
          ]);
          const page = await admin.newPage();
          const errors: string[] = [];
          page.on("pageerror", (error) => errors.push(error.message));
          await page.goto(`${ui}/hse/training/attendance`);
          await page
            .getByRole("button", { name: first.title, exact: true })
            .click();
          const dialog = page.getByRole("dialog");
          await dialog
            .getByRole("button", { name: "View QR Code", exact: true })
            .click();
          await dialog.locator("canvas").waitFor();
          const downloadPromise = page.waitForEvent("download");
          await dialog
            .getByRole("button", { name: "Download QR Code", exact: true })
            .click();
          const download = await downloadPromise;
          assert.match(download.suggestedFilename(), /attendance-qr\.png$/);
          await admin.grantPermissions(["clipboard-read", "clipboard-write"], {
            origin: ui,
          });
          await dialog
            .getByRole("button", { name: "Copy Attendance Link", exact: true })
            .click();
          assert.equal(
            await page.evaluate("navigator.clipboard.readText()"),
            `${ui}/training-attendance/${token}`,
          );
          const printPromise = page.waitForEvent("popup");
          await dialog
            .getByRole("button", { name: "Print QR Code", exact: true })
            .click();
          const printWindow = await printPromise;
          await printWindow
            .getByAltText("Training attendance QR code")
            .waitFor();
          await printWindow.close();
          const baseline = (await list()).summary.confirmed;
          const phone = await browser.newContext({
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
            userAgent:
              "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36",
          });
          const mobile = await phone.newPage();
          mobile.on("pageerror", (error) => errors.push(error.message));
          await mobile.goto(`${ui}/training-attendance/${token}`);
          await mobile
            .getByLabel("Full Name", { exact: false })
            .fill("Synthetic Mobile Participant");
          await mobile
            .getByLabel("NRIC / Passport No.", { exact: false })
            .fill("MOBILE1234");
          await mobile
            .getByLabel("Company", { exact: false })
            .fill("Synthetic Mobile Co");
          await mobile
            .getByLabel("External Participant", { exact: true })
            .check();
          assert.ok(
            (await mobile
              .locator("body")
              .evaluate(
                (element) =>
                  (element as unknown as { scrollWidth: number }).scrollWidth,
              )) <= 390,
            "Mobile form fits the viewport",
          );
          const results = path.join(root, "artifacts/test-results");
          mkdirSync(results, { recursive: true });
          await mobile.screenshot({
            path: path.join(results, "training-qr-mobile-form.png"),
            fullPage: true,
          });
          await mobile
            .getByRole("button", { name: "Submit Attendance", exact: true })
            .click();
          await mobile
            .getByText(
              "Attendance Successfully Recorded. Thank you for attending this HSE Training.",
              { exact: true },
            )
            .waitFor();
          await dialog
            .getByTestId("training-confirmed-count")
            .filter({ hasText: String(baseline + 1) })
            .waitFor({ timeout: 12000 });
          await dialog
            .getByRole("row")
            .filter({ hasText: "Synthetic Mobile Participant" })
            .waitFor();
          const exportPromise = page.waitForEvent("download");
          await dialog
            .getByRole("button", {
              name: "Export Attendance (CSV)",
              exact: true,
            })
            .click();
          assert.match(
            (await exportPromise).suggestedFilename(),
            /attendance\.csv$/,
          );
          await page.screenshot({
            path: path.join(results, "training-qr-staff.png"),
            fullPage: true,
          });
          await mobile.reload();
          await mobile
            .getByLabel("Full Name", { exact: false })
            .fill("Synthetic Duplicate");
          await mobile
            .getByLabel("NRIC / Passport No.", { exact: false })
            .fill("mobile-1234");
          await mobile
            .getByLabel("Company", { exact: false })
            .fill("Synthetic Co");
          await mobile
            .getByLabel("External Participant", { exact: true })
            .check();
          await mobile
            .getByRole("button", { name: "Submit Attendance", exact: true })
            .click();
          await mobile
            .getByRole("alert")
            .filter({ hasText: "already been recorded" })
            .waitFor();
          await dialog
            .getByRole("button", { name: "Close Attendance", exact: true })
            .click();
          await dialog
            .getByRole("button", { name: "Open Attendance", exact: true })
            .waitFor();
          await mobile.reload();
          await mobile
            .getByText(service.ATTENDANCE_CLOSED, { exact: true })
            .waitFor();
          assert.equal(
            await mobile
              .getByRole("button", { name: "Submit Attendance", exact: true })
              .count(),
            0,
          );
          const ios = await browser.newContext({
            viewport: { width: 375, height: 812 },
            isMobile: true,
            hasTouch: true,
            userAgent:
              "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1",
          });
          const iosPage = await ios.newPage();
          await iosPage.goto(`${ui}/training-attendance/${token2}`);
          await iosPage
            .getByLabel("Full Name", { exact: false })
            .fill("Synthetic iOS Participant");
          await iosPage
            .getByLabel("NRIC / Passport No.", { exact: false })
            .fill("IOS1234");
          await iosPage
            .getByLabel("Company", { exact: false })
            .fill("Synthetic iOS Co");
          await iosPage.getByLabel("LENOG Staff", { exact: true }).check();
          await iosPage
            .getByRole("button", { name: "Submit Attendance", exact: true })
            .click();
          await iosPage
            .getByText(
              "Attendance Successfully Recorded. Thank you for attending this HSE Training.",
              { exact: true },
            )
            .waitFor();
          assert.deepEqual(errors, []);
          await phone.close();
          await ios.close();
          await page
            .getByRole("dialog")
            .getByRole("button", { name: "Close", exact: true })
            .click();
          await page.goto(`${ui}/hse/training/overview`);
          const totals = await statistics();
          await page
            .getByTestId("training-kpi-3")
            .filter({ hasText: String(totals.totalAttendances) })
            .waitFor();
          assert.equal(
            await page.locator('[data-testid^="training-kpi-"]').count(),
            5,
          );
          assert.equal(
            await page
              .getByText("Unique Participants", { exact: true })
              .count(),
            0,
          );
          await admin.close();
          const reader = await browser.newContext();
          await reader.addCookies([
            { name: "session", value: "synthetic-qr-session-3", url: ui },
          ]);
          const readPage = await reader.newPage();
          await readPage.goto(`${ui}/hse/training/attendance`);
          await readPage
            .getByRole("button", { name: first.title, exact: true })
            .click();
          const readDialog = readPage.getByRole("dialog");
          assert.equal(
            await readDialog
              .getByRole("button", {
                name: "Add Manual Attendance",
                exact: true,
              })
              .isDisabled(),
            true,
          );
          await reader.close();
        },
      );
      await t.test(
        "existing Toolbox QR API and shared mobile/QR components remain operational",
        async () => {
          const created = await req("/hse/toolbox", "POST", {
            meetingDate: "2026-11-01",
            topics: ["Synthetic Toolbox regression"],
            location: "Synthetic site",
          });
          assert.equal(created.status, 201, await created.clone().text());
          const toolbox = (await created.json()) as {
            id: number;
            attendanceToken: string;
          };
          const publicToolbox = `/public/toolbox/${toolbox.attendanceToken}`;
          assert.equal(
            (await req(publicToolbox, "GET", undefined, null)).status,
            200,
          );
          const input = {
            name: "Synthetic Toolbox Participant",
            nric: "TOOLBOX123",
            company: "Synthetic Co",
            manpowerType: "contract",
          };
          assert.equal(
            (await req(`${publicToolbox}/attend`, "POST", input, null)).status,
            201,
          );
          assert.equal(
            (
              await req(
                `${publicToolbox}/attend`,
                "POST",
                { ...input, name: "Synthetic corrected" },
                null,
              )
            ).status,
            201,
          );
          assert.equal(
            (
              await setup!.query(
                "SELECT count(*)::int AS n FROM hse_toolbox_attendees WHERE meeting_id=$1",
                [toolbox.id],
              )
            ).rows[0].n,
            1,
          );
          assert.equal(
            (
              await req(`/hse/toolbox/${toolbox.id}`, "PATCH", {
                attendanceOpen: false,
              })
            ).status,
            200,
          );
          assert.equal(
            (
              await req(
                `${publicToolbox}/attend`,
                "POST",
                { ...input, nric: "TOOLBOXNEW" },
                null,
              )
            ).status,
            403,
          );
          assert.deepEqual(
            (
              await setup!.query(
                "SELECT to_jsonb(t) AS row FROM hse_toolbox_attendees t WHERE meeting_id=1",
              )
            ).rows,
            legacyToolbox,
          );
          assert.deepEqual(
            (
              await setup!.query(
                "SELECT to_jsonb(t) AS row FROM hse_manpower_database t ORDER BY id",
              )
            ).rows,
            manpowerBefore,
          );
          // Existing browser suite mocks every API call and exercises the extracted components.
          const childEnv: NodeJS.ProcessEnv = {
            ...process.env,
            TOOLBOX_BROWSER_URL: ui,
          };
          // A nested test runner must not inherit Node's child-test execution context.
          delete childEnv.NODE_TEST_CONTEXT;
          const child = spawn(
            "pnpm",
            ["--filter", "@workspace/api-server", "test:toolbox:browser"],
            {
              cwd: root,
              env: childEnv,
              stdio: "pipe",
            },
          );
          let output = "";
          child.stdout!.on("data", (chunk) => {
            output += chunk;
          });
          child.stderr!.on("data", (chunk) => {
            output += chunk;
          });
          const [code] = await once(child, "exit");
          assert.equal(code, 0, output);
          assert.match(output, /pass 1/);
          assert.match(output, /skipped 0/);
          t.diagnostic(
            "Existing Toolbox browser suite passed across its mobile widths and all six participant types.",
          );
        },
      );
    } finally {
      await browser?.close();
      if (vite && vite.exitCode === null) vite.kill("SIGTERM");
      if (server)
        await new Promise<void>((resolve, reject) =>
          server!.close((error) => (error ? reject(error) : resolve())),
        );
      await runtimePool?.end();
      await setup?.end();
      if (started)
        execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], {
          stdio: "pipe",
        });
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
