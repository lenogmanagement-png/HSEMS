import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import pg from "pg";

test("SSO secure redirect, callback validation, session and authorization with synthetic identity provider", { timeout: 60_000 }, async t => {
  const directory = mkdtempSync(path.join(tmpdir(), "hse-sso-test-"));
  const data = path.join(directory, "data");
  const savedEnvironment = { ...process.env };
  let started = false;
  let pool: pg.Pool | undefined;
  let applicationPool: pg.Pool | undefined;
  let server: Server | undefined;
  let provider: Server | undefined;
  try {
    execFileSync("initdb", ["-D", data, "-U", "sso_test", "--auth=trust", "--no-locale"], { stdio: "pipe" });
    execFileSync("pg_ctl", ["-D", data, "-l", path.join(directory, "postgres.log"), "-o", `-k ${directory} -p 55463 -c listen_addresses=''`, "-w", "start"], { stdio: "pipe" });
    started = true;
    const databaseUrl = new URL("postgresql://sso_test@127.0.0.1:55463/postgres");
    databaseUrl.searchParams.set("host", directory);
    // Never connect to the workspace or production database.
    process.env.APP_DATABASE_URL = databaseUrl.href;
    process.env.DATABASE_URL = databaseUrl.href;
    process.env.NODE_ENV = "production";
    process.env.LOG_LEVEL = "silent";
    process.env.PREVIEW_OPEN_ACCESS = "true";
    execFileSync("pnpm", ["--filter", "@workspace/db", "exec", "drizzle-kit", "push", "--force"], { cwd: path.resolve(import.meta.dirname, "../../../.."), env: process.env, stdio: "pipe" });
    pool = new pg.Pool({ connectionString: databaseUrl.href });
    await pool.query(`INSERT INTO users(id,first_name,last_name,email,password_hash,phone,company_type,department,status,role,module_access)
      VALUES(1,'Synthetic','SSO User','sso@example.test','!SSO','','lenog','Operation','approved','hse_super_admin',ARRAY['hse'])`);
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = { ...await exportJWK(publicKey), kid: "synthetic-sso", alg: "RS256", use: "sig" };
    let issuer = "";
    let authorization: URL | undefined;
    let tokenRequests = 0;
    let tokenChecks: Record<string, boolean> = {};
    provider = createServer(async (req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/.well-known/openid-configuration") {
        res.end(JSON.stringify({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`, response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"], token_endpoint_auth_methods_supported: ["client_secret_basic"], code_challenge_methods_supported: ["S256"] }));
      } else if (req.url === "/jwks") {
        res.end(JSON.stringify({ keys: [jwk] }));
      } else if (req.url === "/token") {
        tokenRequests++;
        let body = "";
        for await (const chunk of req) body += chunk;
        const params = new URLSearchParams(body);
        const verifier = params.get("code_verifier");
        // OAuth Basic credentials are form-encoded before base64 encoding.
        const credentials = req.headers.authorization?.startsWith("Basic ")
          ? Buffer.from(req.headers.authorization.slice(6), "base64").toString().split(":").map(value => decodeURIComponent(value.replace(/\+/g, " ")))
          : [];
        tokenChecks = {
          clientAuthentication: credentials[0] === "synthetic-client" && credentials[1] === "synthetic-secret",
          code: params.get("code") === "synthetic-code",
          grant: params.get("grant_type") === "authorization_code",
          redirect: params.get("redirect_uri") === process.env.SSO_REDIRECT_URI,
          pkce: Boolean(verifier && createHash("sha256").update(verifier).digest("base64url") === authorization?.searchParams.get("code_challenge")),
        };
        const valid = Object.values(tokenChecks).every(Boolean);
        if (!valid) { res.statusCode = 400; res.end(JSON.stringify({ error: "invalid_grant" })); return; }
        const idToken = await new SignJWT({ nonce: authorization!.searchParams.get("nonce"), email: "sso@example.test", email_verified: true })
          .setProtectedHeader({ alg: "RS256", kid: "synthetic-sso" }).setIssuer(issuer).setAudience("synthetic-client")
          .setSubject("synthetic-subject").setIssuedAt().setExpirationTime("5m").sign(privateKey);
        res.end(JSON.stringify({ access_token: "synthetic-access-token", token_type: "Bearer", expires_in: 300, id_token: idToken }));
      } else { res.statusCode = 404; res.end("{}"); }
    });
    provider.listen(0, "127.0.0.1");
    await once(provider, "listening");
    const providerAddress = provider.address();
    assert.ok(providerAddress && typeof providerAddress !== "string");
    issuer = `http://127.0.0.1:${providerAddress.port}`;
    process.env.SSO_ISSUER = issuer;
    process.env.SSO_CLIENT_ID = "synthetic-client";
    process.env.SSO_CLIENT_SECRET = "synthetic-secret";
    const database = await import("@workspace/db");
    applicationPool = database.pool;
    const { default: app } = await import("../app");
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    process.env.SSO_REDIRECT_URI = `${origin}/api/auth/sso/callback`;
    const request = (route: string, cookie?: string) => fetch(origin + route, { redirect: "manual", headers: cookie ? { cookie } : {}, signal: AbortSignal.timeout(5000) });
    let flowCookie = "";
    await t.test("start returns secure OIDC redirect with state, nonce, PKCE and safe return path", async () => {
      const response = await request("/api/auth/sso/start?returnTo=//external.example");
      assert.equal(response.status, 302);
      authorization = new URL(response.headers.get("location")!);
      assert.equal(authorization.origin, issuer);
      assert.equal(authorization.pathname, "/authorize");
      assert.equal(authorization.searchParams.get("redirect_uri"), process.env.SSO_REDIRECT_URI);
      assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
      for (const name of ["state", "nonce", "code_challenge"]) assert.ok(authorization.searchParams.get(name));
      const setCookie = response.headers.get("set-cookie")!;
      for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/api/auth/sso"]) assert.ok(setCookie.includes(flag));
      flowCookie = setCookie.split(";")[0];
    });
    await t.test("callback rejects absent flow and invalid state without issuing a session", async () => {
      const absent = await request("/api/auth/sso/callback?code=synthetic-code&state=wrong");
      assert.equal(absent.status, 302);
      assert.match(absent.headers.get("location")!, /sso_error=expired/);
      const invalid = await request("/api/auth/sso/callback?code=synthetic-code&state=wrong", flowCookie);
      assert.equal(invalid.status, 302);
      assert.match(invalid.headers.get("location")!, /sso_error=failed/);
      assert.equal(tokenRequests, 0);
      assert.equal((await pool!.query("SELECT count(*) FROM sessions")).rows[0].count, "0");
    });
    await t.test("valid callback links existing user, preserves role, issues bounded secure session and rejects anonymous HSE access", async () => {
      const response = await request(`/api/auth/sso/callback?code=synthetic-code&state=${authorization!.searchParams.get("state")}`, flowCookie);
      assert.equal(response.status, 302);
      assert.equal(response.headers.get("location"), `${origin}/`, JSON.stringify(tokenChecks));
      assert.equal(tokenRequests, 1);
      const sessionCookie = response.headers.getSetCookie().find(c => c.startsWith("session="));
      assert.ok(sessionCookie);
      assert.match(sessionCookie, /HttpOnly/);
      assert.match(sessionCookie, /Secure/);
      const session = (await pool!.query("SELECT user_id, expires_at-created_at <= interval '24 hours' AS bounded FROM sessions")).rows[0];
      assert.equal(session.user_id, 1);
      assert.equal(session.bounded, true);
      const authenticated = await request("/api/auth/me", sessionCookie.split(";")[0]);
      assert.equal(authenticated.status, 200);
      const { user } = await authenticated.json() as { user: { role: string; moduleAccess: string[] } };
      assert.equal(user.role, "hse_super_admin");
      assert.deepEqual(user.moduleAccess, ["hse"]);
      assert.equal((await pool!.query("SELECT count(*) FROM users")).rows[0].count, "1");
      assert.equal((await request("/api/auth/me")).status, 401);
      assert.equal((await request("/api/hse/manpower")).status, 401);
      assert.equal((await request("/api/hse/training")).status, 401);
      const training = await request("/api/hse/training", sessionCookie.split(";")[0]);
      assert.equal(training.status, 200);
      assert.deepEqual(await training.json(), []);
      const permissions = await request("/api/hse/training/permissions", sessionCookie.split(";")[0]);
      assert.equal(permissions.status, 200);
      assert.equal((await permissions.json() as { canWrite: boolean }).canWrite, true);
      assert.equal((await request("/")).status, 200);
      assert.equal((await request("/api/healthz")).status, 200);
    });
  } finally {
    for (const listener of [server, provider]) if (listener) await new Promise<void>(resolve => listener.close(() => resolve()));
    await applicationPool?.end();
    await pool?.end();
    if (started) execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    process.env = savedEnvironment;
    rmSync(directory, { recursive: true, force: true });
  }
});
