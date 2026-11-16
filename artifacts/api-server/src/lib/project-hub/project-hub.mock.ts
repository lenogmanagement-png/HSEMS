import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/* ── Synthetic Project Hub (tests only) ───────────────────────────────────
   A local HTTP server on 127.0.0.1 that behaves like Project Hub Stage 3B-1
   as documented in docs/openapi.json and docs/README.md: SHA-256 token
   check, scopes, GET/HEAD only, 405 after auth, unknown/repeated/oversized
   parameters → 400, version-bound cursors → 409 cursor_stale, and the
   sign-in fall-through when the integration is disabled.

   Every record is synthetic. No real project, person or figure appears here,
   and nothing connects to a real Project Hub. The tests validate this
   server's responses against the OpenAPI schemas, so it cannot drift from
   the contract unnoticed.
*/

export interface MockClient {
  id: string;
  token: string;
  scopes: string[];
  expires?: string;
  disabled?: boolean;
}

/**
 * How a request is answered when the integration is not serving it. The
 * Stage 3B-1 README says only that the path "falls through to the normal
 * sign-in gate and returns no data"; the exact shape is not documented, so
 * every plausible shape is simulated and none is assumed.
 */
export type DisabledResponse =
  | "redirect" //          302 → /login
  | "signin-401-json" //   401 {"error":"Not signed in"} — JSON, but not the integration envelope
  | "signin-401-html" //   401 text/html sign-in page
  | "signin-401-empty"; // 401 with no body and no WWW-Authenticate

/**
 * Integration-layer 401 variants that differ from the documented envelope,
 * for regression tests of the client's classification.
 */
export type AuthFailureShape =
  | "envelope" //            documented: Error envelope + WWW-Authenticate realm
  | "realm-header-only" //   no body, but the documented WWW-Authenticate realm
  | "spoofed-code"; //       {"error":{"code":"invalid_credentials"}} with no apiVersion — not trustworthy

export interface MockState {
  enabled: boolean;
  disabledResponse: DisabledResponse;
  authFailureShape: AuthFailureShape;
  version: number;
  delayMs: number;
  /** Next N requests answer 500 internal_error. */
  failNext: number;
  /** Next N requests answer 429 with this Retry-After (seconds). */
  rateLimitNext: number;
  retryAfterSec: number;
  /** Bump the data version after this many more successful list pages. */
  bumpVersionAfterPages: number | null;
  /** Simulate a Project Hub regression that leaks restricted person fields. */
  leakRestrictedFields: boolean;
  /** Close the socket without answering. */
  dropConnections: boolean;
  requests: { method: string; path: string; authorized: boolean }[];
}

export interface MockProjectHub {
  baseUrl: string;
  state: MockState;
  clients: MockClient[];
  close(): Promise<void>;
}

export function syntheticToken(): string {
  return randomBytes(32).toString("base64url");
}

const sha256 = (s: string) => createHash("sha256").update(s).digest();

/* ── Synthetic data ─────────────────────────────────────────────────────── */

const REG = { version: 14, lastModified: "2026-11-15T09:12:00.000Z" };

function project(id: number, found = true) {
  const codes: Record<number, string> = { 901: "P99901", 902: "C99-902", 903: "P99903" };
  return found
    ? { id, code: codes[id] ?? null, kind: id === 902 ? "Contract" : "Project", found: true }
    : { id, code: codes[id] ?? null, kind: null, found: false };
}

function record(
  n: number,
  p: number,
  start: string | null,
  end: string | null,
  lenog: number,
  sub: number,
  status: string,
  extra: Record<string, unknown> = {},
) {
  const permanent = n <= 5;
  return {
    id: permanent ? `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` : null,
    legacyId: `MHR-${String(n).padStart(5, "0")}`,
    identifierStatus: permanent ? "permanent" : "legacy-only",
    project: project(p, p !== 903),
    period: { start, end },
    categorySystem: "project-hub",
    hours: { lenog, subcontractor: sub, total: lenog + sub },
    headcount: 10,
    daily: { present: false },
    verification: { status, on: status === "Verified" ? "2026-11-01" : null },
    review: { status: "ok", codes: [] as string[] },
    pendingDeletion: false,
    reportedOn: end,
    version: { register: REG.version, record: null, recordVersioning: "unsupported" },
    lastModified: { register: REG.lastModified, record: null },
    source: "lenog-project-hub",
    ...extra,
  };
}

export const MANHOURS = [
  record(1, 901, "2026-10-05", "2026-10-11", 420, 180, "Verified"),
  record(2, 901, "2026-10-12", "2026-10-18", 400, 200, "Unverified"),
  record(3, 901, "2026-09-28", "2026-10-04", 350, 0, "Unverified", {
    review: { status: "needs-review", codes: ["CROSS_MONTH_NO_DAILY"] },
  }),
  record(4, 902, "2026-09-28", "2026-10-04", 300, 200, "Verified", {
    daily: {
      present: true,
      days: 7,
      valid: true,
      months: {
        "2026-09": { lenog: 129, subcontractor: 86, total: 215 },
        "2026-10": { lenog: 171, subcontractor: 114, total: 285 },
      },
    },
  }),
  record(5, 902, "2026-09-07", "2026-09-13", 200, 100, "Pending Verification"),
  record(6, 903, "2026-08-03", "2026-08-09", 100, 0, "Verified"),
  record(7, 901, null, "2026-08-30", 160, 40, "Unverified", {
    review: { status: "needs-review", codes: ["START_MISSING"] },
  }),
];

export const CONTRACTS = [
  { id: 901, reference: "P99901", name: "SYNTHETIC PROJECT A", site: "Yard", status: "active", source: "lenog-project-hub" },
  { id: 902, reference: "C99-902", name: "SYNTHETIC CONTRACT", site: "Yard", status: "active", source: "lenog-project-hub" },
  { id: 904, reference: null, name: "SYNTHETIC HQ SUPPORT", site: "Office", status: "active", source: "lenog-project-hub" },
  { id: 905, reference: "C99-905", name: "SYNTHETIC CLOSED", site: "Offshore", status: "closed", source: "lenog-project-hub" },
];

export const PERSONNEL = [
  person(1, "Fitter", "Direct", "Labuan", "on-project", ["P99901"]),
  person(2, "Welder", "Direct", "Labuan", "available", []),
  person(3, "Fitter", "Direct", "Labuan", "named-in-readiness", ["P99901"]),
  person(4, "Rigger", "Casual", "Miri", "unknown", []),
  person(5, "Supervisor", null, "Bintulu", "available", []),
];

function person(n: number, position: string, cls: string | null, location: string, status: string, projects: string[]) {
  return {
    id: `MP-${String(n).padStart(4, "0")}`,
    idStability: "pool-id",
    name: `SYNTHETIC PERSON ${n}`,
    position,
    classification: { value: cls, system: "project-hub" },
    location,
    availability: { status, projects, asOf: "2026-11-16", basis: "project-hub-assignments" },
    personnelStatus: { value: null, supported: false },
    source: "lenog-project-hub",
  };
}

const UNRESOLVED_3 = {
  id: "00000000-0000-4000-8000-000000000003",
  legacyId: "MHR-00003",
  reasons: ["CROSS_MONTH_NO_DAILY"],
  period: { start: "2026-09-28", end: "2026-10-04" },
  hours: { lenog: 350, subcontractor: 0 },
  verification: "Unverified",
  possibleMonths: ["2026-09", "2026-10"],
};

const block = (lenog: number, sub: number, records: number) => ({ lenog, subcontractor: sub, total: lenog + sub, records });

/** Hand-built cells mirroring MANHOURS under the documented monthly rules. */
const CELLS: Record<string, Record<string, unknown>> = {
  "901:2026-08": { status: "incomplete", verified: block(0, 0, 0), unverified: block(0, 0, 0), reportedZero: false, unresolved: [{ id: null, legacyId: "MHR-00007", reasons: ["START_MISSING"], period: { start: null, end: "2026-08-30" }, hours: { lenog: 160, subcontractor: 40 }, verification: "Unverified", possibleMonths: ["2026-08"] }], hub: 200, endDate: 200 },
  "901:2026-09": { status: "incomplete", verified: block(0, 0, 0), unverified: block(0, 0, 0), reportedZero: false, unresolved: [UNRESOLVED_3], hub: null, endDate: 0 },
  "901:2026-10": { status: "incomplete", verified: block(420, 180, 1), unverified: block(400, 200, 1), reportedZero: false, unresolved: [UNRESOLVED_3], hub: 1550, endDate: 1550 },
  "902:2026-06": { status: "verified", verified: block(0, 0, 1), unverified: block(0, 0, 0), reportedZero: true, unresolved: [], hub: 0, endDate: 0 },
  "902:2026-07": { status: "history-only", verified: block(0, 0, 0), unverified: block(0, 0, 0), reportedZero: false, unresolved: [], hub: 900, endDate: 0 },
  "902:2026-09": { status: "provisional", verified: block(129, 86, 1), unverified: block(200, 100, 1), reportedZero: false, unresolved: [], hub: 300, endDate: 300 },
  "902:2026-10": { status: "verified", verified: block(171, 114, 1), unverified: block(0, 0, 0), reportedZero: false, unresolved: [], hub: 480, endDate: 500 },
  "903:2026-08": { status: "verified", verified: block(100, 0, 1), unverified: block(0, 0, 0), reportedZero: false, unresolved: [], hub: 100, endDate: 100 },
};

const MONTHLY_PROJECTS = [901, 902, 903];

function monthlyCells(q: URLSearchParams) {
  const year = Number(q.get("year"));
  const months = q.has("month") ? [Number(q.get("month"))] : Array.from({ length: 12 }, (_, i) => i + 1);
  const projects = q.has("project") ? MONTHLY_PROJECTS.filter((p) => p === Number(q.get("project"))) : MONTHLY_PROJECTS;
  const category = q.get("category") ?? "all";
  const verification = q.get("verification") ?? "all";
  const out: Record<string, unknown>[] = [];
  for (const p of projects) {
    for (const m of months) {
      const month = `${year}-${String(m).padStart(2, "0")}`;
      const c = CELLS[`${p}:${month}`] ?? {
        status: "no-data", verified: block(0, 0, 0), unverified: block(0, 0, 0), reportedZero: false, unresolved: [], hub: null, endDate: 0,
      };
      const filterBlock = (b: unknown) => {
        if (!b) return b;
        const x = { ...(b as Record<string, number>) };
        if (category === "lenog") { x.subcontractor = null as unknown as number; x.total = x.lenog; }
        if (category === "subcontractor") { x.lenog = null as unknown as number; x.total = x.subcontractor; }
        return x;
      };
      out.push({
        project: project(p, p !== 903),
        month,
        status: c.status,
        final: c.status === "verified",
        categorySystem: "project-hub",
        verified: verification === "unverified" ? null : filterBlock(c.verified),
        unverified: verification === "verified" ? null : filterBlock(c.unverified),
        reportedZero: c.reportedZero,
        unresolved: c.unresolved,
        hubStoredMonthlyTotal: c.hub,
        consistency: { recordsEndDateTotal: c.endDate, hubStoredMonthlyTotal: c.hub, differs: c.hub !== null && c.hub !== c.endDate },
      });
    }
  }
  return out;
}

/* ── Routing ────────────────────────────────────────────────────────────── */

const PREFIX = "/api/integration/v1";

const ROUTES: { re: RegExp; scope: string | null; params: string[] }[] = [
  { re: /^\/health$/, scope: null, params: [] },
  { re: /^\/manhours\/monthly$/, scope: "manhours:read", params: ["year", "month", "project", "category", "verification", "limit", "cursor"] },
  { re: /^\/manhours\/([^/]+)$/, scope: "manhours:read", params: [] },
  { re: /^\/manhours$/, scope: "manhours:read", params: ["project", "reference", "from", "to", "month", "verification", "review", "identifier", "limit", "cursor"] },
  { re: /^\/contracts$/, scope: "contracts:read", params: ["reference", "status", "limit", "cursor"] },
  { re: /^\/personnel\/([^/]+)$/, scope: "personnel:read", params: [] },
  { re: /^\/personnel$/, scope: "personnel:read", params: ["availability", "position", "location", "classification", "project", "limit", "cursor"] },
];

export async function startMockProjectHub(clients: MockClient[], overrides: Partial<MockState> = {}): Promise<MockProjectHub> {
  const state: MockState = {
    enabled: true,
    disabledResponse: "redirect",
    authFailureShape: "envelope",
    version: REG.version,
    delayMs: 0,
    failNext: 0,
    rateLimitNext: 0,
    retryAfterSec: 1,
    bumpVersionAfterPages: null,
    leakRestrictedFields: false,
    dropConnections: false,
    requests: [],
    ...overrides,
  };
  const hashed = clients.map((c) => ({ ...c, hash: sha256(c.token) }));

  const server: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const requestId = randomBytes(8).toString("hex");
    const send = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) => {
      res.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-request-id": requestId,
        ...headers,
      });
      res.end(req.method === "HEAD" ? undefined : JSON.stringify({ apiVersion: "1", source: { system: "lenog-project-hub" }, requestId, ...body }));
    };
    const fail = (status: number, code: string, message: string, headers: Record<string, string> = {}) =>
      send(status, { error: { code, message } }, headers);

    if (state.dropConnections) {
      req.socket.destroy();
      return;
    }
    if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
    if (res.destroyed) return;

    // Disabled: the path falls through to Project Hub's sign-in gate.
    // `x-mock-non-integration` only tells the test harness not to validate
    // this body against the integration spec — it is not a Project Hub header.
    if (!state.enabled || !url.pathname.startsWith(PREFIX)) {
      switch (state.disabledResponse) {
        case "redirect":
          res.writeHead(302, { location: "/login", "x-mock-non-integration": "1" });
          return void res.end();
        case "signin-401-json":
          res.writeHead(401, { "content-type": "application/json", "x-mock-non-integration": "1" });
          return void res.end(JSON.stringify({ error: "Not signed in" }));
        case "signin-401-html":
          res.writeHead(401, { "content-type": "text/html; charset=utf-8", "x-mock-non-integration": "1" });
          return void res.end("<!doctype html><title>Sign in</title><form>Sign in</form>");
        case "signin-401-empty":
          res.writeHead(401, { "x-mock-non-integration": "1" });
          return void res.end();
      }
    }

    const auth = req.headers.authorization;
    const m = typeof auth === "string" ? /^Bearer (\S+)$/.exec(auth) : null;
    const path = url.pathname.slice(PREFIX.length) || "/";
    state.requests.push({ method: req.method ?? "", path, authorized: !!m });

    const REALM = { "www-authenticate": 'Bearer realm="project-hub-integration"' };
    const authFail = (code: "auth_required" | "invalid_credentials", message: string) => {
      switch (state.authFailureShape) {
        case "envelope":
          return fail(401, code, message, REALM);
        case "realm-header-only":
          res.writeHead(401, { ...REALM, "x-mock-non-integration": "1" });
          return void res.end();
        case "spoofed-code":
          res.writeHead(401, { "content-type": "application/json", "x-mock-non-integration": "1" });
          return void res.end(JSON.stringify({ error: { code: "invalid_credentials" } }));
      }
    };

    if (!m) return authFail("auth_required", "Service credentials are required");
    const h = sha256(m[1]);
    let client: (typeof hashed)[number] | undefined;
    for (const c of hashed) if (timingSafeEqual(c.hash, h)) client = c; // compare against every client
    const expired = client?.expires !== undefined && Date.parse(client.expires) <= Date.now();
    if (!client || client.disabled || expired) {
      return authFail("invalid_credentials", "The service credentials are not valid");
    }

    if (req.method !== "GET" && req.method !== "HEAD") return fail(405, "method_not_allowed", "This API is read-only");

    if (state.rateLimitNext > 0) {
      state.rateLimitNext--;
      return fail(429, "rate_limited", "Too many requests; retry later", { "retry-after": String(state.retryAfterSec) });
    }
    if (state.failNext > 0) {
      state.failNext--;
      return fail(500, "internal_error", "The request could not be completed");
    }

    const route = ROUTES.find((r) => r.re.test(path));
    if (!route) return fail(404, "not_found", "No such endpoint");
    if (route.scope && !client.scopes.includes(route.scope)) return fail(403, "insufficient_scope", "These credentials do not permit this request");

    const seen = new Set<string>();
    for (const [k, v] of url.searchParams) {
      if (!route.params.includes(k)) return fail(400, "unknown_parameter", `Unknown parameter: ${k}`);
      if (seen.has(k)) return fail(400, "invalid_parameter", `Repeated parameter: ${k}`);
      seen.add(k);
      if (v.length > 100) return fail(400, "invalid_parameter", `${k} is too long`);
    }
    const q = url.searchParams;
    const limit = q.has("limit") ? Number(q.get("limit")) : 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) return fail(400, "invalid_parameter", "limit must be between 1 and 200");

    const identity = client.scopes.includes("personnel:identity");
    const shapePerson = (p: (typeof PERSONNEL)[number]) => {
      const { name, ...rest } = p;
      const out: Record<string, unknown> = identity ? { ...rest, name } : { ...rest };
      if (state.leakRestrictedFields) {
        out.nric = "000000-00-0000";
        out.blacklisted = true;
        (out.availability as Record<string, unknown>) = { ...(out.availability as object), eligibility: "restricted" };
      }
      return out;
    };
    const personnelMeta = { fields: "allowlisted", identityIncluded: identity, matching: "no cross-system matching", availabilityBasis: "assignments-only", eligibilityIncluded: false };

    // Single-record routes
    const one = route.re.exec(path);
    if (route.re.source.includes("manhours\\/([^/]+)")) {
      const id = one![1];
      if (!/^[0-9a-f-]{36}$/i.test(id)) return fail(400, "invalid_identifier", "id must be a UUID");
      const rec = MANHOURS.filter((r) => r.id === id);
      if (!rec.length) return fail(404, "not_found", "No record with this id");
      return send(200, { generatedAt: new Date().toISOString(), meta: { sharedByIdenticalRecords: rec.length }, data: rec[0] });
    }
    if (route.re.source.includes("personnel\\/([^/]+)")) {
      const id = one![1];
      if (!/^MP-\d{1,8}$/.test(id)) return fail(400, "invalid_identifier", "id must be MP-####");
      const p = PERSONNEL.find((x) => x.id === id);
      if (!p) return fail(404, "not_found", "No record with this id");
      const { fields: _f, matching: _m, ...meta } = personnelMeta;
      return send(200, { generatedAt: new Date().toISOString(), meta, data: shapePerson(p) });
    }
    if (path === "/health") {
      return send(200, {
        generatedAt: new Date().toISOString(),
        data: {
          status: "ok",
          client: client.id,
          scopes: client.scopes,
          capabilities: { permanentRecordIds: true, recordVersioning: "unsupported", cutover: "not-configured", categoryMapping: "not-approved" },
        },
      });
    }

    // Lists
    let rows: Record<string, unknown>[];
    let meta: Record<string, unknown>;
    const ci = (a: unknown, b: string | null) => b === null || String(a ?? "").toLowerCase() === b.toLowerCase();
    if (path === "/manhours/monthly") {
      if (!q.has("year")) return fail(400, "missing_parameter", "year is required");
      const year = Number(q.get("year"));
      if (!Number.isInteger(year) || year < 2000 || year > 2100) return fail(400, "invalid_parameter", "year is out of range");
      rows = monthlyCells(q);
      meta = {
        query: { year, month: q.has("month") ? Number(q.get("month")) : null, project: q.has("project") ? Number(q.get("project")) : null, category: q.get("category") ?? "all", verification: q.get("verification") ?? "all" },
        categorySystem: "project-hub",
        categoryMapping: "not-approved",
        cutover: { status: "not-configured" },
        unplacedRecords: [{ id: null, legacyId: "MHR-00099", reasons: ["END_INVALID"], period: { start: "2026-10-01", end: null }, hours: { lenog: 80, subcontractor: 0 }, verification: "Unverified", possibleMonths: [] }],
        timezone: "Asia/Kuching",
        statusLegend: { verified: "all contributing records verified, nothing unresolved", provisional: "includes unverified records, nothing unresolved", incomplete: "some hours could not be placed in a month (see unresolved)", "history-only": "a stored Hub monthly total exists but no reporting records", "no-data": "no reporting records and no stored total" },
      };
    } else if (path === "/manhours") {
      rows = MANHOURS.filter(
        (r) =>
          (!q.has("project") || r.project.id === Number(q.get("project"))) &&
          ci(r.project.code, q.get("reference")) &&
          (!q.has("verification") || r.verification.status === q.get("verification")) &&
          (!q.has("identifier") || r.identifierStatus === q.get("identifier")) &&
          (!q.has("review") || r.review.status === q.get("review")) &&
          (!q.has("from") || (r.period.end ?? "") >= q.get("from")!) &&
          (!q.has("to") || (r.period.end ?? "") <= q.get("to")!),
      );
      meta = { categorySystem: "project-hub", categoryMapping: "not-approved" };
    } else if (path === "/contracts") {
      rows = CONTRACTS.filter((c) => ci(c.reference, q.get("reference")) && (!q.has("status") || c.status === q.get("status")));
      meta = { fields: "allowlisted", crossSystemMapping: "not-approved" };
    } else {
      rows = PERSONNEL.filter(
        (p) =>
          (!q.has("availability") || p.availability.status === q.get("availability")) &&
          ci(p.position, q.get("position")) &&
          ci(p.location, q.get("location")) &&
          ci(p.classification.value, q.get("classification")) &&
          (!q.has("project") || p.availability.projects.some((x) => ci(x, q.get("project"))))
      ).map(shapePerson);
      meta = personnelMeta;
    }

    // Cursor: opaque, bound to the data version and to the query.
    let offset = 0;
    const filterKey = createHash("sha256").update(path + [...q].filter(([k]) => k !== "cursor").map(([k, v]) => `${k}=${v}`).join("&")).digest("hex").slice(0, 12);
    if (q.has("cursor")) {
      let c: { v: number; o: number; f: string };
      try {
        c = JSON.parse(Buffer.from(q.get("cursor")!, "base64url").toString("utf8"));
      } catch {
        return fail(400, "invalid_cursor", "Cursor is not valid");
      }
      if (typeof c?.o !== "number" || c.f !== filterKey) return fail(400, "invalid_cursor", "Cursor is not valid");
      if (c.v !== state.version) return fail(409, "cursor_stale", "The data changed since this cursor was issued; start again without a cursor");
      offset = c.o;
    }
    const pageRows = rows.slice(offset, offset + limit);
    const next = offset + limit < rows.length
      ? Buffer.from(JSON.stringify({ v: state.version, o: offset + limit, f: filterKey })).toString("base64url")
      : null;

    if (state.bumpVersionAfterPages !== null && --state.bumpVersionAfterPages <= 0) {
      state.version++;
      state.bumpVersionAfterPages = null;
    }

    return send(200, {
      generatedAt: new Date().toISOString(),
      page: { limit, returned: pageRows.length, total: rows.length, nextCursor: next },
      meta,
      data: pageRows,
    });
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}${PREFIX}`,
    state,
    clients,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}
