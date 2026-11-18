import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:net";
import pg from "pg";

test("production bundle startup, health isolation, authorization and audit repair", { timeout: 120_000 }, async t => {
  const root = path.resolve(import.meta.dirname, "../../../..");
  const directory = mkdtempSync(path.join(tmpdir(), "hse-production-startup-"));
  const data = path.join(directory, "data");
  let postgresStarted = false;
  let pool: pg.Pool | undefined;
  let child: ChildProcess | undefined;
  let logs = "";
  const stopApp = async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
    child = undefined;
  };
  try {
    execFileSync("initdb", ["-D", data, "-U", "startup_test", "--auth=trust", "--no-locale"], { stdio: "pipe" });
    const startPostgres = () => {
      execFileSync("pg_ctl", ["-D", data, "-l", path.join(directory, "postgres.log"), "-o", `-k ${directory} -p 55462 -c listen_addresses=''`, "-w", "start"], { stdio: "pipe" });
      postgresStarted = true;
    };
    startPostgres();
    const url = new URL("postgresql://startup_test@127.0.0.1:55462/postgres");
    url.searchParams.set("host", directory);
    // Override both database variables. No workspace or production DB is used.
    const env = { ...process.env, APP_DATABASE_URL: url.href, DATABASE_URL: url.href, NODE_ENV: "production", PREVIEW_OPEN_ACCESS: "true" };
    for (const key of ["SSO_ISSUER", "SSO_CLIENT_ID", "SSO_CLIENT_SECRET", "SSO_REDIRECT_URI"]) delete env[key as keyof typeof env];
    execFileSync("pnpm", ["--filter", "@workspace/db", "exec", "drizzle-kit", "push", "--force"], { cwd: root, env, stdio: "pipe" });
    pool = new pg.Pool({ connectionString: url.href });
    await pool.query(`INSERT INTO users(id,first_name,last_name,email,password_hash,phone,company_type,department,status,role)
      VALUES(1,'Synthetic','Administrator','startup@example.test','!SSO','','lenog','Operation','approved','hse_super_admin');
      INSERT INTO sessions(token,user_id,expires_at) VALUES('synthetic-startup-session',1,now()+interval '1 hour');
      INSERT INTO incident_register(reference_no,incident_date,incident_type,location,description)
      VALUES('SYNTHETIC-STARTUP','2026-11-18','Near Miss','Synthetic site','Synthetic startup fixture');`);
    const portServer = createServer();
    portServer.listen(0, "127.0.0.1");
    await once(portServer, "listening");
    const address = portServer.address();
    assert.ok(address && typeof address !== "string");
    const port = address.port;
    await new Promise<void>(resolve => portServer.close(() => resolve()));
    const origin = `http://127.0.0.1:${port}`;
    const launch = () => {
      logs = "";
      child = spawn(process.execPath, ["--enable-source-maps", "artifacts/api-server/dist/index.mjs"], { cwd: root, env: { ...env, PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
      child.stdout!.on("data", chunk => { logs += chunk; });
      child.stderr!.on("data", chunk => { logs += chunk; });
    };
    const ready = async () => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (child!.exitCode !== null) throw new Error(`Production process exited: ${logs}`);
        try { if ((await fetch(`${origin}/api/healthz`, { signal: AbortSignal.timeout(500) })).ok) return; } catch { /* Startup. */ }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error(`Production process did not become ready: ${logs}`);
    };
    launch();
    await ready();
    await t.test("production starts and critical routes preserve authentication", async () => {
      assert.match(logs, /"stage":"database-ready"/);
      assert.match(logs, /"address":"(?:::|0\.0\.0\.0)"/, "Server must listen on a wildcard interface");
      assert.match(logs, new RegExp(`"port":${port}`));
      for (const route of ["/api/hse/manpower", "/api/hse/manpower-database", "/api/hse/inspections", "/api/hse/incidents", "/api/hse/risks"]) {
        assert.equal((await fetch(origin + route)).status, 401, route);
        const response = await fetch(origin + route, { headers: { cookie: "session=synthetic-startup-session" } });
        assert.equal(response.status, 200, `${route}: ${await response.text()}`);
      }
      assert.equal((await fetch(`${origin}/api/auth/dev/login`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"userId":1}' })).status, 404);
    });
    await t.test("both health paths respond without authentication, parsing or database access", async () => {
      const blocker = await pool!.connect();
      await blocker.query("BEGIN; LOCK TABLE sessions IN ACCESS EXCLUSIVE MODE");
      try {
        for (const route of ["/", "/api/healthz"]) {
          const started = performance.now();
          const response = await fetch(origin + route, { headers: { cookie: "session=synthetic-unavailable-session", "content-type": "application/json" }, signal: AbortSignal.timeout(1000) });
          assert.equal(response.status, 200, route);
          assert.deepEqual(await response.json(), { status: "ok" });
          const elapsed = performance.now() - started;
          assert.ok(elapsed < 1000);
          t.diagnostic(`${route}: HTTP 200 in ${elapsed.toFixed(1)} ms while session queries are blocked`);
        }
      } finally {
        await blocker.query("ROLLBACK");
        blocker.release();
      }
    });
    await stopApp();
    await t.test("missing audit trigger fails startup; manual repair is repeatable and preserves audit rows", async () => {
      await pool!.query(`INSERT INTO incident_deletion_audit(incident_id,reference_no,deleted_at,user_id,username,action)
        VALUES(1,'SYNTHETIC-STARTUP',now(),1,'synthetic@example.test','INCIDENT_DELETED')`);
      const before = (await pool!.query("SELECT to_jsonb(a) AS row FROM incident_deletion_audit a")).rows;
      await pool!.query("DROP TRIGGER incident_deletion_audit_immutable ON incident_deletion_audit");
      launch();
      await Promise.race([once(child!, "exit"), new Promise((_, reject) => setTimeout(() => reject(new Error("Missing-trigger startup did not exit")), 10_000).unref())]);
      assert.equal(child!.exitCode, 1);
      assert.match(logs, /Incident deletion audit immutability trigger is unavailable/);
      await assert.rejects(fetch(`${origin}/`, { signal: AbortSignal.timeout(500) }));
      const repair = readFileSync(path.join(root, "db/production-objects.sql"), "utf8");
      for (let attempt = 0; attempt < 2; attempt++) await pool!.query(repair);
      assert.deepEqual((await pool!.query("SELECT to_jsonb(a) AS row FROM incident_deletion_audit a")).rows, before);
      for (const sql of ["UPDATE incident_deletion_audit SET username='changed'", "DELETE FROM incident_deletion_audit", "TRUNCATE incident_deletion_audit"]) {
        await assert.rejects(pool!.query(sql), /Incident deletion audit is immutable/);
      }
      assert.deepEqual((await pool!.query("SELECT to_jsonb(a) AS row FROM incident_deletion_audit a")).rows, before);
      launch();
      await ready();
    });
    await stopApp();
    await t.test("missing runtime configuration exits before opening the port", async () => {
      for (const missing of ["PORT", "database"] as const) {
        const missingEnv: NodeJS.ProcessEnv = { ...env, PORT: String(port) };
        if (missing === "PORT") delete missingEnv.PORT;
        else { delete missingEnv.APP_DATABASE_URL; delete missingEnv.DATABASE_URL; }
        const result = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
          const failed = spawn(process.execPath, ["--enable-source-maps", "artifacts/api-server/dist/index.mjs"], { cwd: root, env: missingEnv, stdio: ["ignore", "pipe", "pipe"] });
          let output = "";
          failed.stdout.on("data", chunk => { output += chunk; });
          failed.stderr.on("data", chunk => { output += chunk; });
          failed.once("error", reject);
          failed.once("exit", code => resolve({ code, output }));
        });
        assert.equal(result.code, 1);
        assert.match(result.output, missing === "PORT" ? /PORT environment variable is required/ : /No database connection string/);
        assert.doesNotMatch(result.output, /Server listening/);
      }
    });
  } finally {
    await stopApp();
    await pool?.end();
    if (postgresStarted) execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    rmSync(directory, { recursive: true, force: true });
  }
});
