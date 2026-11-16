import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { inspect } from "node:util";
import {
  ENDPOINT_PARAMS,
  ProjectHubClient,
  ProjectHubError,
  REQUIRED_PARAMS,
  assessCategory,
  assessClassification,
  assessContractReference,
  assessHoursCategories,
  assessMonthlyCell,
  assessMonthlyMeta,
  availabilityMeaning,
  isAcceptableBaseUrl,
  readProjectHubSettings,
  type ClientOptions,
  type HseTarget,
} from "./index";
import { startMockProjectHub, syntheticToken, type MockProjectHub } from "./project-hub.mock";

/* ── Stage 3B-2: Project Hub read-only client, against a synthetic server ──
   Nothing here touches a real Project Hub, a real token or the HSE MS
   database. Tokens are random per run; every record is synthetic.
*/

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "../../../../..");
const SPEC_PATH = join(REPO, "docs/openapi.json");
const SPEC = JSON.parse(readFileSync(SPEC_PATH, "utf8")) as Spec;

/* ── A minimal OpenAPI 3.0 schema checker (the subset the spec uses) ────── */

type Schema = Record<string, any>;
interface Spec {
  openapi: string;
  info: { version: string; title: string };
  servers: { url: string }[];
  paths: Record<string, Record<string, any>>;
  components: Record<string, Record<string, any>>;
}

function deref(s: Schema): Schema {
  let cur = s;
  while (cur && typeof cur.$ref === "string") {
    const parts = cur.$ref.replace(/^#\//, "").split("/");
    cur = parts.reduce((o: any, k: string) => o?.[k], SPEC);
    if (!cur) throw new Error(`unresolved $ref ${s.$ref}`);
  }
  return cur;
}

function validate(value: unknown, schema: Schema, at = "$"): string[] {
  const s = deref(schema);
  const errs: string[] = [];
  if (s.allOf) {
    for (const sub of s.allOf) errs.push(...validate(value, sub, at));
    return errs;
  }
  if (value === null) {
    if (s.nullable || (Array.isArray(s.enum) && s.enum.includes(null))) return errs;
    if (!s.type && !s.enum) return errs;
    return [`${at}: null not allowed`];
  }
  if (s.enum && !s.enum.includes(value)) errs.push(`${at}: ${JSON.stringify(value)} not in enum`);
  switch (s.type) {
    case "object": {
      if (typeof value !== "object" || Array.isArray(value)) return [`${at}: expected object`];
      const v = value as Record<string, unknown>;
      for (const r of s.required ?? []) if (!(r in v)) errs.push(`${at}: missing ${r}`);
      for (const [k, sub] of Object.entries(s.properties ?? {})) {
        if (k in v) errs.push(...validate(v[k], sub as Schema, `${at}.${k}`));
      }
      if (s.additionalProperties && typeof s.additionalProperties === "object") {
        for (const [k, x] of Object.entries(v)) {
          if (!(k in (s.properties ?? {}))) errs.push(...validate(x, s.additionalProperties, `${at}.${k}`));
        }
      }
      break;
    }
    case "array":
      if (!Array.isArray(value)) return [`${at}: expected array`];
      value.forEach((x, i) => errs.push(...validate(x, s.items ?? {}, `${at}[${i}]`)));
      break;
    case "string":
      if (typeof value !== "string") return [`${at}: expected string`];
      if (s.pattern && !new RegExp(s.pattern).test(value)) errs.push(`${at}: pattern`);
      if (s.format === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) errs.push(`${at}: date`);
      if (s.format === "date-time" && Number.isNaN(Date.parse(value))) errs.push(`${at}: date-time`);
      if (s.format === "uuid" && !/^[0-9a-f-]{36}$/i.test(value)) errs.push(`${at}: uuid`);
      break;
    case "integer":
      if (!Number.isInteger(value)) errs.push(`${at}: expected integer`);
      break;
    case "number":
      if (typeof value !== "number") errs.push(`${at}: expected number`);
      break;
    case "boolean":
      if (typeof value !== "boolean") errs.push(`${at}: expected boolean`);
      break;
  }
  return errs;
}

function responseSchema(path: string, status: string): Schema {
  const op = SPEC.paths[path].get;
  const r = deref(op.responses[status]);
  return r.content["application/json"].schema;
}

/** Wraps fetch so every 2xx/4xx JSON body is checked against the spec. */
function specCheckingFetch(seen: string[]): typeof fetch {
  return async (input, init) => {
    const res = await fetch(input, init);
    const url = new URL(String(input));
    const sub = url.pathname.replace(/^\/api\/integration\/v1/, "");
    const specPath =
      sub === "/manhours/monthly" ? sub
      : /^\/manhours\/[^/]+$/.test(sub) ? "/manhours/{id}"
      : /^\/personnel\/[^/]+$/.test(sub) ? "/personnel/{id}"
      : sub;
    if (
      (res.headers.get("content-type") ?? "").includes("json") &&
      SPEC.paths[specPath] &&
      !res.headers.has("x-mock-non-integration")
    ) {
      const body = (await res.clone().json()) as { requestId?: string };
      const status = String(res.status);
      const op = SPEC.paths[specPath].get;
      assert.ok(op.responses[status], `${specPath} ${status} is not documented`);
      const errs = validate(body, responseSchema(specPath, status));
      assert.deepEqual(errs, [], `${specPath} ${status} violates the spec`);
      assert.equal(res.headers.get("x-request-id"), body.requestId);
      assert.equal(res.headers.get("cache-control"), "no-store");
      seen.push(`${specPath} ${status}`);
    }
    return res;
  };
}

/* ── Fixtures ───────────────────────────────────────────────────────────── */

const FULL = syntheticToken();
const NO_PERSONNEL = syntheticToken();
const WITH_IDENTITY = syntheticToken();
const EXPIRED = syntheticToken();
const DISABLED = syntheticToken();

let hub: MockProjectHub;
const checked: string[] = [];

function client(token = FULL, opts: ClientOptions = {}) {
  return new ProjectHubClient(
    { baseUrl: hub.baseUrl, token },
    { fetch: specCheckingFetch(checked), sleep: async () => {}, timeoutMs: 2_000, ...opts },
  );
}

async function rejects(p: Promise<unknown>, code: string, status?: number) {
  await assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof ProjectHubError, `expected ProjectHubError, got ${String(e)}`);
    assert.equal(e.code, code);
    if (status !== undefined) assert.equal(e.status, status);
    for (const t of [FULL, NO_PERSONNEL, WITH_IDENTITY, EXPIRED, DISABLED]) {
      assert.ok(!e.message.includes(t), "token leaked into an error message");
    }
    return true;
  });
}

before(async () => {
  hub = await startMockProjectHub([
    { id: "hse-ms-test", token: FULL, scopes: ["manhours:read", "contracts:read", "personnel:read"] },
    { id: "hse-ms-manhours-only", token: NO_PERSONNEL, scopes: ["manhours:read"] },
    { id: "hse-ms-identity", token: WITH_IDENTITY, scopes: ["personnel:read", "personnel:identity"] },
    { id: "hse-ms-expired", token: EXPIRED, scopes: ["manhours:read"], expires: "2020-01-01T00:00:00Z" },
    { id: "hse-ms-disabled", token: DISABLED, scopes: ["manhours:read"], disabled: true },
  ]);
});
after(() => hub.close());

function reset() {
  Object.assign(hub.state, {
    enabled: true, disabledResponse: "redirect", authFailureShape: "envelope", delayMs: 0, failNext: 0, rateLimitNext: 0, retryAfterSec: 1,
    bumpVersionAfterPages: null, leakRestrictedFields: false, dropConnections: false,
  });
}

/* ── 0. The contract itself ─────────────────────────────────────────────── */

describe("contract verification (docs/openapi.json)", () => {
  test("is Project Hub's Stage 3B-1 read-only spec, OpenAPI 3.0.3, v1", () => {
    assert.equal(SPEC.openapi, "3.0.3");
    assert.equal(SPEC.info.version, "1");
    assert.match(SPEC.info.title, /Project Hub/);
    assert.match((SPEC.info as any).description, /Stage 3B-1/);
    assert.equal(SPEC.servers[0].url, "/api/integration/v1");
  });

  test("every $ref resolves", () => {
    const walk = (o: unknown): void => {
      if (Array.isArray(o)) return o.forEach(walk);
      if (o && typeof o === "object") {
        const r = (o as Schema).$ref;
        if (typeof r === "string") deref(o as Schema);
        Object.values(o).forEach(walk);
      }
    };
    walk(SPEC);
  });

  test("only GET operations exist — no write endpoints", () => {
    for (const [p, ops] of Object.entries(SPEC.paths)) {
      const methods = Object.keys(ops).filter((m) => m !== "parameters");
      assert.deepEqual(methods, ["get"], `${p} has ${methods}`);
    }
  });

  test("every documented example validates against its own schema", () => {
    for (const [p, ops] of Object.entries(SPEC.paths)) {
      const ok = ops.get.responses["200"].content["application/json"];
      assert.deepEqual(validate(ok.example, ok.schema), [], `${p} 200 example`);
    }
    for (const [name, r] of Object.entries(SPEC.components.responses)) {
      const c = (r as any).content["application/json"];
      assert.deepEqual(validate(c.example, c.schema), [], `${name} example`);
    }
  });

  test("the client's parameters are exactly the spec's — nothing invented, nothing missing", () => {
    const specPaths = Object.keys(SPEC.paths).sort();
    assert.deepEqual(Object.keys(ENDPOINT_PARAMS).sort(), specPaths);
    for (const p of specPaths) {
      const params = (SPEC.paths[p].get.parameters ?? []).map(deref).filter((x: Schema) => x.in === "query");
      assert.deepEqual(
        Object.keys(ENDPOINT_PARAMS[p as keyof typeof ENDPOINT_PARAMS]).sort(),
        params.map((x: Schema) => x.name).sort(),
        p,
      );
      const required = params.filter((x: Schema) => x.required).map((x: Schema) => x.name);
      assert.deepEqual([...(REQUIRED_PARAMS[p as keyof typeof REQUIRED_PARAMS] ?? [])], required, `${p} required`);
    }
  });

  test("bearer auth with the documented scopes", () => {
    const sec = SPEC.components.securitySchemes.serviceBearer;
    assert.equal(sec.type, "http");
    assert.equal(sec.scheme, "bearer");
    for (const s of ["manhours:read", "contracts:read", "personnel:read", "personnel:identity"]) {
      assert.ok(sec.description.includes(s));
    }
  });
});

/* ── 1–3. Authentication ────────────────────────────────────────────────── */

describe("authentication", () => {
  test("1. a valid synthetic token is accepted; /health reports the client and capabilities", async () => {
    reset();
    const h = await client().health();
    assert.equal(h.status, "ok");
    assert.equal(h.client, "hse-ms-test");
    assert.equal(h.capabilities.cutover, "not-configured");
    assert.equal(h.capabilities.categoryMapping, "not-approved");
  });

  test("2. unknown, expired and disabled tokens → invalid_credentials, not retried", async () => {
    reset();
    for (const t of [syntheticToken(), EXPIRED, DISABLED]) {
      const before = hub.state.requests.length;
      await rejects(client(t).health(), "invalid_credentials", 401);
      assert.equal(hub.state.requests.length - before, 1, "an auth failure must not be retried");
    }
  });

  test("3. missing token → auth_required", async () => {
    reset();
    await rejects(client("").health(), "auth_required", 401);
  });

  test("missing scope → insufficient_scope (403)", async () => {
    reset();
    await rejects(client(NO_PERSONNEL).listPersonnel(), "insufficient_scope", 403);
    await rejects(client(NO_PERSONNEL).listContracts(), "insufficient_scope", 403);
  });

  test("settings: off by default, separate from SSO secrets, https only (loopback excepted)", () => {
    assert.deepEqual(readProjectHubSettings({}), { ok: false, reason: "disabled" });
    assert.deepEqual(
      readProjectHubSettings({ PROJECT_HUB_INTEGRATION_ENABLED: "true", SSO_CLIENT_SECRET: "x".repeat(40) }),
      { ok: false, reason: "not_configured" },
    );
    const good = { PROJECT_HUB_INTEGRATION_ENABLED: "true", PROJECT_HUB_BASE_URL: "https://hub.example/api/integration/v1/", PROJECT_HUB_SERVICE_TOKEN: FULL };
    const r = readProjectHubSettings(good);
    assert.ok(r.ok && r.settings.baseUrl === "https://hub.example/api/integration/v1");
    assert.equal(readProjectHubSettings({ ...good, PROJECT_HUB_SERVICE_TOKEN: "short" }).ok, false);
    assert.equal(readProjectHubSettings({ ...good, PROJECT_HUB_BASE_URL: "http://hub.example/api" }).ok, false);
    assert.equal(isAcceptableBaseUrl("http://127.0.0.1:9/api"), true);
    assert.equal(isAcceptableBaseUrl("https://user:pw@hub.example/api"), false);
  });

  test("the token never appears when the client is logged or serialised", () => {
    const c = client();
    assert.ok(!JSON.stringify(c).includes(FULL));
    assert.ok(!inspect(c, { showHidden: true }).includes(FULL));
  });
});

/* ── 4–5. Availability, timeouts, retries ───────────────────────────────── */

describe("failures, timeouts and safe retry", () => {
  test("4. API unavailable (connection dropped) → unreachable after bounded retries", async () => {
    reset();
    hub.state.dropConnections = true;
    await rejects(client(FULL, { maxAttempts: 3 }).health(), "unreachable");
    reset();
  });

  test("4b. integration disabled on Project Hub (sign-in fall-through) → integration_unavailable; token not sent on", async () => {
    reset();
    hub.state.enabled = false;
    await rejects(client().health(), "integration_unavailable", 302);
    reset();
  });

  test("5. request timeout → timeout", async () => {
    reset();
    hub.state.delayMs = 300;
    await rejects(client(FULL, { timeoutMs: 50, maxAttempts: 2 }).health(), "timeout");
    reset();
  });

  test("transient 500 is retried and then succeeds", async () => {
    reset();
    hub.state.failNext = 2;
    const h = await client(FULL, { maxAttempts: 3 }).health();
    assert.equal(h.status, "ok");
  });

  test("persistent 500 → internal_error once attempts run out", async () => {
    reset();
    hub.state.failNext = 5;
    await rejects(client(FULL, { maxAttempts: 2 }).health(), "internal_error", 500);
    reset();
  });

  test("429 honours a short Retry-After, gives up on a long one", async () => {
    reset();
    const waits: number[] = [];
    hub.state.rateLimitNext = 1;
    hub.state.retryAfterSec = 1;
    await client(FULL, { sleep: async (ms) => void waits.push(ms) }).health();
    assert.deepEqual(waits, [1000]);
    hub.state.rateLimitNext = 1;
    hub.state.retryAfterSec = 60;
    await rejects(client().health(), "rate_limited", 429);
    reset();
  });

  test("invalid parameters are refused before any request is sent", async () => {
    reset();
    const before = hub.state.requests.length;
    await rejects(client().listManhours({ po: "X" }), "invalid_request");
    await rejects(client().listManhours({ month: "2026-13" }), "invalid_request");
    await rejects(client().listManhours({ from: "2026-10-10", to: "2026-10-01" }), "invalid_request");
    await rejects(client().monthly({}), "invalid_request");
    await rejects(client().monthly({ year: 2026, category: "freelance" }), "invalid_request");
    await rejects(client().listPersonnel({ location: "x".repeat(61) }), "invalid_request");
    await rejects(client().getManhour("MHR-00001"), "invalid_request");
    await rejects(client().getPerson("12345"), "invalid_request");
    assert.equal(hub.state.requests.length, before);
  });

  test("not found → not_found", async () => {
    reset();
    await rejects(client().getManhour("00000000-0000-4000-8000-0000000000ff"), "not_found", 404);
    await rejects(client().getPerson("MP-9999"), "not_found", 404);
  });
});

/* ── 6. Pagination ──────────────────────────────────────────────────────── */

describe("pagination", () => {
  test("6. follows nextCursor until null and returns every record once", async () => {
    reset();
    const r = await client().listManhours({ limit: 2 });
    assert.equal(r.pages, 4);
    assert.equal(r.total, 7);
    assert.equal(r.items.length, 7);
    assert.equal(new Set(r.items.map((x) => x.legacyId)).size, 7);
  });

  test("409 cursor_stale restarts from the beginning, never mixing versions", async () => {
    reset();
    hub.state.bumpVersionAfterPages = 1; // data changes after the very first page
    const r = await client().listManhours({ limit: 3 });
    assert.equal(r.staleRestarts, 1);
    assert.equal(r.items.length, 7);
    assert.equal(new Set(r.items.map((x) => x.legacyId)).size, 7);
    reset();
  });

  test("filters reach Project Hub and narrow the result", async () => {
    reset();
    const v = await client().listManhours({ verification: "Verified" });
    assert.ok(v.items.length > 0 && v.items.every((x) => x.verification.status === "Verified"));
    const c = await client().listContracts({ reference: "c99-902" });
    assert.deepEqual(c.items.map((x) => x.id), [902]);
  });
});

/* ── 7–8. Monthly figures ───────────────────────────────────────────────── */

describe("monthly aggregation", () => {
  test("7. monthly cells: one per project × month, meta confirms no cutover and no mapping", async () => {
    reset();
    const r = await client().monthly({ year: 2026, limit: 10 });
    assert.equal(r.items.length, 3 * 12); // every month explicit, 'no data' included
    assert.ok(r.pages > 1);
    const meta = assessMonthlyMeta(r.meta);
    assert.equal(meta.cutoverAsExpected, true);
    assert.equal(meta.categoryMappingApproved, false);
    assert.equal(meta.unplacedRecords, 1);
    assert.equal(meta.timezone, "Asia/Kuching");
  });

  test("7b. only a verified, final, fully placed cell is usable — reportedZero is a real zero", async () => {
    reset();
    const r = await client().monthly({ year: 2026 });
    const get = (p: number, m: string) => assessMonthlyCell(r.items.find((c) => c.project.id === p && c.month === m)!);

    const ok = get(902, "2026-10");
    assert.equal(ok.usable, true);
    assert.equal(ok.verifiedTotal, 285);
    assert.ok(ok.issues.includes("consistency_differs")); // hub stored 480 vs records 500 — reported, not hidden

    const zero = get(902, "2026-06");
    assert.equal(zero.usable, true);
    assert.equal(zero.verifiedTotal, 0);

    const prov = get(902, "2026-09");
    assert.equal(prov.usable, false);
    assert.ok(prov.issues.includes("not_final") && prov.issues.includes("unverified_hours_present"));

    const hist = get(902, "2026-07");
    assert.equal(hist.usable, false);
    assert.ok(hist.issues.includes("history_only"));

    const none = get(901, "2026-01");
    assert.equal(none.usable, false);
    assert.ok(none.issues.includes("no_data"));

    const orphan = get(903, "2026-08");
    assert.equal(orphan.usable, false, "a verified cell for a project Project Hub cannot resolve is not usable");
    assert.ok(orphan.issues.includes("project_not_found"));
  });

  test("8. cross-month record without daily allocation → incomplete in both months, full hours, never prorated", async () => {
    reset();
    const r = await client().monthly({ year: 2026, project: 901 });
    for (const m of ["2026-09", "2026-10"]) {
      const a = assessMonthlyCell(r.items.find((c) => c.month === m)!);
      assert.equal(a.status, "incomplete");
      assert.equal(a.usable, false);
      assert.ok(a.issues.includes("missing_daily_allocation"));
      assert.equal(a.unresolvedHours, 350, "full hours in each possible month, not 350 split");
      assert.deepEqual(a.unresolvedRecords[0].possibleMonths, ["2026-09", "2026-10"]);
    }
    const startMissing = assessMonthlyCell(r.items.find((c) => c.month === "2026-08")!);
    assert.equal(startMissing.usable, false);
    assert.deepEqual(startMissing.unresolvedRecords[0].reasons, ["START_MISSING"]);
  });

  test("8b. a cross-month record WITH daily allocation is placed by its allocated days", async () => {
    reset();
    const rec = (await client().listManhours({ project: 902 })).items.find((x) => x.legacyId === "MHR-00004")!;
    assert.equal(rec.daily.present, true);
    assert.equal(rec.daily.months!["2026-09"].total! + rec.daily.months!["2026-10"].total!, rec.hours.total);
    const r = await client().monthly({ year: 2026, month: 10, project: 902, verification: "verified" });
    assert.equal(r.items[0].verified!.total, rec.daily.months!["2026-10"].total);
    assert.equal(r.items[0].unverified, null);
  });

  test("an unrecognised monthly status is never usable", () => {
    const a = assessMonthlyCell({
      project: { id: 1, code: "X", kind: "Project", found: true }, month: "2026-01", status: "final-ish" as any, final: true,
      categorySystem: "project-hub", verified: { lenog: 1, subcontractor: 0, total: 1, records: 1 }, unverified: null,
      reportedZero: false, unresolved: [], hubStoredMonthlyTotal: 1, consistency: { recordsEndDateTotal: 1, hubStoredMonthlyTotal: 1, differs: false },
    });
    assert.equal(a.usable, false);
    assert.ok(a.issues.includes("unrecognised_status"));
  });
});

/* ── 9–10. Mapping ──────────────────────────────────────────────────────── */

describe("contract and workforce mapping (none approved)", () => {
  test("9. every Project Hub contract is unmapped by default; nothing matches by reference or name", async () => {
    reset();
    const { items } = await client().listContracts();
    for (const c of items) assert.equal(assessContractReference(c).status, "unmapped");
    assert.equal(items.find((c) => c.id === 904)!.reference, null);
  });

  test("9b. an approved map is keyed by Project Hub id only; a missing project is flagged", async () => {
    reset();
    const map = new Map<string, HseTarget>([["902", { kind: "contract", contractId: 12 }]]);
    const { items } = await client().listManhours();
    const by = (n: string) => items.find((x) => x.legacyId === n)!;
    assert.deepEqual(assessContractReference(by("MHR-00004").project, map), {
      projectHubId: "902", reference: "C99-902", status: "mapped", target: { kind: "contract", contractId: 12 },
    });
    assert.equal(assessContractReference(by("MHR-00001").project, map).status, "unmapped");
    assert.equal(assessContractReference(by("MHR-00006").project, map).status, "project_not_found");
  });

  test("10. Project Hub categories are unmapped; an undocumented category is flagged unknown", () => {
    assert.deepEqual(assessHoursCategories({ lenog: 1, subcontractor: 2, total: 3 }).map((x) => x.status), ["unmapped", "unmapped"]);
    assert.deepEqual(assessCategory("agency"), { category: "agency", status: "unknown_category" });
    assert.deepEqual(assessCategory("lenog", { lenog: "full_time" }), { category: "lenog", status: "mapped", workforceType: "full_time" });
    assert.equal(assessCategory("lenog", { lenog: "permanent" as any }).status, "unmapped");
  });

  test("10b. personnel classifications are unmapped or missing, never guessed", async () => {
    reset();
    const { items } = await client().listPersonnel();
    const statuses = items.map((p) => assessClassification(p.classification.value).status);
    assert.deepEqual(statuses, ["unmapped", "unmapped", "unmapped", "unmapped", "missing"]);
  });
});

/* ── 11. Personnel restrictions ─────────────────────────────────────────── */

describe("personnel identity and availability", () => {
  test("11. without personnel:identity: no name; only allowlisted fields", async () => {
    reset();
    const r = await client().listPersonnel();
    assert.equal(r.items.length, 5);
    assert.equal(r.meta?.identityIncluded, false);
    assert.equal(r.meta?.eligibilityIncluded, false);
    for (const p of r.items) {
      assert.equal("name" in p, false);
      assert.deepEqual(Object.keys(p).sort(), ["availability", "classification", "id", "idStability", "location", "personnelStatus", "position", "source"]);
    }
    assert.deepEqual(r.droppedFields, []);
  });

  test("11b. with personnel:identity granted, HSE MS still withholds the name unless it opts in", async () => {
    reset();
    const off = await client(WITH_IDENTITY).getPerson("MP-0001");
    assert.equal(off.items[0].name, undefined);
    assert.equal(off.identityWithheld, true);
    const on = await client(WITH_IDENTITY, { allowPersonIdentity: true }).getPerson("MP-0001");
    assert.equal(on.items[0].name, "SYNTHETIC PERSON 1");
  });

  test("11c. if Project Hub ever leaked restricted fields, they are dropped and named (not their values)", async () => {
    reset();
    hub.state.leakRestrictedFields = true;
    const r = await client().listPersonnel();
    reset();
    for (const p of r.items) {
      const flat = JSON.stringify(p);
      assert.ok(!flat.includes("nric") && !flat.includes("000000-00-0000") && !flat.includes("blacklist") && !flat.includes("eligibility"));
    }
    assert.deepEqual(r.droppedFields, ["availability.eligibility", "blacklisted", "nric"]);
  });

  test("11d. 'available' never means eligible; filters by availability work", async () => {
    reset();
    const r = await client().listPersonnel({ availability: "available" });
    assert.deepEqual(r.items.map((p) => p.id), ["MP-0002", "MP-0005"]);
    for (const p of r.items) {
      assert.deepEqual(availabilityMeaning(p.availability.status), { status: "available", hasAssignment: false, eligibilityKnown: false });
    }
    assert.equal(availabilityMeaning("something-new").status, "unknown");
  });
});

/* ── Stage 3B-3B: HTTP 401 classification ─────────────────────────────────
   Found in the first isolated end-to-end run: Project Hub (or a layer in
   front of it) can answer 401 without the integration error envelope. An
   auth code is now trusted only from the documented envelope — or, for
   missing vs invalid, from the documented WWW-Authenticate realm — and any
   other 401 is a defined integration_unavailable state that makes no claim
   about the token. */

describe("401 handling (Stage 3B-3B regression)", () => {
  /** Counts attempts so "not retried" can be asserted for every case. */
  function counted(token: string, opts: ClientOptions = {}) {
    const calls = { n: 0 };
    const inner = specCheckingFetch(checked);
    const c = client(token, {
      maxAttempts: 3,
      ...opts,
      fetch: (async (i: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        calls.n++;
        return inner(i, init);
      }) as typeof fetch,
    });
    return { c, calls };
  }

  /** A client whose only "server" is the given canned response. */
  function stubbed(token: string, status: number, body: string | null, headers: Record<string, string> = {}) {
    return new ProjectHubClient(
      { baseUrl: "http://127.0.0.1:9/api/integration/v1", token },
      { fetch: (async () => new Response(body, { status, headers })) as typeof fetch, sleep: async () => {}, maxAttempts: 3 },
    );
  }
  const JSON_CT = { "content-type": "application/json" };
  const REALM = { "www-authenticate": 'Bearer realm="project-hub-integration"' };

  async function expectError(p: Promise<unknown>, code: string, status: number | undefined, reason?: string) {
    await rejects(p, code, status);
    try { await p; } catch (e) { assert.equal((e as ProjectHubError).reason, reason); }
  }

  test("1. valid credentials → success, and successful responses are unchanged", async () => {
    reset();
    const { c, calls } = counted(FULL);
    assert.equal((await c.health()).status, "ok");
    assert.equal(calls.n, 1);
    assert.equal((await c.listContracts()).items.length, 4);
  });

  test("2. missing credentials (documented envelope) → auth_required, not retried", async () => {
    reset();
    const { c, calls } = counted("");
    await expectError(c.health(), "auth_required", 401, undefined);
    assert.equal(calls.n, 1);
  });

  test("3. invalid credentials (documented envelope) → invalid_credentials, not retried", async () => {
    reset();
    const { c, calls } = counted(syntheticToken());
    await expectError(c.health(), "invalid_credentials", 401, undefined);
    assert.equal(calls.n, 1);
  });

  test("4. expired credentials → invalid_credentials (Project Hub gives no detail which), not retried", async () => {
    reset();
    const { c, calls } = counted(EXPIRED);
    await expectError(c.health(), "invalid_credentials", 401, undefined);
    assert.equal(calls.n, 1);
  });

  test("5. integration disabled — every simulated fall-through shape → integration_unavailable, not retried", async () => {
    const cases = [
      ["redirect", 302, "redirected"],
      ["signin-401-json", 401, "unauthorized_without_integration_envelope"],
      ["signin-401-html", 401, "unauthorized_without_integration_envelope"],
      ["signin-401-empty", 401, "unauthorized_without_integration_envelope"],
    ] as const;
    for (const [shape, status, reason] of cases) {
      reset();
      hub.state.enabled = false;
      hub.state.disabledResponse = shape;
      const { c, calls } = counted(FULL);
      await expectError(c.health(), "integration_unavailable", status, reason);
      assert.equal(calls.n, 1, shape);
    }
    reset();
  });

  test("6. HTTP 401 without the standard envelope is never read as a verdict on the token", async () => {
    // A JSON body that merely looks like an error code, without apiVersion: not trusted.
    reset();
    hub.state.authFailureShape = "spoofed-code";
    await expectError(counted(syntheticToken()).c.health(), "integration_unavailable", 401, "unauthorized_without_integration_envelope");

    // Plain text / HTML / empty / other JSON, no realm header.
    for (const [body, headers] of [
      ["Unauthorized", { "content-type": "text/plain" }],
      ["<html>Sign in</html>", { "content-type": "text/html" }],
      [null, {}],
      [JSON.stringify({ message: "Unauthorized" }), JSON_CT],
      [JSON.stringify({ apiVersion: "1", error: { code: "invalid_credentials" } }), JSON_CT], // no message: not the documented shape
      [JSON.stringify({ apiVersion: "1", source: { system: "other" }, error: { code: "invalid_credentials", message: "x" } }), JSON_CT],
    ] as const) {
      await expectError(stubbed(FULL, 401, body, headers).health(), "integration_unavailable", 401, "unauthorized_without_integration_envelope");
    }

    // But the documented WWW-Authenticate realm IS evidence the integration's
    // own auth layer refused — so it is not reported as "disabled".
    reset();
    hub.state.authFailureShape = "realm-header-only";
    await expectError(counted(syntheticToken()).c.health(), "invalid_credentials", 401, "integration_realm_header_only");
    await expectError(counted("").c.health(), "auth_required", 401, "integration_realm_header_only");
    reset();
  });

  test("7. HTTP 401 with a valid integration error envelope → its documented code", async () => {
    const env = (code: string, extra: Record<string, unknown> = {}) =>
      JSON.stringify({ apiVersion: "1", requestId: "3f9a1c2e7b4d5a67", error: { code, message: "synthetic" }, ...extra });
    // source is optional in components.schemas.Error — still trusted without it.
    const a = stubbed(FULL, 401, env("invalid_credentials"), { ...JSON_CT, ...REALM }).health();
    await expectError(a, "invalid_credentials", 401, undefined);
    await a.catch((e: ProjectHubError) => assert.equal(e.requestId, "3f9a1c2e7b4d5a67"));
    await expectError(
      stubbed(FULL, 401, env("auth_required", { source: { system: "lenog-project-hub" } }), JSON_CT).health(),
      "auth_required", 401, undefined,
    );
    // A documented code that cannot be a 401 is not trusted as one.
    await expectError(stubbed(FULL, 401, env("not_found"), JSON_CT).health(), "unexpected_response", 401, undefined);
  });

  test("8. API unavailable (connection dropped / refused) → unreachable, retried a bounded number of times", async () => {
    reset();
    hub.state.dropConnections = true;
    const { c, calls } = counted(FULL, { maxAttempts: 3 });
    await expectError(c.health(), "unreachable", undefined, undefined);
    assert.equal(calls.n, 3);
    reset();

    const { createServer } = await import("node:net");
    const srv = createServer();
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as { port: number }).port;
    await new Promise((r) => srv.close(r));
    const refused = new ProjectHubClient({ baseUrl: `http://127.0.0.1:${port}/api/integration/v1`, token: FULL }, { sleep: async () => {}, maxAttempts: 2 });
    await expectError(refused.health(), "unreachable", undefined, undefined);
  });

  test("9. API timeout → timeout, retried a bounded number of times", async () => {
    reset();
    hub.state.delayMs = 300;
    const { c, calls } = counted(FULL, { timeoutMs: 50, maxAttempts: 2 });
    await expectError(c.health(), "timeout", undefined, undefined);
    assert.equal(calls.n, 2);
    reset();
  });

  test("5xx without an envelope stays http_error (not integration_unavailable)", async () => {
    await expectError(stubbed(FULL, 502, "Bad gateway", { "content-type": "text/plain" }).health(), "http_error", 502, undefined);
  });
});

/* ── 12. No effect on HSE MS ────────────────────────────────────────────── */

describe("12. read-only and isolated from HSE MS data", () => {
  test("every request the client made was a GET", () => {
    const methods = new Set(hub.state.requests.map((r) => r.method));
    assert.deepEqual([...methods], ["GET"]);
  });

  test("no module file reaches the database, the filesystem for writing, or a route", () => {
    const files = readdirSync(HERE).filter((f) => f.endsWith(".ts") && !f.includes(".test.") && !f.includes(".mock."));
    for (const f of files) {
      const src = readFileSync(join(HERE, f), "utf8");
      assert.doesNotMatch(src, /@workspace\/db|drizzle-orm|from "pg"|node:fs|express/, f);
      assert.doesNotMatch(src, /method:\s*"(POST|PUT|PATCH|DELETE)"/i, f);
    }
  });

  test("nothing outside this folder imports the module (no route, page or job uses it yet)", () => {
    const srcRoot = join(HERE, "../..");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { if (p !== HERE) walk(p); continue; }
        if (/\.(ts|tsx)$/.test(e.name) && /project-hub/.test(readFileSync(p, "utf8"))) hits.push(p);
      }
    };
    walk(srcRoot);
    assert.deepEqual(hits, []);
  });

  test("every mock response the client received was validated against docs/openapi.json", () => {
    const kinds = new Set(checked);
    for (const k of [
      "/health 200", "/health 401", "/manhours 200", "/manhours/monthly 200", "/manhours/{id} 404",
      "/contracts 200", "/personnel 200", "/personnel/{id} 200", "/personnel 403", "/manhours 409",
    ]) assert.ok(kinds.has(k), `not exercised: ${k}`);
  });
});
