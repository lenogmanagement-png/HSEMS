import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import express from "express";

test("incident deletion: authorization, exact confirmation, persistence, immutable audit, rollback and dashboard readers", async t => {
  const directory = mkdtempSync(path.join(tmpdir(), "incident-deletion-test-"));
  const data = path.join(directory, "data");
  let started = false;
  let pool: pg.Pool | undefined;
  let applicationPool: pg.Pool | undefined;
  let server: ReturnType<express.Express["listen"]> | undefined;
  try {
    execFileSync("initdb", ["-D", data, "-U", "incident_test", "--auth=trust", "--no-locale"], { stdio: "pipe" });
    execFileSync("pg_ctl", ["-D", data, "-l", path.join(directory, "server.log"), "-o", `-k ${directory} -p 55449 -c listen_addresses=''`, "-w", "start"], { stdio: "pipe" });
    started = true;
    const url = new URL("postgresql://incident_test@127.0.0.1:55449/postgres");
    url.searchParams.set("host", directory);
    process.env.APP_DATABASE_URL = url.toString();
    process.env.NODE_ENV = "development";
    pool = new pg.Pool({ connectionString: url.toString() });
    await pool.query(`CREATE TABLE incident_register (
      id serial PRIMARY KEY, reference_no text, incident_date date NOT NULL, incident_type text NOT NULL,
      location text NOT NULL, severity text NOT NULL DEFAULT 'low', severity_score integer,
      description text NOT NULL, investigator text, corrective_action text, project_name text, incident_time text,
      immediate_action text, preventive_action text, personnel_involved text, activity_performed text,
      property_involved text, injuries text, status text NOT NULL DEFAULT 'open', closed_at timestamptz,
      location_id integer, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
      CREATE TABLE hse_locations(id integer PRIMARY KEY, name text);
      CREATE TABLE safe_manhours(year integer, month integer, location_id integer, manhours integer);
      INSERT INTO safe_manhours VALUES(2026,10,NULL,100000);
      INSERT INTO incident_register(reference_no,incident_date,incident_type,location,severity,description,injuries)
      VALUES ('TEST-DELETE','2026-10-01','near_miss','Test site','high','Synthetic target','Synthetic injury'),
             ('TEST-KEEP','2026-10-02','first_aid_case','Test site','low','Synthetic preserved',NULL),
             (NULL,'2026-10-03','near_miss','Test site','low','Synthetic no reference',NULL);`);
    const migration = readFileSync(new URL("../../../../lib/db/migrations/009_incident_soft_deletion.sql", import.meta.url), "utf8");
    await pool.query(migration);
    await pool.query(migration); // Safe to apply repeatedly.
    const before = (await pool.query("SELECT * FROM incident_register WHERE id=2")).rows;
    const { default: router } = await import("../routes/incidentRegister");
    applicationPool = (await import("@workspace/db")).pool;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      if (req.headers["x-test-role"] !== "anonymous") req.user = {
        id: 99, email: "synthetic-admin@example.test", status: String(req.headers["x-test-status"] || "approved"),
        role: String(req.headers["x-test-role"] || "hse_super_admin"), moduleAccess: ["hse"], moduleViewOnly: [],
      } as unknown as typeof req.user;
      next();
    });
    app.use("/api", router);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}/api/hse/incidents`;
    const remove = (id = 1, body: unknown = { warningConfirmed: true, referenceNo: "TEST-DELETE" }, role = "hse_super_admin", status = "approved") => fetch(`${base}/${id}`, {
      method: "DELETE", headers: { "content-type": "application/json", "x-test-role": role, "x-test-status": status }, body: JSON.stringify(body),
    });
    await t.test("unauthorized roles and unapproved users receive 403", async () => {
      for (const role of ["user", "developer", "hr_super_admin", "dc_super_admin"]) assert.equal((await remove(1, undefined, role)).status, 403);
      assert.equal((await remove(1, undefined, "anonymous")).status, 401);
      assert.equal((await remove(1, undefined, "hse_super_admin", "pending")).status, 403);
    });
    await t.test("missing warning, wrong/case-changed reference, blank reference, missing and invalid ID", async () => {
      for (const body of [{ referenceNo: "TEST-DELETE" }, { warningConfirmed: true, referenceNo: "test-delete" }, { warningConfirmed: true, referenceNo: "TEST-DELETE " }]) assert.equal((await remove(1, body)).status, 400);
      assert.equal((await remove(3, { warningConfirmed: true, referenceNo: "" })).status, 400);
      assert.equal((await remove(999)).status, 404);
      assert.equal((await remove(-1)).status, 400);
      assert.equal((await pool!.query("SELECT count(*) FROM incident_deletion_audit")).rows[0].count, "0");
    });
    const list = async () => await (await fetch(base)).json() as { id: number; occurrenceCases: number }[];
    assert.equal((await list()).length, 3);
    await t.test("audit failure rolls back soft deletion", async () => {
      await pool!.query(`CREATE FUNCTION fail_incident_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic failure'; END $$;
        CREATE TRIGGER fail_incident_audit BEFORE INSERT ON incident_deletion_audit FOR EACH ROW EXECUTE FUNCTION fail_incident_audit()`);
      assert.equal((await remove()).status, 500);
      assert.equal((await pool!.query("SELECT deleted_at FROM incident_register WHERE id=1")).rows[0].deleted_at, null);
      await pool!.query("DROP TRIGGER fail_incident_audit ON incident_deletion_audit");
    });
    await t.test("concurrent authorized deletes commit once and preserve underlying data", async () => {
      const results = await Promise.all([remove(), remove()]);
      assert.deepEqual(results.map(r => r.status).sort(), [200,409]);
      const row = (await pool!.query("SELECT * FROM incident_register WHERE id=1")).rows[0];
      assert.ok(row.deleted_at);
      assert.equal(row.deleted_by, 99);
      assert.equal(row.description, "Synthetic target");
      const audit = (await pool!.query("SELECT * FROM incident_deletion_audit")).rows;
      assert.equal(audit.length, 1);
      assert.equal(audit[0].incident_id, 1);
      assert.equal(audit[0].reference_no, "TEST-DELETE");
      assert.equal(audit[0].user_id, 99);
      assert.equal(audit[0].username, "synthetic-admin@example.test");
      assert.equal(audit[0].action, "INCIDENT_DELETED");
      assert.equal(audit[0].deleted_at.toISOString(), row.deleted_at.toISOString());
      for (const sql of ["UPDATE incident_deletion_audit SET username='changed'", "DELETE FROM incident_deletion_audit", "TRUNCATE incident_deletion_audit"]) await assert.rejects(pool!.query(sql), /immutable/);
    });
    await t.test("active list, refresh, risk, edit exclusion and other incidents preserved", async () => {
      for (let n = 0; n < 2; n++) {
        const rows = await list();
        assert.deepEqual(rows.map(r => r.id).sort(), [2,3]);
        assert.equal(rows[0].occurrenceCases, 2);
      }
      assert.equal((await fetch(`${base}/1`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ description: "Should fail", deletedAt: null }) })).status, 404);
      assert.deepEqual((await pool!.query("SELECT * FROM incident_register WHERE id=2")).rows, before);
    });
    await t.test("all six actual dashboard incident queries exclude deleted records", async () => {
      const source = readFileSync(new URL("../routes/hseDashboard.ts", import.meta.url), "utf8");
      const queries = [...source.matchAll(/sql`([^`]*FROM incident_register i[^`]*)`/g)].map(m => m[1].replace(/\$\{[^}]+\}/g, ""));
      assert.equal(queries.length, 6);
      for (const sql of queries) {
        assert.match(sql, /i\.deleted_at IS NULL/);
        const result = (await pool!.query(sql)).rows;
        assert.ok(result.length);
        for (const row of result) {
          if ("id" in row) assert.notEqual(row.id, 1);
          if ("value" in row) assert.equal(row.value, 2);
        }
      }
    });
    await t.test("existing policy explicitly permits system super admin", async () => {
      assert.equal((await remove(2, { warningConfirmed: true, referenceNo: "TEST-KEEP" }, "super_admin")).status, 200);
    });
    await t.test("startup migrations apply concurrently, validate the audit trigger, and roll back incompatible schemas", () => {
      const childEnv = { ...process.env };
      delete childEnv.NODE_TEST_CONTEXT;
      const output = execFileSync(process.execPath, ["--import", "tsx", "--test", new URL("./account-linking.test.ts", import.meta.url).pathname], { env: childEnv, encoding: "utf8", stdio: "pipe" });
      assert.match(output, /(?:pass 2|tests 2)/);
    });
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await applicationPool?.end();
    await pool?.end();
    if (started) execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    rmSync(directory, { recursive: true, force: true });
  }
});
