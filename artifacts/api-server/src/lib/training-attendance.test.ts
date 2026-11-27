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
  type AttendanceImportPreview,
  type TrainingSummary,
  TRAINING_PARTICIPANT_TYPES,
} from "@workspace/db/hse-training";

test("training participant validation normalizes identification and limits collected information", () => {
  assert.equal(normalizeTrainingIdentity(" ab-12 34 "), "AB1234");
  const valid = {
    name: "Synthetic Participant",
    identification: " pa-ss1234 ",
    company: "Synthetic Co",
    participantType: "Visitor",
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
    { participantType: "External Participant" },
    { participantType: "" },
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
      // CASCADE affects only this disposable cluster and removes dependent draft foreign keys.
      // Verify the migration creates its own tables/checks, independently of Drizzle push.
      await setup.query(
        "DROP TABLE hse_training_attendance_audit, hse_training_attendance, hse_training_registration, hse_training_attendance_rate_limits, hse_training_attendance_import_previews CASCADE",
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
      // Reproduce an existing installation with the original 013 already applied.
      // 014 must create its missing preview table without rewriting that journal row.
      const appliedImportSql = readFileSync(
        path.join(
          root,
          "lib/db/migrations/013_hse_training_attendance_import.sql",
        ),
        "utf8",
      );
      await setup.query(appliedImportSql);
      await setup.query(
        "CREATE TABLE hse_application_migrations(name text PRIMARY KEY,sha256 text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())",
      );
      await setup.query(
        "INSERT INTO hse_application_migrations(name,sha256) VALUES($1,$2)",
        [
          "013_hse_training_attendance_import",
          createHash("sha256").update(appliedImportSql).digest("hex"),
        ],
      );
      const recordedImportBefore = (
        await setup.query(
          "SELECT * FROM hse_application_migrations WHERE name='013_hse_training_attendance_import'",
        )
      ).rows;
      const historicalSession = (
        await setup.query(
          "INSERT INTO hse_training_sessions(title,category,training_date,venue,created_by,updated_by) VALUES('Synthetic historical type','HSE Awareness','2026-01-01','Synthetic venue',1,1) RETURNING id",
        )
      ).rows[0].id as string;
      const historicalAttendee = (
        await setup.query(
          "INSERT INTO hse_training_attendance(session_id,name,identification,company,participant_type,source) VALUES($1,'Synthetic historical attendee','LEGACYTYPE001','Synthetic Co','External Participant','Manual') RETURNING id",
          [historicalSession],
        )
      ).rows[0].id as string;
      const historicalBefore = (
        await setup.query(
          "SELECT to_jsonb(a) AS row FROM hse_training_attendance a WHERE id=$1",
          [historicalAttendee],
        )
      ).rows;
      const { applyStartupMigrations } = await import("./startup-migrations");
      await applyStartupMigrations(setup);
      await applyStartupMigrations(setup);
      assert.deepEqual(
        (
          await setup.query(
            "SELECT * FROM hse_application_migrations WHERE name='013_hse_training_attendance_import'",
          )
        ).rows,
        recordedImportBefore,
      );
      assert.equal(
        (
          await setup.query(
            "SELECT count(*)::int AS count FROM hse_application_migrations WHERE name='014_hse_training_import_previews'",
          )
        ).rows[0].count,
        1,
      );
      assert.equal(
        (
          await setup.query(
            "SELECT to_regclass('hse_training_attendance_import_previews') IS NOT NULL AS ready",
          )
        ).rows[0].ready,
        true,
      );
      assert.deepEqual(
        (
          await setup.query(
            "SELECT to_jsonb(a) AS row FROM hse_training_attendance a WHERE id=$1",
            [historicalAttendee],
          )
        ).rows,
        historicalBefore,
        "015 must preserve historical records verbatim",
      );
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
      const statistics = async (allSessions = false) =>
        (await (
          await req(
            `/hse/training/statistics?year=${new Date().getUTCFullYear()}${allSessions ? "" : "&search=Synthetic%20QR%20training"}`,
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
              "INSERT INTO hse_training_attendance(session_id,name,identification,company,participant_type,source) VALUES($1,'Synthetic','PASS1234','Synthetic','Visitor','Manual')",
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
                    participantType: "Visitor",
                  },
                  status: "Present",
                },
                2,
              )
            ).status,
            201,
          );
          const response = await req(
            `${base}/export?status=Present&participantType=Visitor`,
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
          await mobile.getByLabel("Visitor", { exact: true }).check();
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
          await mobile.getByLabel("Visitor", { exact: true }).check();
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
          const totals = await statistics(true);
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
      await t.test(
        "CSV/Excel import previews, confirmation, identity deduplication, authorization and KPI totals",
        async () => {
          const XLSX = await import("xlsx");
          const { IMPORT_COLUMNS, parseAttendanceFile } =
            await import("./training-attendance-import");
          const formulaWorkbook = XLSX.utils.book_new();
          const formulaSheet = XLSX.utils.aoa_to_sheet([
            IMPORT_COLUMNS,
            [
              "Cached formula",
              "FORM0001",
              "Synthetic Co",
              "",
              "LENOG Staff",
              "Present",
            ],
          ]);
          formulaSheet.A2 = {
            t: "s",
            v: "Cached formula",
            f: '"Cached formula"',
          };
          XLSX.utils.book_append_sheet(
            formulaWorkbook,
            formulaSheet,
            "Attendance",
          );
          assert.equal(
            parseAttendanceFile(
              XLSX.write(formulaWorkbook, { type: "buffer", bookType: "xlsx" }),
              "formulas.xlsx",
            )[0].state,
            "invalid",
          );
          assert.throws(
            () =>
              parseAttendanceFile(
                Buffer.from("not an excel workbook"),
                "fake.xlsx",
              ),
            /Unable to read/,
          );
          assert.throws(
            () => parseAttendanceFile(Buffer.from([255, 254, 0]), "bad.csv"),
            /Unable to read/,
          );
          assert.throws(
            () =>
              parseAttendanceFile(
                Buffer.from(
                  IMPORT_COLUMNS.join(",") +
                    "\n" +
                    Array(1001)
                      .fill("Test,TEST0001,Co,,LENOG Staff,Present")
                      .join("\n"),
                ),
                "large.csv",
              ),
            /1,000/,
          );
          const training = await create("Synthetic import training");
          const target = `/hse/training/${training.id}/attendance`;
          const rows = [
            IMPORT_COLUMNS,
            [
              "Synthetic Import Present",
              "IMP-0001",
              "Synthetic Co",
              "Engineer",
              "LENOG Staff",
              "Present",
            ],
            [
              "Synthetic Duplicate",
              "imp0001",
              "Synthetic Co",
              "Engineer",
              "LENOG Staff",
              "Present",
            ],
            [
              "Synthetic Absent",
              "IMP0002",
              "Synthetic Co",
              "",
              "Visitor",
              "Absent",
            ],
            ["Synthetic Invalid", "!", "", "", "Visitor", "Present"],
            [
              "=HYPERLINK(1)",
              "IMP0003",
              "Synthetic Co",
              "",
              "LENOG Staff",
              "Present",
            ],
          ];
          const workbook = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(
            workbook,
            XLSX.utils.aoa_to_sheet(rows),
            "Attendance",
          );
          const csv = Buffer.from(
            XLSX.utils.sheet_to_csv(workbook.Sheets.Attendance),
          );
          const excel = XLSX.write(workbook, {
            type: "buffer",
            bookType: "xlsx",
          }) as Buffer;
          const upload = (
            route: string,
            buffer: Buffer,
            name: string,
            proof?: string,
            user: number | null = 1,
          ) => {
            const form = new FormData();
            form.append("file", new Blob([new Uint8Array(buffer)]), name);
            if (proof) form.append("proof", proof);
            return fetch(`${origin}/api${route}`, {
              method: "POST",
              headers: user
                ? { cookie: `session=synthetic-qr-session-${user}` }
                : {},
              body: form,
            });
          };
          for (const user of [null, 3, 4, 5])
            assert.ok(
              [401, 403].includes(
                (
                  await upload(
                    `${target}/import/preview`,
                    csv,
                    "data.csv",
                    undefined,
                    user,
                  )
                ).status,
              ),
            );
          assert.equal(
            (await upload(`${target}/import/preview`, csv, "data.exe")).status,
            400,
          );
          assert.equal(
            (
              await upload(
                `${target}/import/preview`,
                Buffer.alloc(2 * 1024 * 1024 + 1, 65),
                "large.csv",
              )
            ).status,
            400,
          );
          assert.equal(
            (
              await upload(
                `${target}/import/preview`,
                Buffer.from("Wrong,Columns\nA,B"),
                "bad.csv",
              )
            ).status,
            400,
          );
          const template = await req(`${target}/import-template`);
          assert.equal(template.status, 200);
          assert.match(await template.text(), /Full Name/);
          const pre = await upload(`${target}/import/preview`, csv, "data.csv");
          assert.equal(pre.status, 200, await pre.clone().text());
          const preview = (await pre.json()) as AttendanceImportPreview;
          assert.deepEqual(preview.counts, {
            valid: 2,
            duplicate: 1,
            invalid: 2,
          });
          assert.equal(JSON.stringify(preview).includes("IMP0001"), false);
          assert.equal(
            (
              await req(target).then(
                async (r) => (await r.json()) as TrainingAttendanceData,
              )
            ).attendees.length,
            0,
          );
          const changed = await upload(
            `${target}/import/confirm`,
            excel,
            "data.xlsx",
            preview.proof,
          );
          assert.equal(changed.status, 409, await changed.clone().text());
          assert.equal(
            (
              await upload(
                `${base}/import/confirm`,
                csv,
                "data.csv",
                preview.proof,
              )
            ).status,
            409,
          );
          assert.equal(
            (
              await upload(
                `${target}/import/confirm`,
                csv,
                "data.csv",
                preview.proof,
                2,
              )
            ).status,
            409,
          );
          const confirmed = await upload(
            `${target}/import/confirm`,
            csv,
            "data.csv",
            preview.proof,
          );
          assert.equal(confirmed.status, 200, await confirmed.clone().text());
          assert.deepEqual(await confirmed.json(), {
            imported: 2,
            duplicates: 1,
            invalid: 2,
          });
          assert.equal(
            (
              await upload(
                `${target}/import/confirm`,
                csv,
                "data.csv",
                preview.proof,
              )
            ).status,
            409,
          );
          const saved = await req(target).then(
            async (r) => (await r.json()) as TrainingAttendanceData,
          );
          assert.equal(saved.summary.registered, 2);
          assert.equal(saved.summary.confirmed, 1);
          assert.equal(saved.attendees[0].source, "Import");
          const xpreview = await upload(
            `${target}/import/preview`,
            excel,
            "data.xlsx",
          ).then(async (r) => (await r.json()) as AttendanceImportPreview);
          assert.deepEqual(xpreview.counts, {
            valid: 0,
            duplicate: 3,
            invalid: 2,
          });
          const other = await create("Synthetic Excel import training");
          const otherBase = `/hse/training/${other.id}/attendance`;
          const xp = await upload(
            `${otherBase}/import/preview`,
            excel,
            "data.xlsx",
          ).then(async (r) => (await r.json()) as AttendanceImportPreview);
          const concurrentConfirmations = await Promise.all([
            upload(`${otherBase}/import/confirm`, excel, "data.xlsx", xp.proof),
            upload(`${otherBase}/import/confirm`, excel, "data.xlsx", xp.proof),
          ]);
          assert.deepEqual(
            concurrentConfirmations.map((r) => r.status).sort(),
            [200, 409],
          );
          // A manual/QR record created after preview wins without being overwritten.
          const raceSession = await create("Synthetic import concurrency");
          const raceBase = `/hse/training/${raceSession.id}/attendance`;
          const race = await upload(
            `${raceBase}/import/preview`,
            csv,
            "data.csv",
          ).then(async (r) => (await r.json()) as AttendanceImportPreview);
          const manual = {
            name: "Synthetic existing QR",
            identification: "IMP0001",
            company: "Original",
            position: "",
            participantType: "LENOG Staff",
          };
          const raceQr = await req(`${raceBase}/qr`, "POST", {}).then(
            async (r) => (await r.json()) as { attendanceUrl: string },
          );
          assert.equal(
            (
              await req(`${raceBase}/registration`, "PATCH", {
                attendanceOpen: true,
              })
            ).status,
            200,
          );
          const raceToken = raceQr.attendanceUrl.split("/").pop();
          assert.equal(
            (
              await req(
                `/public/training/${raceToken}/attend`,
                "POST",
                manual,
                null,
              )
            ).status,
            201,
          );
          const rr = await upload(
            `${raceBase}/import/confirm`,
            csv,
            "data.csv",
            race.proof,
          ).then(async (r) => (await r.json()) as { imported: number });
          assert.equal(rr.imported, 1);
          const protectedRecord = (
            await req(raceBase).then(
              async (r) => (await r.json()) as TrainingAttendanceData,
            )
          ).attendees.find(
            (a: { identification: string }) => a.identification === "IMP0001",
          );
          assert.ok(protectedRecord);
          assert.equal(protectedRecord.status, "Present");
          assert.equal(protectedRecord.source, "QR");
          assert.equal(protectedRecord.company, "Original");
          const exported = await req(`${target}/export`);
          assert.equal(exported.status, 200);
          assert.match(await exported.text(), /Import/);
          const audit = await setup!.query(
            "SELECT actor_id,after,created_at FROM hse_training_attendance_audit WHERE session_id=$1 AND action='IMPORT_ATTENDANCE'",
            [training.id],
          );
          assert.equal(audit.rows.length, 1);
          assert.equal(audit.rows[0].actor_id, 1);
          assert.equal(audit.rows[0].after.imported, 2);
          assert.ok(audit.rows[0].created_at);

          const {
            id: trainingId,
            referenceNo,
            version,
            createdAt,
            updatedAt,
            createdBy,
            updatedBy,
            archivedAt,
            ...trainingInput
          } = training;
          const completion = await req(
            `/hse/training/${training.id}`,
            "PATCH",
            { ...trainingInput, version, status: "Completed" },
          );
          assert.equal(completion.status, 200, await completion.clone().text());
          const year = new Date().getUTCFullYear();
          const analyticsResponse = await req(
            `/hse/training/analytics?year=${year}`,
          );
          assert.equal(analyticsResponse.status, 200);
          const analytics = (await analyticsResponse.json()) as {
            quality: { importedAttendances: number };
            kpis: { totalAttendances: number };
          };
          assert.ok(analytics.quality.importedAttendances >= 2);
          assert.equal(JSON.stringify(analytics).includes("IMP0001"), false);
          const performanceResponse = await req(
            `/hse/training/dashboard-summary?year=${year}`,
          );
          assert.equal(performanceResponse.status, 200);
          const performance = (await performanceResponse.json()) as {
            kpis: { totalAttendances: number };
          };
          assert.equal(JSON.stringify(performance).includes("IMP0001"), false);
          assert.ok(performance.kpis.totalAttendances >= 1);
          // Overview/Analytics aggregate all sources and never return participant identifiers.
          const overview = await req("/hse/training/statistics");
          assert.equal(overview.status, 200);
          assert.ok(
            ((await overview.json()) as TrainingSummary).totalAttendances >= 2,
          );
          const context = await browser!.newContext({
            viewport: { width: 1440, height: 1000 },
          });
          try {
            await context.addCookies([
              { name: "session", value: "synthetic-qr-session-1", url: ui },
            ]);
            const page = await context.newPage();
            await page.goto(`${ui}/hse/training/attendance`);
            await page
              .getByRole("button", { name: training.title, exact: true })
              .click();
            const dialog = page.getByRole("dialog");
            await dialog
              .getByRole("button", { name: "Import Attendance", exact: true })
              .click();
            const section = dialog.getByRole("region", {
              name: "Import Attendance",
              exact: true,
            });
            const browserCsv = Buffer.from(
              XLSX.utils.sheet_to_csv(
                XLSX.utils.aoa_to_sheet([
                  IMPORT_COLUMNS,
                  [
                    "Synthetic browser import",
                    "BROWIMP001",
                    "Synthetic Co",
                    "Engineer",
                    "LENOG Staff",
                    "Present",
                  ],
                ]),
              ),
            );
            await section.locator('input[type="file"]').setInputFiles({
              name: "synthetic.csv",
              mimeType: "text/csv",
              buffer: browserCsv,
            });
            await section
              .getByRole("button", { name: "Preview Attendance", exact: true })
              .click();
            await section
              .getByText("1 valid · 0 duplicates · 0 invalid", { exact: true })
              .waitFor();
            await section
              .getByRole("button", { name: "Confirm Import (1)", exact: true })
              .click();
            await section
              .getByRole("status")
              .filter({ hasText: "Imported 1 attendance records." })
              .waitFor();
            await dialog
              .getByRole("row")
              .filter({ hasText: "Synthetic browser import" })
              .waitFor();
            await dialog
              .getByTestId("training-confirmed-count")
              .filter({ hasText: /^\s*2\s*$/ })
              .waitFor();
          } finally {
            await context.close();
          }
        },
      );
      await t.test(
        "six current types across manual, QR, CSV/Excel, responsive radios and audited historical reclassification",
        async () => {
          assert.deepEqual(
            [...TRAINING_PARTICIPANT_TYPES],
            [
              "LENOG Staff",
              "Contract Manpower",
              "Freelance",
              "Visitor",
              "Client",
              "Vendor",
            ],
          );
          const training = await create("Synthetic six participant types");
          const target = `/hse/training/${training.id}/attendance`;
          const qr = await req(`${target}/qr`, "POST", {}).then(
            async (r) => (await r.json()) as { attendanceUrl: string },
          );
          const newToken = qr.attendanceUrl.split("/").pop()!;
          assert.equal(
            (
              await req(`${target}/registration`, "PATCH", {
                attendanceOpen: true,
              })
            ).status,
            200,
          );
          const participant = (type: string, identification: string) => ({
            name: `Synthetic ${identification}`,
            identification,
            company: "Synthetic Co",
            position: "Tester",
            participantType: type,
          });
          for (const [index, type] of TRAINING_PARTICIPANT_TYPES.entries()) {
            assert.equal(
              (
                await req(
                  target,
                  "POST",
                  {
                    participant: participant(type, `TYPEM${index}001`),
                    status: "Present",
                  },
                  2,
                )
              ).status,
              201,
            );
            assert.equal(
              (
                await req(
                  `/public/training/${newToken}/attend`,
                  "POST",
                  participant(type, `TYPEQ${index}001`),
                  null,
                )
              ).status,
              201,
            );
          }
          assert.equal(
            (
              await req(target, "POST", {
                participant: participant(
                  "External Participant",
                  "LEGACYNEW001",
                ),
                status: "Present",
              })
            ).status,
            400,
          );
          assert.equal(
            (
              await req(
                `/public/training/${newToken}/attend`,
                "POST",
                participant("External Participant", "LEGACYNEW002"),
                null,
              )
            ).status,
            400,
          );
          const XLSX = await import("xlsx");
          const { IMPORT_COLUMNS } =
            await import("./training-attendance-import");
          for (const format of ["csv", "xlsx"] as const) {
            const sheet = XLSX.utils.aoa_to_sheet([
              IMPORT_COLUMNS,
              ...TRAINING_PARTICIPANT_TYPES.map((type, i) => [
                `Synthetic ${format} ${type}`,
                `TYPE${format.toUpperCase()}${i}001`,
                "Synthetic Co",
                "Tester",
                type,
                "Present",
              ]),
              [
                "Synthetic rejected legacy",
                `REJECT${format.toUpperCase()}001`,
                "Synthetic Co",
                "",
                "External Participant",
                "Present",
              ],
            ]);
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, sheet, "Attendance");
            const buffer =
              format === "csv"
                ? Buffer.from(XLSX.utils.sheet_to_csv(sheet))
                : (XLSX.write(workbook, {
                    bookType: "xlsx",
                    type: "buffer",
                  }) as Buffer);
            const upload = (stage: string, proof?: string) => {
              const form = new FormData();
              form.append(
                "file",
                new Blob([new Uint8Array(buffer)]),
                `synthetic.${format}`,
              );
              if (proof) form.append("proof", proof);
              return fetch(`${origin}/api${target}/import/${stage}`, {
                method: "POST",
                headers: { cookie: "session=synthetic-qr-session-2" },
                body: form,
              });
            };
            const previewResponse = await upload("preview");
            assert.equal(
              previewResponse.status,
              200,
              await previewResponse.clone().text(),
            );
            const preview =
              (await previewResponse.json()) as AttendanceImportPreview;
            assert.deepEqual(preview.counts, {
              valid: 6,
              duplicate: 0,
              invalid: 1,
            });
            assert.match(preview.rows[6].message, /participantType/);
            const saved = await upload("confirm", preview.proof);
            assert.equal(saved.status, 200);
            assert.deepEqual(await saved.json(), {
              imported: 6,
              duplicates: 0,
              invalid: 1,
            });
          }
          const data = await req(target).then(
            async (r) => (await r.json()) as TrainingAttendanceData,
          );
          assert.equal(data.summary.registered, 24);
          assert.equal(data.summary.confirmed, 24);
          for (const type of TRAINING_PARTICIPANT_TYPES) {
            assert.equal(data.summary.byType[type], 4);
            const filtered = await req(
              `${target}?participantType=${encodeURIComponent(type)}`,
            ).then(async (r) => (await r.json()) as TrainingAttendanceData);
            assert.equal(filtered.attendees.length, 4);
            assert.ok(
              filtered.attendees.every((a) => a.participantType === type),
            );
          }
          const exported = await req(`${target}/export`).then((r) => r.text());
          for (const type of TRAINING_PARTICIPANT_TYPES)
            assert.ok(exported.includes(`"${type}"`));
          assert.ok(!exported.includes('"External Participant"'));
          const historicalBase = `/hse/training/${historicalSession}/attendance`;
          const historicalFilter = `${historicalBase}?participantType=External%20Participant`;
          const historicalData = await req(historicalFilter).then(
            async (r) => (await r.json()) as TrainingAttendanceData,
          );
          assert.equal(historicalData.attendees.length, 1);
          assert.equal(
            historicalData.attendees[0].participantType,
            "External Participant",
          );
          assert.equal(
            historicalData.summary.byType["External Participant"],
            1,
          );
          const oldExport = await req(
            `${historicalBase}/export?participantType=External%20Participant`,
          );
          assert.equal(oldExport.status, 200);
          assert.match(await oldExport.text(), /External Participant/);
          const reclassify = `${historicalBase}/${historicalAttendee}/participant-type`;
          const change = {
            participantType: "Client",
            expectedParticipantType: "External Participant",
          };
          for (const user of [null, 3, 4, 5])
            assert.ok(
              [401, 403].includes(
                (await req(reclassify, "PATCH", change, user)).status,
              ),
            );
          assert.equal(
            (
              await req(reclassify, "PATCH", {
                ...change,
                participantType: "External Participant",
              })
            ).status,
            400,
          );
          assert.equal(
            (
              await req(
                `${target}/${historicalAttendee}/participant-type`,
                "PATCH",
                change,
              )
            ).status,
            404,
          );
          for (const width of [390, 1440]) {
            const context = await browser!.newContext({
              viewport: { width, height: 950 },
            });
            try {
              const publicPage = await context.newPage();
              await publicPage.goto(`${ui}/training-attendance/${newToken}`);
              await publicPage
                .getByRole("radio", { name: "Client", exact: true })
                .waitFor();
              assert.equal(await publicPage.getByRole("radio").count(), 6);
              assert.equal(
                await publicPage
                  .getByRole("radio")
                  .nth(4)
                  .getAttribute("value"),
                "Client",
              );
              assert.equal(
                await publicPage
                  .getByRole("radio")
                  .nth(5)
                  .getAttribute("value"),
                "Vendor",
              );
              assert.equal(
                await publicPage
                  .getByRole("radio", {
                    name: "External Participant",
                    exact: true,
                  })
                  .count(),
                0,
              );
              for (const type of TRAINING_PARTICIPANT_TYPES) {
                const radio = publicPage.getByRole("radio", {
                  name: type,
                  exact: true,
                });
                await radio.check();
                assert.equal(
                  await publicPage
                    .locator('input[type="radio"]:checked')
                    .count(),
                  1,
                );
                const box = await radio.locator("..").boundingBox();
                assert.ok(box && box.x >= 0 && box.x + box.width <= width);
              }
              await context.addCookies([
                { name: "session", value: "synthetic-qr-session-1", url: ui },
              ]);
              const page = await context.newPage();
              await page.goto(`${ui}/hse/training/attendance`);
              await page
                .getByRole("button", { name: training.title, exact: true })
                .click();
              const dialog = page.getByRole("dialog");
              await dialog
                .getByRole("button", {
                  name: "Add Manual Attendance",
                  exact: true,
                })
                .click();
              assert.equal(await dialog.getByRole("radio").count(), 6);
              assert.equal(
                await dialog.getByRole("radio").nth(4).getAttribute("value"),
                "Client",
              );
              assert.equal(
                await dialog.getByRole("radio").nth(5).getAttribute("value"),
                "Vendor",
              );
              assert.equal(
                await dialog
                  .getByRole("radio", {
                    name: "External Participant",
                    exact: true,
                  })
                  .count(),
                0,
              );
              for (const type of TRAINING_PARTICIPANT_TYPES) {
                await dialog
                  .getByRole("radio", { name: type, exact: true })
                  .check();
                assert.equal(
                  await dialog.locator('input[type="radio"]:checked').count(),
                  1,
                );
              }
              if (width === 1440) {
                await dialog
                  .getByRole("button", { name: "Cancel", exact: true })
                  .click();
                await page.keyboard.press("Escape");
                await page
                  .getByRole("button", {
                    name: "Synthetic historical type",
                    exact: true,
                  })
                  .click();
                const historicalDialog = page.getByRole("dialog");
                const select = historicalDialog.getByRole("combobox", {
                  name: "Participant type for Synthetic historical attendee",
                  exact: true,
                });
                assert.equal(await select.inputValue(), "External Participant");
                assert.equal(
                  await select
                    .locator('option[value="External Participant"]')
                    .isDisabled(),
                  true,
                );
                const changed = page.waitForResponse(
                  (r) =>
                    r.url().endsWith("/participant-type") &&
                    r.request().method() === "PATCH" &&
                    r.status() === 200,
                );
                await select.selectOption("Client");
                await changed;
              }
            } finally {
              await context.close();
            }
          }
          assert.equal((await req(reclassify, "PATCH", change)).status, 409);
          const after = await req(historicalBase).then(
            async (r) => (await r.json()) as TrainingAttendanceData,
          );
          assert.equal(after.attendees[0].participantType, "Client");
          assert.equal(after.summary.registered, 1);
          assert.equal(after.summary.confirmed, 1);
          assert.equal(after.summary.byType["External Participant"], 0);
          assert.equal(after.summary.byType.Client, 1);
          const audit = (
            await setup!.query(
              "SELECT actor_id,before,after FROM hse_training_attendance_audit WHERE attendance_id=$1 AND action='PARTICIPANT_TYPE'",
              [historicalAttendee],
            )
          ).rows;
          assert.equal(audit.length, 1);
          assert.equal(audit[0].actor_id, 1);
          assert.deepEqual(audit[0].before, {
            participantType: "External Participant",
          });
          assert.deepEqual(audit[0].after, { participantType: "Client" });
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
