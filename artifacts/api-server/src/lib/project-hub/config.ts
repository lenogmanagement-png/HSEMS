/* ── Project Hub client settings (server-side only) ───────────────────────
   Three server environment variables / Replit Secrets. None is set by this
   change; with any of them missing the client is simply not configured.

     PROJECT_HUB_INTEGRATION_ENABLED  must be exactly "true" — default off
     PROJECT_HUB_BASE_URL             full API base, ending in /api/integration/v1
     PROJECT_HUB_SERVICE_TOKEN        the bearer token Project Hub issued to HSE MS

   The token is deliberately NOT the Lenog SSO secret: Project Hub's service
   auth is a separate per-client bearer token (Stage 3B-1 README §2), and
   reusing sign-in credentials would tie the two together.

   Never read from the browser bundle: this file lives in the API server and
   nothing under `artifacts/data-app` can import it.
*/

export interface ProjectHubSettings {
  /** No trailing slash, so `${baseUrl}/path` is always right. */
  baseUrl: string;
  token: string;
}

export type SettingsResult =
  | { ok: true; settings: ProjectHubSettings }
  | { ok: false; reason: "disabled" | "not_configured" | "invalid_base_url" | "invalid_token" };

/** Project Hub requires ≥ 32 characters from a cryptographic generator. */
export const MIN_TOKEN_LENGTH = 32;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * Plain HTTP is refused except to this machine (the synthetic test server):
 * a bearer token over cleartext to a real host would be readable in transit.
 */
export function isAcceptableBaseUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password || url.search || url.hash) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && LOOPBACK.has(url.hostname);
}

export function readProjectHubSettings(
  env: Record<string, string | undefined> = process.env,
): SettingsResult {
  if (env.PROJECT_HUB_INTEGRATION_ENABLED !== "true") {
    return { ok: false, reason: "disabled" };
  }
  const base = env.PROJECT_HUB_BASE_URL?.trim();
  const token = env.PROJECT_HUB_SERVICE_TOKEN?.trim();
  if (!base || !token) return { ok: false, reason: "not_configured" };
  if (!isAcceptableBaseUrl(base)) return { ok: false, reason: "invalid_base_url" };
  if (token.length < MIN_TOKEN_LENGTH || /\s/.test(token)) {
    return { ok: false, reason: "invalid_token" };
  }
  return { ok: true, settings: { baseUrl: base.replace(/\/+$/, ""), token } };
}
