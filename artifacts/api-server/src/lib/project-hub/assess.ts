import {
  MONTHLY_STATUSES,
  PROJECT_HUB_CATEGORIES,
  type Contract,
  type MonthlyCell,
  type MonthlyMeta,
  type ProjectRef,
} from "./contract";

/* ── Reading Project Hub figures against HSE MS rules ─────────────────────
   Pure functions over what the client returns. Nothing here reads or writes
   the HSE MS database, and nothing produces a figure for the Monthly Grid on
   its own authority: each function says whether a Project Hub value WOULD be
   usable, and why not when it is not.

   Agreed rules applied (HSE MS integration planning):
   - Monthly figures come only from verified Project Hub records.
   - Cross-month records count only through actual daily allocations — Project
     Hub already enforces this and lists the rest under `unresolved` with full
     hours; HSE MS never prorates them.
   - Contract and workforce mappings are not approved, so the default maps are
     EMPTY and everything reads as unmapped. Nothing is matched by name.
   - No cutover exists in HSE MS; a Project Hub cutover block is a warning.
*/

/* ── Monthly cells ──────────────────────────────────────────────────────── */

export type MonthlyIssue =
  | "not_final"
  | "unverified_hours_present"
  | "unresolved_hours"
  | "missing_daily_allocation"
  | "history_only"
  | "no_data"
  | "consistency_differs"
  | "project_not_found"
  | "unrecognised_status";

export interface MonthlyAssessment {
  projectId: ProjectRef["id"];
  projectCode: string | null;
  month: string;
  status: string;
  /**
   * True only for a `verified`, `final` cell with nothing unresolved, from a
   * project Project Hub can still resolve. This is the only case in which a
   * figure would be offered to the grid — and still only after the contract
   * mapping and cutover are approved.
   */
  usable: boolean;
  /** Verified hours placed in this month (the only candidate figure). */
  verifiedTotal: number | null;
  /** Shown for information; never offered to the grid. */
  unverifiedTotal: number | null;
  /** Full hours of records that could not be placed — never split. */
  unresolvedHours: number;
  unresolvedRecords: { id: string | null; legacyId: string | null; reasons: string[]; possibleMonths: string[] }[];
  issues: MonthlyIssue[];
}

export function assessMonthlyCell(cell: MonthlyCell): MonthlyAssessment {
  const issues: MonthlyIssue[] = [];
  const known = (MONTHLY_STATUSES as readonly string[]).includes(cell.status);
  if (!known) issues.push("unrecognised_status");
  if (cell.final !== true) issues.push("not_final");
  if ((cell.unverified?.total ?? 0) > 0 || (cell.unverified?.records ?? 0) > 0) {
    issues.push("unverified_hours_present");
  }
  const unresolved = Array.isArray(cell.unresolved) ? cell.unresolved : [];
  if (unresolved.length > 0) issues.push("unresolved_hours");
  if (unresolved.some((u) => u.reasons?.includes("CROSS_MONTH_NO_DAILY"))) {
    issues.push("missing_daily_allocation");
  }
  if (cell.status === "history-only") issues.push("history_only");
  if (cell.status === "no-data") issues.push("no_data");
  if (cell.consistency?.differs === true) issues.push("consistency_differs");
  if (cell.project?.found === false) issues.push("project_not_found");

  const usable =
    known &&
    cell.status === "verified" &&
    cell.final === true &&
    unresolved.length === 0 &&
    cell.project?.found !== false;

  return {
    projectId: cell.project?.id ?? null,
    projectCode: cell.project?.code ?? null,
    month: cell.month,
    status: cell.status,
    usable,
    verifiedTotal: cell.verified ? cell.verified.total : null,
    unverifiedTotal: cell.unverified ? cell.unverified.total : null,
    unresolvedHours: unresolved.reduce(
      (sum, u) => sum + (u.hours?.lenog ?? 0) + (u.hours?.subcontractor ?? 0),
      0,
    ),
    unresolvedRecords: unresolved.map((u) => ({
      id: u.id ?? null,
      legacyId: u.legacyId ?? null,
      reasons: u.reasons ?? [],
      possibleMonths: u.possibleMonths ?? [],
    })),
    issues,
  };
}

export interface MonthlyMetaAssessment {
  /** HSE MS has no cutover; anything but "not-configured" is unexpected. */
  cutoverAsExpected: boolean;
  categoryMappingApproved: boolean;
  /** Records with no valid end date — in no month at all. */
  unplacedRecords: number;
  timezone: string | null;
}

export function assessMonthlyMeta(meta: MonthlyMeta | undefined): MonthlyMetaAssessment {
  return {
    cutoverAsExpected: meta?.cutover?.status === "not-configured",
    categoryMappingApproved: meta?.categoryMapping !== undefined && meta.categoryMapping !== "not-approved",
    unplacedRecords: Array.isArray(meta?.unplacedRecords) ? meta.unplacedRecords.length : 0,
    timezone: meta?.timezone ?? null,
  };
}

/* ── Workforce category mapping ─────────────────────────────────────────── */

/** HSE MS Monthly Grid workforce types (lib/db/src/schema/safeManhours.ts). */
export const HSE_WORKFORCE_TYPES = ["contract", "freelance", "full_time"] as const;
export type HseWorkforceType = (typeof HSE_WORKFORCE_TYPES)[number];

/**
 * An approved Project Hub category → HSE MS workforce type map. Empty until
 * the business approves one (Project Hub: categoryMapping "not-approved").
 */
export type CategoryMap = Partial<Record<string, HseWorkforceType>>;
export const APPROVED_CATEGORY_MAP: CategoryMap = Object.freeze({});

export type CategoryMapping =
  | { category: string; status: "mapped"; workforceType: HseWorkforceType }
  | { category: string; status: "unmapped" }
  /** Not a category Project Hub documents — a contract change or bad data. */
  | { category: string; status: "unknown_category" };

export function assessCategory(category: string, map: CategoryMap = APPROVED_CATEGORY_MAP): CategoryMapping {
  if (!(PROJECT_HUB_CATEGORIES as readonly string[]).includes(category)) {
    return { category, status: "unknown_category" };
  }
  const target = map[category];
  if (target && (HSE_WORKFORCE_TYPES as readonly string[]).includes(target)) {
    return { category, status: "mapped", workforceType: target };
  }
  return { category, status: "unmapped" };
}

/**
 * Every category key carried by an hours object, assessed. `total` is a sum,
 * not a category, and is skipped.
 */
export function assessHoursCategories(
  hours: Record<string, unknown> | null | undefined,
  map: CategoryMap = APPROVED_CATEGORY_MAP,
): CategoryMapping[] {
  return Object.keys(hours ?? {})
    .filter((k) => k !== "total" && k !== "records")
    .map((k) => assessCategory(k, map));
}

/**
 * Personnel classification (a free Project Hub value such as "Direct"). Same
 * rule: unmapped unless an approved map names it.
 */
export function assessClassification(
  value: string | null,
  map: Partial<Record<string, HseWorkforceType>> = Object.freeze({}),
): { value: string | null; status: "mapped" | "unmapped" | "missing"; workforceType?: HseWorkforceType } {
  if (value === null || value === "") return { value, status: "missing" };
  const target = map[value];
  return target ? { value, status: "mapped", workforceType: target } : { value, status: "unmapped" };
}

/* ── Contract reference mapping ─────────────────────────────────────────── */

/**
 * The HSE MS grid line a Project Hub project would feed: an ODOS contract
 * snapshot row (`contracts.id`) or an External Project Register entry
 * (`safe_manhours_projects.id`). Matches the grid's own two kinds of row.
 */
export type HseTarget = { kind: "contract"; contractId: number } | { kind: "project"; projectId: number };

/** Approved Project Hub project id → HSE MS target. Empty until approved. */
export type ContractMap = ReadonlyMap<string, HseTarget>;
export const APPROVED_CONTRACT_MAP: ContractMap = new Map();

export type ContractMapping =
  | { projectHubId: string; reference: string | null; status: "mapped"; target: HseTarget }
  | { projectHubId: string | null; reference: string | null; status: "unmapped" }
  /** The manhour record names a project Project Hub no longer has. */
  | { projectHubId: string | null; reference: string | null; status: "project_not_found" };

/**
 * Keyed by Project Hub's id only — never by name or by reference string, so a
 * coincidental CTR number cannot silently attach hours to the wrong contract.
 */
export function assessContractReference(
  ref: ProjectRef | Contract,
  map: ContractMap = APPROVED_CONTRACT_MAP,
): ContractMapping {
  const id = ref.id === null || ref.id === undefined ? null : String(ref.id);
  const reference = "code" in ref ? ref.code : ref.reference;
  if ("found" in ref && ref.found === false) {
    return { projectHubId: id, reference, status: "project_not_found" };
  }
  const target = id === null ? undefined : map.get(id);
  return target && id !== null
    ? { projectHubId: id, reference, status: "mapped", target }
    : { projectHubId: id, reference, status: "unmapped" };
}

/* ── Personnel availability ─────────────────────────────────────────────── */

/**
 * Project Hub's `available` means "no current or planned assignment recorded"
 * — explicitly NOT eligible or deployable (blacklist/eligibility is never
 * read by the API). This makes that impossible to forget at the call site.
 */
export function availabilityMeaning(status: string): {
  status: string;
  hasAssignment: boolean | null;
  eligibilityKnown: false;
} {
  switch (status) {
    case "available":
      return { status, hasAssignment: false, eligibilityKnown: false };
    case "on-project":
    case "named-in-readiness":
      return { status, hasAssignment: true, eligibilityKnown: false };
    default:
      return { status: "unknown", hasAssignment: null, eligibilityKnown: false };
  }
}
