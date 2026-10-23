import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTVerifyGetKey,
  type JWTVerifyOptions,
} from "jose";
import { logger } from "./logger";

/* ── Lenog ⇄ HSEMS data connection (server to server) ─────────────────────
   A second, machine-only channel alongside the sign-in flow in
   `routes/ssoAuth.ts`. No person and no browser is involved in either
   direction, and no business data crosses yet — this is the handshake both
   sides use to prove the connection is wired up.

   It deliberately reuses the sign-in client ID and secret, because in Lenog
   a "system" is one registered client: the same credentials that let HSEMS
   ask "who is this person" let it ask "are we connected". That is why
   nothing here can be configured on its own — if sign-in is not set up,
   neither is this.

   Outbound (HSEMS → Lenog): client_credentials for a short-lived bearer
   token at `${issuer}/oidc/token`, then `GET ${issuer}/integration/v1/status`.
   The token is opaque to us — never parsed, never logged, never sent to a
   browser.

   Inbound (Lenog → HSEMS): Lenog calls our own status endpoint with an
   ES256 JWT it signed, which we verify against its published JWKS. See
   `routes/lenogIntegration.ts`.
*/

/**
 * The only scope Lenog issues for this connection.
 *
 * Deliberately absent from Lenog's `scopes_supported`, and confirmed so by
 * Lenog's own tests: it is granted through client_credentials alone and must
 * never be requestable at the authorize endpoint. So do not validate it
 * against discovery, and do not add it to the sign-in scopes in
 * `routes/ssoAuth.ts` — both would be wrong in a way Lenog cannot tell you
 * about, because discovery is correct and this scope is simply not in it.
 *
 * That is also why the token request below is a plain `fetch` rather than
 * going through `openid-client` like sign-in does: a discovery-driven client
 * would have no reason to believe this scope exists.
 */
export const INTEGRATION_SCOPE = "los:integration";

/** The `typ` header Lenog stamps on the tokens it sends us. */
export const INBOUND_TOKEN_TYPE = "los-integration+jwt";

/** The only subject allowed to call our inbound endpoint. */
export const INBOUND_SUBJECT = "lenog";

/** Refetch this long before the token actually expires. */
const TOKEN_SAFETY_WINDOW_MS = 60 * 1000;

const REQUEST_TIMEOUT_MS = 10 * 1000;

export interface IntegrationSettings {
  /** No trailing slash, so `${issuer}/path` is always right. */
  issuer: string;
  clientId: string;
  clientSecret: string;
}

/**
 * The same four secrets sign-in needs, minus the redirect URI — a
 * server-to-server call never redirects anywhere.
 *
 * Returns null when the system has no Lenog credentials, which is the same
 * condition that makes sign-in impossible.
 */
export function readIntegrationSettings(): IntegrationSettings | null {
  const { SSO_ISSUER, SSO_CLIENT_ID, SSO_CLIENT_SECRET } = process.env;
  if (!SSO_ISSUER || !SSO_CLIENT_ID || !SSO_CLIENT_SECRET) return null;
  return {
    issuer: SSO_ISSUER.replace(/\/+$/, ""),
    clientId: SSO_CLIENT_ID,
    clientSecret: SSO_CLIENT_SECRET,
  };
}

/** The audience Lenog puts in the tokens it sends to *this* system. */
export function inboundAudience(clientId: string): string {
  return `lenog-integration:${clientId}`;
}

/* ── Inbound: verifying a token Lenog signed ───────────────────────────── */

const jwkSets = new Map<string, JWTVerifyGetKey>();

/**
 * Lenog's signing keys, fetched from its JWKS and cached by `jose` (which
 * also handles key rotation and rate-limits its own refetches). Cached per
 * issuer here so the set — and its cache — survives across requests.
 */
function getJwkSet(issuer: string): JWTVerifyGetKey {
  let set = jwkSets.get(issuer);
  if (!set) {
    set = createRemoteJWKSet(new URL(`${issuer}/sso/jwks.json`));
    jwkSets.set(issuer, set);
  }
  return set;
}

/**
 * Verifies an inbound bearer token, or throws.
 *
 * Everything that makes the token acceptable is asserted here rather than by
 * the caller, so there is one place to read: the signature against Lenog's
 * published ES256 keys, the exact issuer, the audience naming this specific
 * client, the `typ` header, a present `exp`, and `sub` = "lenog".
 *
 * `algorithms` is what refuses `alg: none` and a symmetric `HS256` forged
 * from a public key — without it, the JWKS lookup is not itself a guarantee
 * of which algorithm verified.
 *
 * `keySet` is injectable only so the tests can sign with their own keys;
 * production always uses Lenog's JWKS.
 */
export async function verifyInboundToken(
  token: string,
  settings: IntegrationSettings,
  keySet: JWTVerifyGetKey = getJwkSet(settings.issuer),
): Promise<void> {
  const options: JWTVerifyOptions = {
    issuer: settings.issuer,
    audience: inboundAudience(settings.clientId),
    typ: INBOUND_TOKEN_TYPE,
    algorithms: ["ES256"],
    // `exp` is not required by the JWT spec, and jose only enforces an
    // expiry that is actually present — so a token with none would otherwise
    // be valid forever.
    requiredClaims: ["exp"],
  };
  const { payload } = await jwtVerify(token, keySet, options);
  if (payload.sub !== INBOUND_SUBJECT) {
    throw new Error(`unexpected subject: ${String(payload.sub)}`);
  }
}

/** Pulls the bearer token out of an Authorization header. */
export function bearerToken(header: unknown): string | null {
  if (typeof header !== "string") return null;
  const match = /^Bearer (.+)$/.exec(header.trim());
  return match ? match[1].trim() || null : null;
}

/* ── Outbound: asking Lenog for a token, then for its status ───────────── */

interface CachedToken {
  token: string;
  /** When we stop reusing it — already includes the safety window. */
  reuseUntil: number;
}

let cachedToken: CachedToken | null = null;
let inFlight: Promise<string> | null = null;

/** Only exported for the tests — a cached token would leak between cases. */
export function resetTokenCache(): void {
  cachedToken = null;
  inFlight = null;
}

export class LenogIntegrationError extends Error {
  constructor(
    /** The OAuth/OIDC error code, when Lenog gave one. */
    readonly code: string,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "LenogIntegrationError";
  }
}

async function requestToken(settings: IntegrationSettings): Promise<string> {
  const basic = Buffer.from(
    `${encodeURIComponent(settings.clientId)}:${encodeURIComponent(
      settings.clientSecret,
    )}`,
  ).toString("base64");

  let res: Response;
  try {
    res = await fetch(`${settings.issuer}/oidc/token`, {
      method: "POST",
      headers: {
        authorization: `Basic ${basic}`,
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        scope: INTEGRATION_SCOPE,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new LenogIntegrationError(
      "unreachable",
      `Could not reach Lenog's token endpoint: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }

  const body = (await res.json().catch(() => null)) as
    | { access_token?: unknown; expires_in?: unknown; error?: unknown }
    | null;

  if (!res.ok) {
    const code =
      typeof body?.error === "string" ? body.error : `http_${res.status}`;
    // No token to leak here, but the body is still Lenog's — only the error
    // code goes into our logs.
    throw new LenogIntegrationError(code, describeTokenError(code), res.status);
  }

  const token = body?.access_token;
  if (typeof token !== "string" || !token) {
    throw new LenogIntegrationError(
      "invalid_response",
      "Lenog's token response had no access_token.",
      res.status,
    );
  }

  // The contract says 600s; trust the response but never cache a token for
  // less than nothing, and never longer than it is valid.
  const expiresIn =
    typeof body?.expires_in === "number" && body.expires_in > 0
      ? body.expires_in
      : 600;
  cachedToken = {
    token,
    reuseUntil: Date.now() + expiresIn * 1000 - TOKEN_SAFETY_WINDOW_MS,
  };
  return token;
}

/**
 * A bearer token for Lenog, reusing the cached one until a minute before it
 * expires.
 *
 * Concurrent callers share one in-flight request — without that, a page that
 * fires several integration calls at once would mint a token per call.
 */
export async function getAccessToken(
  settings: IntegrationSettings,
  { forceRefresh = false } = {},
): Promise<string> {
  if (forceRefresh) {
    cachedToken = null;
    inFlight = null;
  } else if (cachedToken && Date.now() < cachedToken.reuseUntil) {
    return cachedToken.token;
  }
  inFlight ??= requestToken(settings).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export interface LenogStatus {
  ok: true;
  issuer?: string;
  system?: { id?: string; name?: string };
  time?: string;
}

async function callStatus(
  settings: IntegrationSettings,
  token: string,
): Promise<Response> {
  try {
    return await fetch(`${settings.issuer}/integration/v1/status`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new LenogIntegrationError(
      "unreachable",
      `Could not reach Lenog's status endpoint: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

/**
 * The HSEMS → Lenog half of the handshake: get a token, call Lenog's status
 * endpoint, and hand back what it said.
 *
 * A 401 means the token was rejected — most likely it was revoked, or Lenog
 * restarted and its signing state moved on while ours was still cached. One
 * fresh token is tried before giving up; a second 401 is a real failure, not
 * a stale cache.
 */
export async function checkLenogStatus(
  settings: IntegrationSettings,
): Promise<LenogStatus> {
  let token = await getAccessToken(settings);
  let res = await callStatus(settings, token);

  if (res.status === 401) {
    token = await getAccessToken(settings, { forceRefresh: true });
    res = await callStatus(settings, token);
  }

  const body = (await res.json().catch(() => null)) as
    | (Partial<LenogStatus> & { error?: unknown })
    | null;

  if (!res.ok) {
    const code =
      typeof body?.error === "string" ? body.error : `http_${res.status}`;
    throw new LenogIntegrationError(
      code,
      describeStatusError(code, res.status),
      res.status,
    );
  }
  if (body?.ok !== true) {
    throw new LenogIntegrationError(
      "invalid_response",
      "Lenog answered without ok:true.",
      res.status,
    );
  }
  return { ...body, ok: true };
}

/* ── Turning Lenog's error codes into something an admin can act on ────── */

function describeTokenError(code: string): string {
  switch (code) {
    case "invalid_client":
      return "Lenog rejected this system's credentials. SSO_CLIENT_ID or SSO_CLIENT_SECRET is wrong, or the system was removed from Lenog.";
    case "unauthorized_client":
      return "Lenog accepted the credentials but the data connection is not turned on for HSEMS yet. Tick it in Lenog → Systems → Edit → Data connection.";
    case "invalid_scope":
      return `Lenog refused the scope — it only issues "${INTEGRATION_SCOPE}".`;
    case "unsupported_grant_type":
      return "Lenog refused client_credentials for this system.";
    default:
      return `Lenog refused the token request (${code}).`;
  }
}

function describeStatusError(code: string, status: number): string {
  if (code === "invalid_token")
    return "Lenog rejected the token on its status endpoint.";
  if (code === "insufficient_scope")
    return `The token was not issued for "${INTEGRATION_SCOPE}".`;
  return `Lenog's status endpoint answered ${status} (${code}).`;
}

/** Logs a failure without ever touching the token or the secret. */
export function logIntegrationFailure(
  direction: "outbound" | "inbound",
  err: unknown,
): void {
  if (err instanceof LenogIntegrationError) {
    logger.warn(
      { direction, code: err.code, status: err.status },
      "Lenog data connection check failed",
    );
    return;
  }
  logger.warn(
    { direction, reason: err instanceof Error ? err.message : String(err) },
    "Lenog data connection check failed",
  );
}
