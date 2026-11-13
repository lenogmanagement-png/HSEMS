import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import pg from "pg";
import {
  MANPOWER_TYPES,
  countToolboxCategories,
} from "@workspace/db/toolbox-categories";
import {
  insertHseToolboxAttendeeSchema,
  manualHseToolboxAttendeeSchema,
} from "../../../../lib/db/src/schema/hseToolboxMeetings";

test("category validation and counts retain all six distinct values", () => {
  for (const manpowerType of MANPOWER_TYPES) {
    assert.equal(
      insertHseToolboxAttendeeSchema.parse({
        meetingId: 1,
        name: "Test",
        nric: "TEST",
        manpowerType,
      }).manpowerType,
      manpowerType,
    );
    assert.equal(
      manualHseToolboxAttendeeSchema.parse({ name: "Test", manpowerType })
        .manpowerType,
      manpowerType,
    );
  }
  for (const manpowerType of [
    undefined,
    null,
    "",
    "invalid",
    ["visitor", "client"],
  ]) {
    assert.equal(
      insertHseToolboxAttendeeSchema.safeParse({
        meetingId: 1,
        name: "Test",
        nric: "TEST",
        manpowerType,
      }).success,
      false,
    );
  }
  assert.deepEqual(
    countToolboxCategories(
      MANPOWER_TYPES.map((manpowerType) => ({ manpowerType })),
    ).map((c) => c.count),
    [1, 1, 1, 1, 1, 1],
  );
});

test(
  "real attendance endpoints persist categories, reject missing values, preserve legacy rows and expose administrator data",
  { skip: !process.env.TOOLBOX_TEST_DATABASE_URL },
  async () => {
    // Explicit opt-in test database only. A unique schema isolates fixtures from existing tables.
    const connectionString = process.env.TOOLBOX_TEST_DATABASE_URL!;
    const setup = new pg.Pool({ connectionString });
    const schema = `toolbox_test_${Date.now()}`;
    await setup.query(`CREATE SCHEMA ${schema}`);
    const testUrl = new URL(connectionString);
    testUrl.searchParams.set("options", `-c search_path=${schema},public`);
    process.env.APP_DATABASE_URL = testUrl.toString();
    const { pool } = await import("@workspace/db");
    let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
    try {
      await pool.query(`
      CREATE TABLE hse_toolbox_meetings (
        id serial PRIMARY KEY, meeting_date date NOT NULL, meeting_time text, location text, sub_location text,
        title text, topics jsonb NOT NULL DEFAULT '[]', led_by text, wl_ws text, checklist jsonb NOT NULL DEFAULT '[]',
        other_topics text, ref_no text, attendance_token text NOT NULL UNIQUE, attendance_open boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE hse_toolbox_attendees (
        id serial PRIMARY KEY, meeting_id integer NOT NULL REFERENCES hse_toolbox_meetings(id), name text NOT NULL,
        nric text NOT NULL, position text, company text, manpower_type text NOT NULL DEFAULT 'contract',
        registered_at timestamptz NOT NULL DEFAULT now(), UNIQUE(meeting_id,nric));
      CREATE TABLE hse_toolbox_photos (id serial PRIMARY KEY, meeting_id integer NOT NULL, file_name text NOT NULL,
        original_name text NOT NULL, mime_type text, file_size integer, created_at timestamptz NOT NULL DEFAULT now());
      INSERT INTO hse_toolbox_meetings(meeting_date,topics,attendance_token) VALUES ('2026-11-13','["Test briefing"]','test-token-only');
      INSERT INTO hse_toolbox_attendees(meeting_id,name,nric,manpower_type) VALUES
        (1,'Legacy contract','LEGACY-C','contract'),(1,'Legacy freelance','LEGACY-F','freelance');
    `);
      const legacy = (
        await pool.query("SELECT * FROM hse_toolbox_attendees ORDER BY id")
      ).rows;
      const app = express();
      app.use(express.json());
      app.use("/api", (await import("../routes/toolboxAttendance")).default);
      // Synthetic identity exists only inside this test harness; production auth is untouched.
      app.use((req, _res, next) => {
        if (req.headers["x-test-admin"] === "yes")
          req.user = { role: "super_admin", status: "approved" } as NonNullable<
            typeof req.user
          >;
        next();
      });
      app.use("/api", (await import("../routes/hseToolbox")).default);
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address() as { port: number };
      const base = `http://127.0.0.1:${address.port}/api`;
      const attend = (body: unknown, token = "test-token-only") =>
        fetch(`${base}/public/toolbox/${token}/attend`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      for (const manpowerType of MANPOWER_TYPES) {
        const response = await attend({
          name: `Test ${manpowerType}`,
          nric: `TEST-${manpowerType}`,
          position: "Tester",
          company: "Synthetic",
          manpowerType,
        });
        assert.equal(response.status, 201, await response.text());
        assert.equal(
          (
            await pool.query(
              "SELECT manpower_type FROM hse_toolbox_attendees WHERE nric=$1",
              [`TEST-${manpowerType}`],
            )
          ).rows[0].manpower_type,
          manpowerType,
        );
      }
      for (const manpowerType of [
        undefined,
        "",
        null,
        "unknown",
        ["client", "visitor"],
      ]) {
        const response = await attend({
          name: "Invalid",
          nric: "INVALID",
          manpowerType,
        });
        assert.equal(response.status, 400);
        assert.match(
          ((await response.json()) as { error: string }).error,
          /Attendee Category/,
        );
      }
      assert.equal(
        (await pool.query("SELECT count(*) FROM hse_toolbox_attendees")).rows[0]
          .count,
        "8",
      );
      assert.equal(
        (await attend({ name: "Missing NRIC", manpowerType: "visitor" }))
          .status,
        400,
      );
      assert.equal(
        (
          await attend(
            { name: "Test", nric: "TEST", manpowerType: "visitor" },
            "bad-token",
          )
        ).status,
        404,
      );
      const publicData = (await (
        await fetch(`${base}/public/toolbox/test-token-only`)
      ).json()) as Record<string, unknown>;
      assert.equal("attendees" in publicData, false);
      assert.equal((await fetch(`${base}/hse/toolbox`)).status, 401);
      const admin = await fetch(`${base}/hse/toolbox`, {
        headers: { "x-test-admin": "yes" },
      });
      assert.equal(admin.status, 200);
      const meetings = (await admin.json()) as {
        attendees: { nric: string; manpowerType: string }[];
      }[];
      for (const category of MANPOWER_TYPES)
        assert.equal(
          meetings[0].attendees.find(
            (a: { nric: string }) => a.nric === `TEST-${category}`,
          )?.manpowerType,
          category,
        );
      assert.deepEqual(
        countToolboxCategories(meetings[0].attendees).map((c) => c.count),
        [2, 2, 1, 1, 1, 1],
      );
      assert.deepEqual(
        (
          await pool.query(
            "SELECT * FROM hse_toolbox_attendees WHERE nric LIKE 'LEGACY-%' ORDER BY id",
          )
        ).rows,
        legacy,
      );
      assert.equal(
        (
          await attend({
            name: "Corrected",
            nric: "TEST-visitor",
            manpowerType: "client",
          })
        ).status,
        201,
      );
      assert.equal(
        (await pool.query("SELECT count(*) FROM hse_toolbox_attendees")).rows[0]
          .count,
        "8",
      );
      await pool.query(
        "UPDATE hse_toolbox_meetings SET attendance_open=false WHERE id=1",
      );
      assert.equal(
        (
          await attend({
            name: "Closed",
            nric: "CLOSED",
            manpowerType: "visitor",
          })
        ).status,
        403,
      );
    } finally {
      if (server)
        await new Promise<void>((resolve, reject) =>
          server!.close((error) => (error ? reject(error) : resolve())),
        );
      await pool.end();
      await setup.query(`DROP SCHEMA ${schema} CASCADE`);
      await setup.end();
    }
  },
);
