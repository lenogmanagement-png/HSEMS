/* ── Project Hub integration API — the contract HSE MS consumes ───────────
   Mirrors Project Hub Stage 3B-1 (`docs/openapi.json`, OpenAPI 3.0.3,
   info.version "1", servers[0].url "/api/integration/v1"), and nothing more.
   Every path, parameter, enum and field below is taken from that file; the
   tests in `project-hub.test.ts` check this module against it, so a
   parameter that is not in the spec cannot be sent.

   READ-ONLY. Project Hub exposes GET (and HEAD) only; this module has no
   notion of any other method.
*/

export const API_VERSION = "1";
export const SOURCE_SYSTEM = "lenog-project-hub";

/* ── Enums (verbatim from components.schemas) ─────────────────────────── */

export const VERIFICATION_STATUSES = [
  "Unverified",
  "Pending Verification",
  "Verified",
  "Requires Review",
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const AVAILABILITY_STATUSES = [
  "available",
  "on-project",
  "named-in-readiness",
  "unknown",
] as const;
export type AvailabilityStatus = (typeof AVAILABILITY_STATUSES)[number];

export const MONTHLY_STATUSES = [
  "verified",
  "provisional",
  "incomplete",
  "history-only",
  "no-data",
] as const;
export type MonthlyStatus = (typeof MONTHLY_STATUSES)[number];

/** Project Hub's own categories. Not HSE MS workforce types — see mapping.ts. */
export const PROJECT_HUB_CATEGORIES = ["lenog", "subcontractor"] as const;
export type ProjectHubCategory = (typeof PROJECT_HUB_CATEGORIES)[number];

export const ERROR_CODES = [
  "auth_required",
  "invalid_credentials",
  "insufficient_scope",
  "rate_limited",
  "method_not_allowed",
  "unknown_parameter",
  "invalid_parameter",
  "missing_parameter",
  "invalid_cursor",
  "cursor_stale",
  "invalid_identifier",
  "not_found",
  "internal_error",
] as const;
export type ApiErrorCode = (typeof ERROR_CODES)[number];

export const SCOPES = [
  "manhours:read",
  "contracts:read",
  "personnel:read",
  "personnel:identity",
] as const;

/* ── Query parameters per endpoint ─────────────────────────────────────
   One validator per spec parameter. A validator returns the string to put
   on the wire, or throws with a message naming only the parameter (never
   its value — values can be personal, e.g. a location or a project code).
*/

type ParamCheck = (value: unknown) => string;

const MAX_LEN = 60; // every free-text parameter in the spec is maxLength 60

function str(maxLength = MAX_LEN): ParamCheck {
  return (v) => {
    if (typeof v !== "string" || v.length === 0 || v.length > maxLength) {
      throw new Error(`must be a non-empty string of at most ${maxLength} characters`);
    }
    return v;
  };
}

function int(min: number, max: number): ParamCheck {
  return (v) => {
    if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
      throw new Error(`must be an integer from ${min} to ${max}`);
    }
    return String(v);
  };
}

function oneOf(values: readonly string[]): ParamCheck {
  return (v) => {
    if (typeof v !== "string" || !values.includes(v)) {
      throw new Error(`must be one of: ${values.join(", ")}`);
    }
    return v;
  };
}

function pattern(re: RegExp, label: string): ParamCheck {
  return (v) => {
    if (typeof v !== "string" || !re.test(v)) throw new Error(`must be ${label}`);
    return v;
  };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const date: ParamCheck = (v) => {
  if (typeof v !== "string" || !ISO_DATE.test(v) || Number.isNaN(Date.parse(v))) {
    throw new Error("must be a date (YYYY-MM-DD)");
  }
  return v;
};

const project = int(0, 999999);
const limit = int(1, 200);
const cursor = str(100); // opaque; README: values over 100 characters → 400

export const ENDPOINT_PARAMS = {
  "/manhours": {
    project,
    reference: str(),
    from: date,
    to: date,
    month: pattern(/^\d{4}-(0[1-9]|1[0-2])$/, "YYYY-MM"),
    verification: oneOf(VERIFICATION_STATUSES),
    review: oneOf(["ok", "needs-review"]),
    identifier: oneOf(["permanent", "legacy-only", "none"]),
    limit,
    cursor,
  },
  "/manhours/monthly": {
    year: int(2000, 2100),
    month: int(1, 12),
    project,
    category: oneOf(["all", "lenog", "subcontractor"]),
    verification: oneOf(["all", "verified", "unverified"]),
    limit,
    cursor,
  },
  "/contracts": {
    reference: str(),
    status: str(),
    limit,
    cursor,
  },
  "/personnel": {
    availability: oneOf(AVAILABILITY_STATUSES),
    position: str(),
    location: str(),
    classification: str(),
    project: str(),
    limit,
    cursor,
  },
  "/health": {},
  "/manhours/{id}": {},
  "/personnel/{id}": {},
} as const satisfies Record<string, Record<string, ParamCheck>>;

export type EndpointPath = keyof typeof ENDPOINT_PARAMS;

/** Spec `required: true` query parameters. */
export const REQUIRED_PARAMS: Partial<Record<EndpointPath, readonly string[]>> = {
  "/manhours/monthly": ["year"],
};

export const MANHOUR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PERSON_ID = /^MP-\d{1,8}$/;

/* ── Response shapes (components.schemas) ──────────────────────────────── */

export interface Page {
  limit: number;
  returned: number;
  total: number;
  nextCursor: string | null;
}

export interface Envelope<T, M = Record<string, unknown>> {
  apiVersion: string;
  source: { system: string };
  requestId: string;
  generatedAt: string;
  data: T;
  page?: Page;
  meta?: M;
}

export interface ProjectRef {
  id: number | string | null;
  code: string | null;
  kind: "Project" | "Contract" | null;
  found: boolean;
}

export interface Hours {
  lenog: number | null;
  subcontractor: number | null;
  total?: number | null;
}

export interface ManhourRecord {
  id: string | null;
  legacyId: string | null;
  identifierStatus: "permanent" | "legacy-only" | "none";
  project: ProjectRef;
  period: { start: string | null; end: string | null };
  categorySystem: "project-hub";
  hours: Hours;
  headcount: number | null;
  daily: {
    present: boolean;
    days?: number;
    valid?: boolean;
    months?: Record<string, Hours> | null;
  };
  verification: { status: VerificationStatus; on: string | null };
  review: { status: "ok" | "needs-review"; codes: string[] };
  pendingDeletion: boolean;
  reportedOn: string | null;
  version: { register: number | null; record: null; recordVersioning: "unsupported" };
  lastModified: { register: string | null; record: null };
  source: string;
}

export interface MonthBlock {
  lenog: number | null;
  subcontractor: number | null;
  total: number;
  records: number;
}

export interface UnresolvedContribution {
  id: string | null;
  legacyId: string | null;
  reasons: string[];
  period: { start: string | null; end: string | null };
  hours: { lenog: number | null; subcontractor: number | null };
  verification: VerificationStatus;
  possibleMonths: string[];
}

export interface MonthlyCell {
  project: ProjectRef;
  month: string;
  status: MonthlyStatus;
  final: boolean;
  categorySystem: "project-hub";
  verified: MonthBlock | null;
  unverified: MonthBlock | null;
  reportedZero: boolean;
  unresolved: UnresolvedContribution[];
  hubStoredMonthlyTotal: number | null;
  consistency: {
    recordsEndDateTotal: number;
    hubStoredMonthlyTotal: number | null;
    differs: boolean;
  };
}

export interface MonthlyMeta {
  query?: Record<string, unknown>;
  categorySystem?: string;
  categoryMapping?: string;
  cutover?: { status: string };
  unplacedRecords?: UnresolvedContribution[];
  timezone?: string;
  statusLegend?: Record<string, string>;
}

export interface Contract {
  id: number | string;
  reference: string | null;
  name: string | null;
  site: string | null;
  status: string | null;
  source: string;
}

export interface Person {
  id: string;
  idStability: "pool-id";
  /** Present only when Project Hub granted personnel:identity AND HSE MS opted in. */
  name?: string;
  position: string | null;
  classification: { value: string | null; system: "project-hub" };
  location: string | null;
  availability: {
    status: AvailabilityStatus;
    projects: string[];
    asOf: string;
    basis: "project-hub-assignments";
  };
  personnelStatus: { value: null; supported: false };
  source: string;
}

export interface PersonnelMeta {
  fields?: string;
  identityIncluded?: boolean;
  matching?: string;
  availabilityBasis?: string;
  eligibilityIncluded?: boolean;
}

export interface Health {
  status: "ok";
  client: string;
  scopes: string[];
  capabilities: {
    permanentRecordIds: boolean;
    recordVersioning: string;
    cutover: string;
    categoryMapping: string;
  };
}
