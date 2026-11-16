import {
  API_VERSION,
  AVAILABILITY_STATUSES,
  ENDPOINT_PARAMS,
  ERROR_CODES,
  MANHOUR_ID,
  PERSON_ID,
  REQUIRED_PARAMS,
  SOURCE_SYSTEM,
  type ApiErrorCode,
  type Contract,
  type EndpointPath,
  type Envelope,
  type Health,
  type ManhourRecord,
  type MonthlyCell,
  type MonthlyMeta,
  type Page,
  type Person,
  type PersonnelMeta,
} from "./contract";
import type { ProjectHubSettings } from "./config";

/* ── HSE MS → Project Hub read-only client ────────────────────────────────
   Server-to-server only. The bearer token lives in this object and goes in
   exactly one place, the Authorization header of a GET to the configured
   base URL. It is never logged, never put in an error, and never followed
   across a redirect (`redirect: "manual"`), so a misconfigured or
   compromised redirect cannot carry it to another host.

   There is no method in this file that sends anything but GET.

   This module reads Project Hub and returns plain objects. It does not
   import the database, does not write anything, and is not mounted on any
   route — wiring it to the Monthly Grid is a later, separately authorised
   stage.
*/

export type ClientErrorCode =
  | ApiErrorCode
  /** Client-side: a parameter failed the spec before any request was sent. */
  | "invalid_request"
  /** Network failure, DNS, connection refused. */
  | "unreachable"
  | "timeout"
  /**
   * A redirect or a non-JSON answer. With HUB_INTEGRATION_ENABLED off,
   * Project Hub's paths fall through to its sign-in gate — this is that.
   */
  | "integration_unavailable"
  /** JSON that is not a Project Hub v1 envelope. */
  | "unexpected_response"
  /** Pagination did not settle (stale cursors kept recurring, or a loop). */
  | "pagination_failed"
  /** An HTTP status with no recognised error code. */
  | "http_error";

/**
 * Why `integration_unavailable` (or an auth code inferred without a full
 * error envelope) was chosen — the evidence the response actually gave.
 */
export type ProjectHubErrorReason =
  /** 3xx: something other than the integration API answered. */
  | "redirected"
  /** 2xx/4xx with a body that is not JSON (e.g. an HTML sign-in page). */
  | "non_json_response"
  /**
   * 401 without Project Hub's integration error envelope and without its
   * WWW-Authenticate realm. The integration may be disabled, or a sign-in
   * gate or proxy answered; the token was neither accepted nor confirmed
   * invalid.
   */
  | "unauthorized_without_integration_envelope"
  /** Any other 4xx without the integration error envelope. */
  | "error_without_integration_envelope"
  /**
   * 401 with no envelope but with the documented
   * `WWW-Authenticate: Bearer realm="project-hub-integration"` header: the
   * integration's own auth layer refused the request.
   */
  | "integration_realm_header_only";

export class ProjectHubError extends Error {
  constructor(
    readonly code: ClientErrorCode,
    message: string,
    readonly status?: number,
    /** Project Hub's request id, for correlating with its logs. */
    readonly requestId?: string,
    /** From Retry-After on a 429. */
    readonly retryAfterMs?: number,
    /** The evidence behind the classification, where it is not a plain envelope code. */
    readonly reason?: ProjectHubErrorReason,
  ) {
    super(message);
    this.name = "ProjectHubError";
  }

  /** Safe to retry a GET after this. */
  get retryable(): boolean {
    return (
      this.code === "unreachable" ||
      this.code === "timeout" ||
      this.code === "rate_limited" ||
      this.code === "internal_error" ||
      (this.status !== undefined && this.status >= 502 && this.status <= 504)
    );
  }
}

export interface ClientOptions {
  /** Per attempt. */
  timeoutMs?: number;
  /** Total attempts for one GET, including the first. */
  maxAttempts?: number;
  /** First backoff; doubles each retry. */
  backoffMs?: number;
  /** A Retry-After above this is not waited out — the call fails instead. */
  maxRetryAfterMs?: number;
  /** Times a list may restart from the beginning on 409 cursor_stale. */
  maxStaleRestarts?: number;
  /** Hard stop for a single list traversal. */
  maxPages?: number;
  /**
   * Keep `name` on personnel. Off by default: even when Project Hub grants
   * personnel:identity, HSE MS drops the name unless this is turned on by a
   * separately approved decision (README §5 item 5 — business/DPO).
   */
  allowPersonIdentity?: boolean;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULTS = {
  timeoutMs: 10_000,
  maxAttempts: 3,
  backoffMs: 250,
  maxRetryAfterMs: 5_000,
  maxStaleRestarts: 2,
  maxPages: 500,
  allowPersonIdentity: false,
};

export interface ListResult<T, M> {
  items: T[];
  /** `meta` from the first page of the final traversal. */
  meta: M | undefined;
  total: number;
  pages: number;
  staleRestarts: number;
}

export interface PersonnelResult {
  items: Person[];
  meta: PersonnelMeta | undefined;
  /**
   * Field NAMES (never values) that arrived outside the allowlist and were
   * discarded. Should always be empty; anything here is a Project Hub defect
   * worth reporting.
   */
  droppedFields: string[];
  /** True when Project Hub sent a name and HSE MS discarded it. */
  identityWithheld: boolean;
}

type Query = Record<string, unknown>;

export class ProjectHubClient {
  readonly #baseUrl: string;
  readonly #token: string;
  readonly #o: Required<Omit<ClientOptions, "fetch" | "sleep">>;
  readonly #fetch: typeof fetch;
  readonly #sleep: (ms: number) => Promise<void>;

  constructor(settings: ProjectHubSettings, options: ClientOptions = {}) {
    this.#baseUrl = settings.baseUrl.replace(/\/+$/, "");
    this.#token = settings.token;
    const { fetch: f, sleep, ...rest } = options;
    this.#o = { ...DEFAULTS, ...stripUndefined(rest) };
    this.#fetch = f ?? globalThis.fetch;
    this.#sleep = sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Keeps the token out of console.log / util.inspect / JSON.stringify. */
  toJSON(): Record<string, unknown> {
    return { baseUrl: this.#baseUrl };
  }
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return `ProjectHubClient { baseUrl: ${this.#baseUrl} }`;
  }

  /* ── Endpoints ──────────────────────────────────────────────────────── */

  async health(): Promise<Health> {
    return (await this.#get<Health>("/health", "/health", {})).data;
  }

  /** One page of /manhours. */
  manhoursPage(query: Query = {}): Promise<Envelope<ManhourRecord[]>> {
    return this.#get("/manhours", "/manhours", query);
  }

  /** Every /manhours record matching the filters, across all pages. */
  listManhours(query: Query = {}): Promise<ListResult<ManhourRecord, Record<string, unknown>>> {
    return this.#list("/manhours", query);
  }

  async getManhour(id: string): Promise<ManhourRecord> {
    if (!MANHOUR_ID.test(id)) {
      throw new ProjectHubError("invalid_request", "Manhour id must be a UUID.");
    }
    return (
      await this.#get<ManhourRecord>("/manhours/{id}", `/manhours/${encodeURIComponent(id)}`, {})
    ).data;
  }

  /** Calendar-month cells across all pages, with the first page's meta. */
  monthly(query: Query): Promise<ListResult<MonthlyCell, MonthlyMeta>> {
    return this.#list("/manhours/monthly", query);
  }

  listContracts(query: Query = {}): Promise<ListResult<Contract, Record<string, unknown>>> {
    return this.#list("/contracts", query);
  }

  async listPersonnel(query: Query = {}): Promise<PersonnelResult> {
    const raw = await this.#list<Record<string, unknown>, PersonnelMeta>("/personnel", query);
    return this.#restrictPersonnel(raw.items, raw.meta);
  }

  async getPerson(id: string): Promise<PersonnelResult> {
    if (!PERSON_ID.test(id)) {
      throw new ProjectHubError("invalid_request", "Person id must look like MP-####.");
    }
    const env = await this.#get<Record<string, unknown>, PersonnelMeta>(
      "/personnel/{id}",
      `/personnel/${encodeURIComponent(id)}`,
      {},
    );
    return this.#restrictPersonnel([env.data], env.meta);
  }

  /* ── Personnel allowlist (defence in depth) ─────────────────────────────
     Project Hub already allowlists. This rebuilds every person from the
     allowlisted fields only, so a Project Hub regression that started
     sending, say, an I/C number would be dropped here rather than flowing
     on into HSE MS. */

  #restrictPersonnel(
    raw: Record<string, unknown>[],
    meta: PersonnelMeta | undefined,
  ): PersonnelResult {
    const dropped = new Set<string>();
    let identityWithheld = false;
    const items = raw.map((p) => {
      for (const k of Object.keys(p)) if (!PERSON_FIELDS.has(k)) dropped.add(k);
      const cls = asRecord(p.classification);
      const avail = asRecord(p.availability);
      for (const k of Object.keys(cls)) if (!CLASSIFICATION_FIELDS.has(k)) dropped.add(`classification.${k}`);
      for (const k of Object.keys(avail)) if (!AVAILABILITY_FIELDS.has(k)) dropped.add(`availability.${k}`);

      const status = avail.status;
      const person: Person = {
        id: String(p.id),
        idStability: "pool-id",
        position: strOrNull(p.position),
        classification: { value: strOrNull(cls.value), system: "project-hub" },
        location: strOrNull(p.location),
        availability: {
          // Anything outside the documented enum is treated as unknown,
          // never as available.
          status: (AVAILABILITY_STATUSES as readonly unknown[]).includes(status)
            ? (status as Person["availability"]["status"])
            : "unknown",
          projects: Array.isArray(avail.projects) ? avail.projects.map(String) : [],
          asOf: String(avail.asOf ?? ""),
          basis: "project-hub-assignments",
        },
        personnelStatus: { value: null, supported: false },
        source: String(p.source ?? ""),
      };
      if (typeof p.name === "string") {
        if (this.#o.allowPersonIdentity && meta?.identityIncluded === true) {
          person.name = p.name;
        } else {
          identityWithheld = true;
        }
      }
      return person;
    });
    return { items, meta, droppedFields: [...dropped].sort(), identityWithheld };
  }

  /* ── Pagination ────────────────────────────────────────────────────── */

  async #list<T, M = Record<string, unknown>>(
    path: EndpointPath,
    query: Query,
  ): Promise<ListResult<T, M>> {
    if ("cursor" in query) {
      throw new ProjectHubError("invalid_request", "Pass no cursor to a full list; it pages itself.");
    }
    let staleRestarts = 0;
    for (;;) {
      try {
        return { ...(await this.#traverse<T, M>(path, query)), staleRestarts };
      } catch (err) {
        // The data changed mid-traversal. Pages already read belong to the
        // old version, so they are discarded and the list starts over —
        // mixing two versions would double-count or drop records.
        if (err instanceof ProjectHubError && err.code === "cursor_stale" && staleRestarts < this.#o.maxStaleRestarts) {
          staleRestarts++;
          continue;
        }
        if (err instanceof ProjectHubError && err.code === "cursor_stale") {
          throw new ProjectHubError(
            "pagination_failed",
            `Project Hub data kept changing during pagination (${staleRestarts + 1} attempts).`,
            409,
            err.requestId,
          );
        }
        throw err;
      }
    }
  }

  async #traverse<T, M>(path: EndpointPath, query: Query) {
    const items: T[] = [];
    const seen = new Set<string>();
    let meta: M | undefined;
    let total = 0;
    let cursor: string | null = null;
    let pages = 0;
    do {
      if (pages >= this.#o.maxPages) {
        throw new ProjectHubError("pagination_failed", `Stopped after ${pages} pages.`);
      }
      const env: Envelope<T[], M> = await this.#get<T[], M>(
        path,
        path,
        cursor ? { ...query, cursor } : query,
      );
      pages++;
      if (!Array.isArray(env.data) || !isPage(env.page)) {
        throw new ProjectHubError("unexpected_response", `${path} returned a list without a page block.`);
      }
      if (pages === 1) {
        meta = env.meta;
        total = env.page.total;
      }
      items.push(...env.data);
      cursor = env.page.nextCursor;
      if (cursor !== null) {
        if (seen.has(cursor)) {
          throw new ProjectHubError("pagination_failed", "Project Hub returned the same cursor twice.");
        }
        seen.add(cursor);
      }
    } while (cursor !== null);
    return { items, meta, total, pages };
  }

  /* ── One GET, with timeout and safe retry ──────────────────────────── */

  async #get<T, M = Record<string, unknown>>(
    spec: EndpointPath,
    path: string,
    query: Query,
  ): Promise<Envelope<T, M>> {
    const url = this.#buildUrl(spec, path, query);
    let attempt = 0;
    for (;;) {
      attempt++;
      try {
        return await this.#once<T, M>(url, spec);
      } catch (err) {
        if (!(err instanceof ProjectHubError) || !err.retryable || attempt >= this.#o.maxAttempts) {
          throw err;
        }
        let wait = this.#o.backoffMs * 2 ** (attempt - 1);
        if (err.code === "rate_limited") {
          const ra = err.retryAfterMs;
          if (ra === undefined || ra > this.#o.maxRetryAfterMs) throw err;
          wait = Math.max(wait, ra);
        }
        await this.#sleep(wait);
      }
    }
  }

  #buildUrl(spec: EndpointPath, path: string, query: Query): string {
    const allowed: Record<string, (v: unknown) => string> = ENDPOINT_PARAMS[spec];
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) {
      if (value === undefined) continue;
      const check = allowed[name];
      if (!check) {
        throw new ProjectHubError("invalid_request", `${spec} has no "${name}" parameter.`);
      }
      try {
        params.set(name, check(value));
      } catch (e) {
        throw new ProjectHubError(
          "invalid_request",
          `${spec} "${name}" ${e instanceof Error ? e.message : "is invalid"}.`,
        );
      }
    }
    for (const name of REQUIRED_PARAMS[spec] ?? []) {
      if (!params.has(name)) {
        throw new ProjectHubError("invalid_request", `${spec} requires "${name}".`);
      }
    }
    if (params.has("from") && params.has("to") && params.get("to")! < params.get("from")!) {
      throw new ProjectHubError("invalid_request", `${spec} "to" must not be before "from".`);
    }
    const qs = params.toString();
    return `${this.#baseUrl}${path}${qs ? `?${qs}` : ""}`;
  }

  async #once<T, M>(url: string, spec: EndpointPath): Promise<Envelope<T, M>> {
    let res: Response;
    try {
      res = await this.#fetch(url, {
        method: "GET",
        headers: { authorization: `Bearer ${this.#token}`, accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(this.#o.timeoutMs),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        throw new ProjectHubError("timeout", `Project Hub did not answer ${spec} within ${this.#o.timeoutMs} ms.`);
      }
      // The underlying message can echo the URL; the URL holds no secret,
      // but keep it generic anyway.
      throw new ProjectHubError("unreachable", `Could not reach Project Hub for ${spec}.`);
    }

    const requestId = res.headers.get("x-request-id") ?? undefined;

    if (res.status >= 300 && res.status < 400) {
      throw new ProjectHubError(
        "integration_unavailable",
        `Project Hub redirected ${spec} (status ${res.status}) — the integration API did not answer; it may not be enabled there.`,
        res.status,
        requestId,
        undefined,
        "redirected",
      );
    }

    const type = res.headers.get("content-type") ?? "";
    let body: unknown;
    try {
      body = type.includes("application/json") ? await res.json() : undefined;
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        throw new ProjectHubError("timeout", `Project Hub did not finish ${spec} within ${this.#o.timeoutMs} ms.`);
      }
      body = undefined;
    }
    if (body === undefined) await res.body?.cancel().catch(() => {});

    if (!res.ok) throw this.#classifyFailure(res, body, spec, requestId);

    if (body === undefined) {
      throw new ProjectHubError(
        "integration_unavailable",
        `Project Hub answered ${spec} with ${res.status} and no JSON — the integration API did not answer; it may not be enabled there.`,
        res.status,
        requestId,
        undefined,
        "non_json_response",
      );
    }

    const b = asRecord(body);

    if (b.apiVersion !== API_VERSION || asRecord(b.source).system !== SOURCE_SYSTEM || !("data" in b)) {
      throw new ProjectHubError(
        "unexpected_response",
        `${spec} did not return a Project Hub v${API_VERSION} envelope.`,
        res.status,
        requestId,
      );
    }
    return b as unknown as Envelope<T, M>;
  }

  /* ── Classifying a non-2xx answer ───────────────────────────────────────
     An error code is trusted only when the body is Project Hub's documented
     integration error envelope (components.schemas.Error: apiVersion "1",
     error.code from the documented list, error.message; source.system, when
     present, "lenog-project-hub"). Anything else — a sign-in page, a proxy's
     401, a JSON body of another shape — did not come from the integration
     API, so its status alone is not taken as a verdict on the token. */

  #classifyFailure(
    res: Response,
    body: unknown,
    spec: string,
    headerRequestId: string | undefined,
  ): ProjectHubError {
    const status = res.status;
    const env = integrationErrorEnvelope(body);

    if (env) {
      // A documented code that cannot occur on this status (e.g. a 401
      // claiming not_found) is not reliable evidence either.
      if (status === 401 && env.code !== "auth_required" && env.code !== "invalid_credentials") {
        return new ProjectHubError(
          "unexpected_response",
          `Project Hub answered ${spec} with 401 and an error code that is not an authentication code.`,
          status,
          env.requestId ?? headerRequestId,
        );
      }
      const ra = Number(res.headers.get("retry-after") ?? NaN);
      return new ProjectHubError(
        env.code,
        describe(env.code, spec, status),
        status,
        env.requestId ?? headerRequestId,
        env.code === "rate_limited" && Number.isFinite(ra) && ra >= 0 ? ra * 1000 : undefined,
      );
    }

    if (status >= 500) {
      return new ProjectHubError("http_error", `Project Hub answered ${spec} with ${status}.`, status, headerRequestId);
    }

    if (status === 401) {
      // The documented 401 header is evidence that the integration's own auth
      // layer answered, even without a body. Missing vs invalid then follows
      // from whether a token was sent at all.
      if (hasIntegrationRealm(res.headers.get("www-authenticate"))) {
        const code = this.#token.length > 0 ? "invalid_credentials" : "auth_required";
        return new ProjectHubError(
          code,
          describe(code, spec, status),
          status,
          headerRequestId,
          undefined,
          "integration_realm_header_only",
        );
      }
      return new ProjectHubError(
        "integration_unavailable",
        `Project Hub answered ${spec} with 401 but not in its integration error format. ` +
          "The integration API may be disabled, or a sign-in gate or proxy answered; " +
          "the service token was neither accepted nor confirmed invalid.",
        status,
        headerRequestId,
        undefined,
        "unauthorized_without_integration_envelope",
      );
    }

    return new ProjectHubError(
      "integration_unavailable",
      `Project Hub answered ${spec} with ${status} but not in its integration error format — the integration API did not answer; it may not be enabled there.`,
      status,
      headerRequestId,
      undefined,
      body === undefined ? "non_json_response" : "error_without_integration_envelope",
    );
  }
}

/* ── Helpers ────────────────────────────────────────────────────────────── */

const PERSON_FIELDS = new Set([
  "id",
  "idStability",
  "name",
  "position",
  "classification",
  "location",
  "availability",
  "personnelStatus",
  "source",
]);
const CLASSIFICATION_FIELDS = new Set(["value", "system"]);
const AVAILABILITY_FIELDS = new Set(["status", "projects", "asOf", "basis"]);

/** The documented integration error envelope, or null if `body` is not one. */
function integrationErrorEnvelope(
  body: unknown,
): { code: ApiErrorCode; requestId?: string } | null {
  const b = asRecord(body);
  const e = asRecord(b.error);
  if (b.apiVersion !== API_VERSION) return null;
  if (!(ERROR_CODES as readonly unknown[]).includes(e.code)) return null;
  if (typeof e.message !== "string") return null;
  if ("source" in b && asRecord(b.source).system !== SOURCE_SYSTEM) return null;
  return {
    code: e.code as ApiErrorCode,
    requestId: typeof b.requestId === "string" ? b.requestId : undefined,
  };
}

/** `Bearer realm="project-hub-integration"` — the spec's 401 header. */
function hasIntegrationRealm(header: string | null): boolean {
  return !!header && /^\s*Bearer\b[^]*\brealm="project-hub-integration"/i.test(header);
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function isPage(v: unknown): v is Page {
  const p = asRecord(v);
  return (
    typeof p.limit === "number" &&
    typeof p.returned === "number" &&
    typeof p.total === "number" &&
    (p.nextCursor === null || typeof p.nextCursor === "string")
  );
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Actionable text per code — never Project Hub's own message, never a value. */
function describe(code: ClientErrorCode, spec: string, status: number): string {
  switch (code) {
    case "auth_required":
      return "Project Hub received no service token.";
    case "invalid_credentials":
      return "Project Hub rejected the service token (unknown, expired or disabled).";
    case "insufficient_scope":
      return `The service token's scopes do not cover ${spec}.`;
    case "rate_limited":
      return "Project Hub rate limit reached.";
    case "cursor_stale":
      return "Project Hub data changed during pagination.";
    case "not_found":
      return `${spec}: no such record.`;
    case "method_not_allowed":
      return "Project Hub refused the method (read-only API).";
    case "internal_error":
      return "Project Hub could not complete the request.";
    case "unknown_parameter":
    case "invalid_parameter":
    case "missing_parameter":
    case "invalid_cursor":
    case "invalid_identifier":
      return `Project Hub refused the ${spec} request (${code}).`;
    default:
      return `Project Hub answered ${spec} with ${status}.`;
  }
}
