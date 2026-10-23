import test from "node:test";
import assert from "node:assert/strict";
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWK,
  type JWTVerifyGetKey,
} from "jose";
import {
  INBOUND_SUBJECT,
  INBOUND_TOKEN_TYPE,
  LenogIntegrationError,
  bearerToken,
  checkLenogStatus,
  getAccessToken,
  inboundAudience,
  readIntegrationSettings,
  resetTokenCache,
  verifyInboundToken,
  type IntegrationSettings,
} from "./lenog-integration";

/* ── Lenog ⇄ HSEMS data connection ────────────────────────────────────────
   Two halves, tested apart from the live portal:

   Inbound — a local ES256 keypair stands in for Lenog's JWKS, so the tests
   can mint both the token Lenog would send and every forgery the endpoint
   has to refuse.

   Outbound — `fetch` is replaced, so the token cache, the 60s safety window
   and the single 401 retry are observable without spending a real token.
*/

const SETTINGS: IntegrationSettings = {
  issuer: "https://lenog.example/api",
  clientId: "sys_TEST",
  clientSecret: "shh",
};

/* ── Inbound ───────────────────────────────────────────────────────────── */

interface Signer {
  keySet: JWTVerifyGetKey;
  sign(
    claims: Record<string, unknown>,
    header?: Record<string, unknown>,
  ): Promise<string>;
}

async function makeSigner(): Promise<Signer> {
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const jwk: JWK = { ...(await exportJWK(publicKey)), alg: "ES256", use: "sig" };
  const keySet = createLocalJWKSet({ keys: [jwk] });

  return {
    keySet,
    async sign(claims, header = {}) {
      const jwt = new SignJWT(claims).setProtectedHeader({
        alg: "ES256",
        typ: INBOUND_TOKEN_TYPE,
        ...header,
      });
      return jwt.sign(privateKey);
    },
  };
}

/** The token Lenog actually sends: 60s life, our client in the audience. */
function goodClaims(overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: SETTINGS.issuer,
    aud: inboundAudience(SETTINGS.clientId),
    sub: INBOUND_SUBJECT,
    iat: now,
    exp: now + 60,
    ...overrides,
  };
}

async function expectRejected(
  signer: Signer,
  token: string,
  what: string,
): Promise<void> {
  await assert.rejects(
    () => verifyInboundToken(token, SETTINGS, signer.keySet),
    (err: unknown) => err instanceof Error,
    `${what} should have been refused`,
  );
}

test("inbound: accepts the token Lenog signs", async () => {
  const signer = await makeSigner();
  await verifyInboundToken(
    await signer.sign(goodClaims()),
    SETTINGS,
    signer.keySet,
  );
});

test("inbound: refuses a wrong typ header", async () => {
  const signer = await makeSigner();
  await expectRejected(
    signer,
    await signer.sign(goodClaims(), { typ: "JWT" }),
    "typ=JWT",
  );
});

test("inbound: refuses a wrong audience", async () => {
  const signer = await makeSigner();
  await expectRejected(
    signer,
    await signer.sign(goodClaims({ aud: "lenog-integration:sys_OTHER" })),
    "another system's audience",
  );
  await expectRejected(
    signer,
    await signer.sign(goodClaims({ aud: undefined })),
    "a missing audience",
  );
});

test("inbound: refuses a wrong issuer", async () => {
  const signer = await makeSigner();
  await expectRejected(
    signer,
    await signer.sign(goodClaims({ iss: "https://evil.example/api" })),
    "a foreign issuer",
  );
});

test("inbound: refuses a subject other than lenog", async () => {
  const signer = await makeSigner();
  // Signed by the right key, aimed at the right audience — only `sub` is
  // wrong, which is the one check jwtVerify itself does not make.
  await expectRejected(
    signer,
    await signer.sign(goodClaims({ sub: "someone-else" })),
    "sub=someone-else",
  );
});

test("inbound: refuses an expired token", async () => {
  const signer = await makeSigner();
  const now = Math.floor(Date.now() / 1000);
  await expectRejected(
    signer,
    await signer.sign(goodClaims({ iat: now - 600, exp: now - 300 })),
    "an expired token",
  );
});

test("inbound: refuses a token with no exp", async () => {
  const signer = await makeSigner();
  await expectRejected(
    signer,
    await signer.sign(goodClaims({ exp: undefined })),
    "a token that never expires",
  );
});

test("inbound: refuses a token signed by a foreign key", async () => {
  const lenog = await makeSigner();
  const impostor = await makeSigner();
  // Perfectly well-formed claims — it is only the signing key that is wrong,
  // so this is what stops anyone who can read our contract from minting one.
  await expectRejected(
    lenog,
    await impostor.sign(goodClaims()),
    "a token signed by another key",
  );
});

test("inbound: refuses alg none and HS256", async () => {
  const signer = await makeSigner();
  const claims = goodClaims();

  const unsigned = `${base64url(
    JSON.stringify({ alg: "none", typ: INBOUND_TOKEN_TYPE }),
  )}.${base64url(JSON.stringify(claims))}.`;
  await expectRejected(signer, unsigned, "alg=none");

  // HS256 signed with the public JWK as the shared secret — the attack that
  // the explicit `algorithms` list exists to stop.
  const hs = await new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256", typ: INBOUND_TOKEN_TYPE })
    .sign(new TextEncoder().encode("whatever-secret"));
  await expectRejected(signer, hs, "alg=HS256");
});

function base64url(value: string): string {
  return Buffer.from(value).toString("base64url");
}

test("inbound: bearerToken reads only a Bearer header", () => {
  assert.equal(bearerToken("Bearer abc.def.ghi"), "abc.def.ghi");
  assert.equal(bearerToken("  Bearer abc  "), "abc");
  assert.equal(bearerToken("Basic abc"), null);
  assert.equal(bearerToken("bearer abc"), null, "scheme is case-sensitive");
  assert.equal(bearerToken("Bearer "), null);
  assert.equal(bearerToken(undefined), null);
  assert.equal(bearerToken(["Bearer a"]), null, "a repeated header is not a token");
});

/* ── Outbound ──────────────────────────────────────────────────────────── */

interface Call {
  url: string;
  method: string;
  authorization: string;
}

type Responder = (call: Call, body: URLSearchParams | null) => Response;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Replaces global fetch, recording every call, and restores it after. */
function stubFetch(responder: Responder): { calls: Call[]; restore(): void } {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const headers = new Headers(init?.headers);
    const call: Call = {
      url,
      method: init?.method ?? "GET",
      authorization: headers.get("authorization") ?? "",
    };
    calls.push(call);
    const body =
      init?.body instanceof URLSearchParams
        ? init.body
        : typeof init?.body === "string"
          ? new URLSearchParams(init.body)
          : null;
    return responder(call, body);
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = original) };
}

const TOKEN_URL = `${SETTINGS.issuer}/oidc/token`;
const STATUS_URL = `${SETTINGS.issuer}/integration/v1/status`;

function tokenResponse(token: string, expiresIn = 600): Response {
  return json(200, {
    access_token: token,
    token_type: "Bearer",
    expires_in: expiresIn,
    scope: "los:integration",
  });
}

test("outbound: asks for client_credentials with the integration scope", async () => {
  resetTokenCache();
  const stub = stubFetch((call, body) => {
    if (call.url !== TOKEN_URL) return json(404, {});
    assert.equal(call.method, "POST");
    assert.equal(body?.get("grant_type"), "client_credentials");
    assert.equal(body?.get("scope"), "los:integration");
    // client_secret_basic: credentials in the header, never in the body.
    const expected = Buffer.from(
      `${SETTINGS.clientId}:${SETTINGS.clientSecret}`,
    ).toString("base64");
    assert.equal(call.authorization, `Basic ${expected}`);
    assert.equal(body?.get("client_secret"), null);
    return tokenResponse("tok-1");
  });
  try {
    assert.equal(await getAccessToken(SETTINGS), "tok-1");
  } finally {
    stub.restore();
    resetTokenCache();
  }
});

test("outbound: a successful check returns Lenog's system identity", async () => {
  resetTokenCache();
  const stub = stubFetch((call) =>
    call.url === TOKEN_URL
      ? tokenResponse("tok-ok")
      : json(200, {
          ok: true,
          issuer: SETTINGS.issuer,
          system: { id: "sys_TEST", name: "HSEMS" },
          time: "2026-10-23T00:00:00.000Z",
        }),
  );
  try {
    const status = await checkLenogStatus(SETTINGS);
    assert.equal(status.ok, true);
    assert.deepEqual(status.system, { id: "sys_TEST", name: "HSEMS" });
    const statusCall = stub.calls.find((c) => c.url === STATUS_URL);
    assert.equal(statusCall?.authorization, "Bearer tok-ok");
  } finally {
    stub.restore();
    resetTokenCache();
  }
});

test("outbound: caches the token across calls", async () => {
  resetTokenCache();
  let minted = 0;
  const stub = stubFetch((call) => {
    if (call.url === TOKEN_URL) {
      minted += 1;
      return tokenResponse(`tok-${minted}`);
    }
    return json(200, { ok: true });
  });
  try {
    await checkLenogStatus(SETTINGS);
    await checkLenogStatus(SETTINGS);
    await checkLenogStatus(SETTINGS);
    assert.equal(minted, 1, "the cached token should have been reused");
  } finally {
    stub.restore();
    resetTokenCache();
  }
});

test("outbound: does not reuse a token inside the 60s safety window", async () => {
  resetTokenCache();
  let minted = 0;
  const stub = stubFetch((call) => {
    if (call.url === TOKEN_URL) {
      minted += 1;
      // 45s of life left is inside the 60s window, so it is never reusable.
      return tokenResponse(`tok-${minted}`, 45);
    }
    return json(200, { ok: true });
  });
  try {
    await checkLenogStatus(SETTINGS);
    await checkLenogStatus(SETTINGS);
    assert.equal(minted, 2, "a token expiring within 60s should be refetched");
  } finally {
    stub.restore();
    resetTokenCache();
  }
});

test("outbound: concurrent callers share one token request", async () => {
  resetTokenCache();
  let minted = 0;
  const stub = stubFetch((call) => {
    if (call.url === TOKEN_URL) {
      minted += 1;
      return tokenResponse(`tok-${minted}`);
    }
    return json(200, { ok: true });
  });
  try {
    await Promise.all([
      getAccessToken(SETTINGS),
      getAccessToken(SETTINGS),
      getAccessToken(SETTINGS),
    ]);
    assert.equal(minted, 1);
  } finally {
    stub.restore();
    resetTokenCache();
  }
});

test("outbound: refetches once on a 401 and succeeds", async () => {
  resetTokenCache();
  let minted = 0;
  let statusCalls = 0;
  const stub = stubFetch((call) => {
    if (call.url === TOKEN_URL) {
      minted += 1;
      return tokenResponse(`tok-${minted}`);
    }
    statusCalls += 1;
    // The first token is stale; the freshly minted one works.
    return call.authorization === "Bearer tok-1"
      ? json(401, { error: "invalid_token" })
      : json(200, { ok: true, system: { id: "sys_TEST" } });
  });
  try {
    const status = await checkLenogStatus(SETTINGS);
    assert.equal(status.ok, true);
    assert.equal(minted, 2, "exactly one refetch");
    assert.equal(statusCalls, 2);
  } finally {
    stub.restore();
    resetTokenCache();
  }
});

test("outbound: gives up after a second 401 rather than looping", async () => {
  resetTokenCache();
  let minted = 0;
  const stub = stubFetch((call) => {
    if (call.url === TOKEN_URL) {
      minted += 1;
      return tokenResponse(`tok-${minted}`);
    }
    return json(401, { error: "invalid_token" });
  });
  try {
    await assert.rejects(
      () => checkLenogStatus(SETTINGS),
      (err: unknown) =>
        err instanceof LenogIntegrationError && err.code === "invalid_token",
    );
    assert.equal(minted, 2, "retried once, not repeatedly");
  } finally {
    stub.restore();
    resetTokenCache();
  }
});

test("outbound: reports Lenog's token errors distinctly", async () => {
  const cases: [string, number, RegExp][] = [
    ["invalid_client", 401, /credentials/i],
    ["unauthorized_client", 400, /not turned on|Data connection/i],
    ["invalid_scope", 400, /scope/i],
  ];
  for (const [code, status, expected] of cases) {
    resetTokenCache();
    const stub = stubFetch(() => json(status, { error: code }));
    try {
      await assert.rejects(
        () => checkLenogStatus(SETTINGS),
        (err: unknown) => {
          assert.ok(err instanceof LenogIntegrationError);
          assert.equal(err.code, code);
          assert.match(err.message, expected);
          return true;
        },
      );
    } finally {
      stub.restore();
      resetTokenCache();
    }
  }
});

test("outbound: a 200 without ok:true is not a pass", async () => {
  resetTokenCache();
  const stub = stubFetch((call) =>
    call.url === TOKEN_URL ? tokenResponse("tok") : json(200, { ok: false }),
  );
  try {
    await assert.rejects(
      () => checkLenogStatus(SETTINGS),
      (err: unknown) =>
        err instanceof LenogIntegrationError && err.code === "invalid_response",
    );
  } finally {
    stub.restore();
    resetTokenCache();
  }
});

/* ── Settings ──────────────────────────────────────────────────────────── */

test("settings: reuses the sign-in secrets and trims the issuer", () => {
  const saved = { ...process.env };
  try {
    process.env.SSO_ISSUER = "https://lenog.example/api/";
    process.env.SSO_CLIENT_ID = "sys_X";
    process.env.SSO_CLIENT_SECRET = "s";
    assert.deepEqual(readIntegrationSettings(), {
      issuer: "https://lenog.example/api",
      clientId: "sys_X",
      clientSecret: "s",
    });

    // Missing credentials is the same condition that makes sign-in
    // impossible, and must read as "not configured", never as a partial setup.
    delete process.env.SSO_CLIENT_SECRET;
    assert.equal(readIntegrationSettings(), null);
  } finally {
    process.env = saved;
  }
});

test("settings: the inbound audience names this client", () => {
  assert.equal(inboundAudience("sys_X"), "lenog-integration:sys_X");
});
