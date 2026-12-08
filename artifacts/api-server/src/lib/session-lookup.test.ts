import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";

// Session lookup runs on every authenticated request: one joined read, and a
// lastActiveAt write at most once a minute, with expiry rules unchanged.
test("session lookup: joined read, throttled activity write, expiry and idle timeout", { timeout: 120_000 }, async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "hse-session-test-"));
  const data = path.join(directory, "data");
  const savedEnvironment = { ...process.env };
  let started = false;
  let pool: pg.Pool | undefined;
  let appPool: { end(): Promise<void> } | undefined;
  try {
    execFileSync("initdb", ["-D", data, "-U", "session_test", "--auth=trust", "--no-locale"], { stdio: "pipe" });
    execFileSync("pg_ctl", ["-D", data, "-l", path.join(directory, "postgres.log"), "-o", `-k ${directory} -p 55481 -c listen_addresses=''`, "-w", "start"], { stdio: "pipe" });
    started = true;
    const databaseUrl = new URL("postgresql://session_test@127.0.0.1:55481/postgres");
    databaseUrl.searchParams.set("host", directory);
    // Never connect to the workspace or production database.
    process.env.APP_DATABASE_URL = databaseUrl.href;
    process.env.DATABASE_URL = databaseUrl.href;
    execFileSync("pnpm", ["--filter", "@workspace/db", "exec", "drizzle-kit", "push", "--force"], { cwd: path.resolve(import.meta.dirname, "../../../.."), env: process.env, stdio: "pipe" });
    pool = new pg.Pool({ connectionString: databaseUrl.href });
    await pool.query(`INSERT INTO users(id,first_name,last_name,email,password_hash,phone,company_type,department,status,role)
      VALUES(7,'Session','Tester','session@example.test','!SSO','','lenog','Operation','approved','user')`);

    const db = await import("@workspace/db");
    appPool = db.pool;
    const lastActive = async (token: string) =>
      (await pool!.query("SELECT last_active_at FROM sessions WHERE token=$1", [token])).rows[0]?.last_active_at as Date | undefined;
    const setLastActive = (token: string, msAgo: number) =>
      pool!.query("UPDATE sessions SET last_active_at = now() - ($2 || ' milliseconds')::interval WHERE token=$1", [token, String(msAgo)]);

    // A fresh session resolves to its user, without the password fields lost.
    const { token } = await db.createSession(7);
    const user = await db.getUserBySessionToken(token);
    assert.equal(user?.id, 7);
    assert.equal(user?.email, "session@example.test");
    assert.equal(user?.passwordHash, "!SSO");

    // Active within the last minute: no write.
    await setLastActive(token, 30_000);
    const before = await lastActive(token);
    assert.equal((await db.getUserBySessionToken(token))?.id, 7);
    assert.equal((await lastActive(token))?.getTime(), before?.getTime(), "lastActiveAt rewritten inside the throttle window");

    // Older than a minute: bumped to now.
    await setLastActive(token, 5 * 60_000);
    assert.equal((await db.getUserBySessionToken(token))?.id, 7);
    assert.ok(Date.now() - (await lastActive(token))!.getTime() < 10_000, "lastActiveAt not bumped after a minute");

    // Idle past 12 hours: rejected and deleted.
    await setLastActive(token, 12 * 60 * 60_000 + 60_000);
    assert.equal(await db.getUserBySessionToken(token), null);
    assert.equal(await lastActive(token), undefined, "idle session not deleted");

    // Past the absolute cap: rejected and deleted.
    const expired = await db.createSession(7);
    await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE token=$1", [expired.token]);
    assert.equal(await db.getUserBySessionToken(expired.token), null);
    assert.equal(await lastActive(expired.token), undefined, "expired session not deleted");

    // Unknown token, and a session whose user no longer exists.
    assert.equal(await db.getUserBySessionToken("no-such-token"), null);
    const orphan = await db.createSession(999);
    assert.equal(await db.getUserBySessionToken(orphan.token), null);
  } finally {
    await appPool?.end().catch(() => {});
    await pool?.end().catch(() => {});
    if (started) execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "stop"], { stdio: "pipe" });
    rmSync(directory, { recursive: true, force: true });
    process.env = savedEnvironment;
  }
});
