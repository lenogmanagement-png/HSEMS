import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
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
    const snapshot = async () => (await pool!.query(`SELECT to_jsonb(m) AS record FROM ${table} m WHERE id=1`)).rows;
    const before = await snapshot();
    const { default: router } = module === "manpower"
      ? await import("../routes/hseManpower")
      : await import("../routes/hseManpowerDatabase");
    appPool = (await import("@workspace/db")).pool;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: 1, role: "super_admin", status: "approved" } as typeof req.user;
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
