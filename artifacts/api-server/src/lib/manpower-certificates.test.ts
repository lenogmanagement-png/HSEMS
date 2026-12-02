import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import express from "express";

// Real API and PostgreSQL, exclusively in a new disposable local cluster.
// APP_DATABASE_URL is set before importing the application database client.
test("both manpower APIs: optional certificate registration, NULL persistence, editing and PIMS", async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "manpower-certificates-"));
  const data = path.join(directory, "pgdata");
  const previousUrl = process.env.APP_DATABASE_URL;
  let started = false;
  let pool: pg.Pool | undefined;
  let appPool: pg.Pool | undefined;
  let server: ReturnType<express.Express["listen"]> | undefined;
  const keys = ["workLeaderValidity", "receivingAuthorityValidity", "shocValidity", "wahValidity", "confinedSpaceValidity"] as const;
  try {
    execFileSync("initdb", ["-D", data, "-U", "manpower_test", "--auth=trust", "--no-locale"], { stdio: "pipe" });
    execFileSync("pg_ctl", ["-D", data, "-l", path.join(directory, "server.log"), "-o", `-k ${directory} -p 55447 -c listen_addresses=''`, "-w", "start"], { stdio: "pipe" });
    started = true;
    const url = new URL("postgresql://manpower_test@localhost:55447/postgres");
    url.searchParams.set("host", directory);
    process.env.APP_DATABASE_URL = url.toString();
    pool = new pg.Pool({ connectionString: url.toString() });
    for (const module of ["manpower", "manpower-database"] as const) {
    const table = module === "manpower" ? "hse_manpower" : "hse_manpower_database";
    await pool.query(`CREATE TABLE ${table} (
      id serial PRIMARY KEY, employee_id integer, name text NOT NULL, nric text NOT NULL,
      phone text NOT NULL, contract_attached_to text, position text NOT NULL, specification text NOT NULL,
      ogsp_validity date, cidb_validity date, medical_validity date, e_vetting_validity date,
      safety_briefing_validity date, work_leader_validity date, receiving_authority_validity date,
      confined_space_validity date, wah_validity date, shoc_validity date, archived_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
      INSERT INTO ${table}(name,nric,phone,position,specification,work_leader_validity,wah_validity)
      VALUES ('Synthetic historical worker','TEST-ONLY-HISTORY','TEST-ONLY','Test role','all','2025-01-01','2099-01-01');`);
    if (module === "manpower") {
      const migration = readFileSync(new URL("../../../../lib/db/migrations/024_hse_pims_reminders.sql", import.meta.url), "utf8");
      assert.equal(
        createHash("sha256").update(migration).digest("hex"),
        "51ffba2bed897f272310496e1cd95f017ac366a1caf8b0408ef02aaa32bf2efe",
        "applied migration 024 must remain byte-for-byte unchanged",
      );
      const index = readFileSync(new URL("../../../../lib/db/migrations/025_hse_pims_reminder_history_index.sql", import.meta.url), "utf8");
      await pool.query(migration);
      await pool.query(index);
      await pool.query(index);
    }
    const snapshot = async () => (await pool!.query(`SELECT to_jsonb(m) AS record FROM ${table} m WHERE id=1`)).rows;
    const before = await snapshot();
    const { default: router } = module === "manpower"
      ? await import("../routes/hseManpower")
      : await import("../routes/hseManpowerDatabase");
    appPool = (await import("@workspace/db")).pool;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const role = req.get("x-test-role") ?? "super_admin";
      req.user = { id: 1, role, status: "approved", companyType: "lenog", department: "Operation" } as typeof req.user;
      next();
    });
    app.use("/api", router);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/hse/${module}`;
    const send = (method: string, body: unknown, suffix = "") => fetch(base + suffix, {
      method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const person = { name: "Synthetic registration", nric: "TEST-ONLY", phone: "TEST-ONLY", position: "Test role", specification: "all" };
    const cases: [string, Record<string, string | null>][] = [
      ["WAH only", { wahValidity: "2099-01-01" }],
      ["Work Leader only", { workLeaderValidity: "2099-02-01" }],
      ["RA only", { receivingAuthorityValidity: "2099-03-01" }],
      ["SHOC only", { shocValidity: "2099-04-01" }],
      ["multiple dates", { shocValidity: "2020-01-01", confinedSpaceValidity: "2099-04-01" }],
      ["all blank strings", Object.fromEntries(keys.map(key => [key, ""]))],
      ["all NULL", Object.fromEntries(keys.map(key => [key, null]))],
      ["all omitted", {}],
    ];
    for (const [label, certificates] of cases) await t.test(`${module}: ${label}`, async () => {
      const response = await send("POST", { ...person, ...certificates });
      assert.equal(response.status, 201, await response.clone().text());
      const saved = await response.json() as Record<string, unknown>;
      const read = await (await fetch(`${base}/${saved.id}`)).json() as Record<string, unknown>;
      for (const key of keys) assert.equal(read[key], certificates[key] || null, `${label}: ${key}`);
      assert.equal(read.pimsValidity, null, "independent certificates never complete PIMS");
    });
    await t.test("one-date PATCH preserves all other dates; explicit blank clears to NULL", async () => {
      const created = await (await send("POST", { ...person, workLeaderValidity: "2025-01-01", wahValidity: "2099-01-01" })).json() as { id: number };
      const suffix = `/${created.id}`;
      const response = await send("PATCH", { receivingAuthorityValidity: "2099-05-01" }, suffix);
      assert.equal(response.status, 200);
      const saved = await response.json() as Record<string, unknown>;
      assert.equal(saved.workLeaderValidity, "2025-01-01");
      assert.equal(saved.wahValidity, "2099-01-01");
      assert.equal(saved.receivingAuthorityValidity, "2099-05-01");
      assert.equal(saved.shocValidity, null);
      const clear = await send("PATCH", { receivingAuthorityValidity: "", wahValidity: "" }, suffix);
      assert.equal(clear.status, 200);
      assert.equal((await clear.json() as Record<string, unknown>).receivingAuthorityValidity, null);
      const reread = await (await fetch(base + suffix)).json() as Record<string, unknown>;
      assert.equal(reread.wahValidity, null, "an existing certificate can be cleared");
      assert.equal(reread.workLeaderValidity, "2025-01-01", "untouched certificate survives");
      assert.deepEqual(await snapshot(), before);
    });
    await t.test("all specifications accept blank dates or a single independent certificate", async () => {
      for (const specification of ["plant_entry", "wah", "confined_space", "all"]) {
        const response = await send("POST", { ...person, specification });
        assert.equal(response.status, 201);
        const single = await send("POST", { ...person, specification, shocValidity: "2099-01-01" });
        assert.equal(single.status, 201);
      }
    });
    await t.test("PIMS earliest-of-five and incomplete rules remain unchanged", async () => {
      const inputs = { ogspValidity: "2099-05-01", cidbValidity: "2099-04-01", medicalValidity: "2099-03-01", eVettingValidity: "2099-02-01", safetyBriefingValidity: "2099-01-01" };
      const response = await send("POST", { ...person, ...inputs, wahValidity: "2020-01-01" });
      const saved = await response.json() as Record<string, unknown>;
      assert.equal(response.status, 201);
      assert.equal(saved.pimsValidity, "2099-01-01");
      const incomplete = await send("PATCH", { cidbValidity: null }, `/${saved.id}`);
      assert.equal((await incomplete.json() as Record<string, unknown>).pimsValidity, null);
    });
    await t.test("mandatory registration details and invalid dates remain rejected", async () => {
      const { position: _position, ...missingPosition } = person;
      for (const invalid of [missingPosition, { ...person, specification: "unknown" }, { ...person, wahValidity: "invalid" }]) {
        assert.equal((await send("POST", invalid)).status, 400);
      }
    });
    if (module === "manpower") {
      await t.test("admin-only PIMS overrides persist through certificate and unrelated edits", async () => {
        const inputs = { ogspValidity: "2099-05-01", cidbValidity: "2099-04-01", medicalValidity: "2099-03-01", eVettingValidity: "2099-02-01", safetyBriefingValidity: "2099-01-01" };
        const created = await (await send("POST", { ...person, ...inputs, pimsExpiryDate: "2099-06-01" })).json() as { id: number; pimsExpiryDate: string | null; pimsValidity: string | null };
        const suffix = `/${created.id}`;
        assert.equal(created.pimsValidity, "2099-01-01");
        assert.equal(created.pimsExpiryDate, null);
        assert.equal((await send("PATCH", { pimsExpiryDate: "2026-02-29" }, suffix)).status, 400);
        const staffWrite = await fetch(base + suffix, {
          method: "PATCH", headers: { "content-type": "application/json", "x-test-role": "user" },
          body: JSON.stringify({ pimsExpiryDate: "2099-06-01" }),
        });
        assert.equal(staffWrite.status, 403);
        const adminWrite = await fetch(base + suffix, {
          method: "PATCH", headers: { "content-type": "application/json", "x-test-role": "hse_super_admin" },
          body: JSON.stringify({ pimsExpiryDate: "2099-06-01" }),
        });
        assert.equal(adminWrite.status, 200);
        assert.equal((await adminWrite.json() as { pimsValidity: string }).pimsValidity, "2099-06-01");
        const [certUpdate, nameUpdate] = await Promise.all([
          send("PATCH", { ogspValidity: "2090-03-01" }, suffix),
          send("PATCH", { position: "Updated position" }, suffix),
        ]);
        assert.equal(certUpdate.status, 200);
        assert.equal(nameUpdate.status, 200);
        const record = await (await fetch(base + suffix)).json() as Record<string, unknown>;
        assert.equal(record.pimsValidity, "2099-06-01");
        assert.equal(record.pimsExpiryDate, "2099-06-01");
        assert.equal(record.ogspValidity, "2090-03-01");
        assert.equal(record.position, "Updated position");
        const reverted = await send("PATCH", { pimsExpiryDate: null }, suffix);
        assert.equal((await reverted.json() as { pimsValidity: string }).pimsValidity, "2090-03-01");
      });
      await t.test("reminder preferences, eligibility, deduplication and history survive renewal", async () => {
        const route = "/pims-reminders";
        const denied = await fetch(base + route, { headers: { "x-test-role": "user" } });
        assert.equal(denied.status, 403);
        const settings = await (await fetch(base + route)).json() as { enabled: boolean; recipients: unknown[] };
        assert.equal(settings.enabled, false);
        assert.deepEqual(settings.recipients, []);
        assert.deepEqual(Object.keys(settings).sort(), ["configured", "enabled", "recipients"]);
        const recipient = { name: "Synthetic recipient", phone: "+60 12-345 6789", wantsWhatsApp: true, optedIn: false };
        assert.equal((await send("POST", { ...recipient, phone: "0123456789" }, route + "/recipients")).status, 400);
        const registered = await send("POST", recipient, route + "/recipients");
        assert.equal(registered.status, 201, await registered.clone().text());
        const row = await registered.json() as { id: number; name: string; phone: string };
        assert.equal(row.phone, "+60123456789");
        assert.equal((await send("POST", { ...recipient, phone: row.phone }, route + "/recipients")).status, 409);
        const longerNumber = await send("POST", { ...recipient, phone: "+60 11 2345 6789" }, route + "/recipients");
        assert.equal(longerNumber.status, 201);
        assert.equal((await longerNumber.json() as { phone: string }).phone, "+601123456789");
        const manage = route + `/recipients/${row.id}`;
        const { expiry, renewed } = (await pool!.query(`SELECT
          ((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kuala_Lumpur')::date + 30)::text AS expiry,
          ((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kuala_Lumpur')::date + 150)::text AS renewed`)).rows[0];
        const worker = await (await send("POST", { ...person, name: "Synthetic reminder employee" })).json() as { id: number; name: string };
        const suffix = `/${worker.id}`;
        assert.equal((await send("PATCH", { pimsExpiryDate: expiry }, suffix)).status, 200);
        const history = async (status = "pending") => {
          const response = await fetch(base + route + `/history?status=${status}`);
          assert.equal(response.status, 200, await response.clone().text());
          return (await response.json() as { entries: { remainingDays: number; expiryDate: string }[] }).entries;
        };
        assert.equal((await send("PUT", { enabled: true }, route + "/settings")).status, 204);
        assert.deepEqual(await history(), []);
        assert.equal((await send("PUT", { ...recipient, optedIn: true }, manage)).status, 200);
        const planned = await history();
        assert.deepEqual(planned.map(entry => entry.remainingDays), [30, 14, 7, 0]);
        assert.equal(planned[0].expiryDate, expiry);
        for (const [status, milestone] of [["successful", 30], ["failed", 14]] as const) {
          const insert = () => pool!.query(`INSERT INTO hse_pims_reminder_history
            (manpower_id, employee_name, expiry_date, recipient_id, recipient_name, recipient_phone, milestone, status)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [worker.id, worker.name, expiry, row.id, row.name, row.phone, milestone, status]);
          await insert();
          await assert.rejects(insert, { code: "23505" });
        }
        assert.deepEqual((await history()).map(entry => entry.remainingDays), [7, 0]);
        assert.equal((await send("PATCH", { pimsExpiryDate: renewed }, suffix)).status, 200);
        assert.deepEqual(await history(), []);
        assert.equal((await history("successful"))[0].expiryDate, expiry);
        assert.equal((await history("failed"))[0].remainingDays, 14);
        assert.equal((await send("PUT", { enabled: false }, route + "/settings")).status, 204);
      });
    }
    assert.deepEqual(await snapshot(), before, "synthetic historical record retained byte-for-byte");
    await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    server = undefined;
    }
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    await appPool?.end();
    await pool?.end();
    if (started) execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    rmSync(directory, { recursive: true, force: true });
    if (previousUrl === undefined) delete process.env.APP_DATABASE_URL;
    else process.env.APP_DATABASE_URL = previousUrl;
  }
});
