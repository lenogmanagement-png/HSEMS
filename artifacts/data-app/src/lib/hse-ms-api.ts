/**
 * Fetch client for the HSE MS additions — locations, risk register, PPE,
 * competency matrix and the dashboard.
 *
 * Separate from `hse-api.ts`, which is the existing per-record HSE client, so
 * neither file becomes the place everything lands. Same shape as the other
 * hand-written clients in this directory: a local `request` helper,
 * `credentials: "include"`, and interfaces mirroring the server.
 */

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw Object.assign(new Error(body.error ?? `Request failed (${res.status})`), { status: res.status, current: body.current });
  }
  return res.json() as Promise<T>;
}

/* ── Reference ─────────────────────────────────────────────────────────── */

export interface HseLocation {
  id: number;
  name: string;
  code: string | null;
  sortOrder: number;
  active: number;
}

export interface HseProject {
  id: number;
  locationId: number;
  name: string;
  active: number;
}

export const listHseLocations = () =>
  request<HseLocation[]>("/api/hse/locations");

export const createHseLocation = (input: {
  name: string;
  code?: string | null;
  sortOrder?: number;
  active?: number;
}) =>
  request<HseLocation>("/api/hse/locations", {
    method: "POST",
    body: JSON.stringify(input),
  });

export const updateHseLocation = (
  id: number,
  input: Partial<{ name: string; code: string | null; sortOrder: number; active: number }>,
) =>
  request<HseLocation>(`/api/hse/locations/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });

/** Refused by the server while anything is still attached to the site. */
export const deleteHseLocation = (id: number) =>
  request<{ ok: true }>(`/api/hse/locations/${id}`, { method: "DELETE" });

export const listHseProjects = (locationId?: number) =>
  request<HseProject[]>(
    `/api/hse/projects${locationId ? `?locationId=${locationId}` : ""}`,
  );

/* ── Risk register ─────────────────────────────────────────────────────── */

export type RiskBand = "Low" | "Medium" | "High" | "Critical";
/** Mirrors RISK_ASSESSMENT_TYPES in the schema. */
export type RiskAssessmentType = "hirarc" | "jhsa";
export const RISK_TYPE_LABELS: Record<RiskAssessmentType, string> = {
  hirarc: "HIRARC",
  jhsa: "JHSA",
};

export interface HseRisk {
  id: number;
  ref: string;
  assessmentType: RiskAssessmentType;
  locationId: number | null;
  locationName: string | null;
  activity: string;
  hazard: string;
  affects: string | null;
  likelihood: number;
  severity: number;
  existingControls: string | null;
  additionalControls: string | null;
  residualLikelihood: number | null;
  residualSeverity: number | null;
  owner: string | null;
  reviewDate: string | null;
  status: string;
  /** Derived server-side from likelihood x severity; never stored. */
  riskScore: number;
  riskLevel: RiskBand;
  residualScore: number | null;
  residualLevel: RiskBand | null;
}

/** Omit `type` for the whole register; pass one to narrow to that method. */
export const listRisks = (type?: RiskAssessmentType) =>
  request<HseRisk[]>(
    type ? `/api/hse/risks?type=${type}` : "/api/hse/risks",
  );

export const createRisk = (input: Partial<HseRisk>) =>
  request<HseRisk>("/api/hse/risks", {
    method: "POST",
    body: JSON.stringify(input),
  });

export const updateRisk = (id: number, input: Partial<HseRisk>) =>
  request<HseRisk>(`/api/hse/risks/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });

export const closeRisk = (id: number) =>
  request<{ ok: boolean }>(`/api/hse/risks/${id}`, { method: "DELETE" });

/** Mirrors `riskBand` in the schema so the form can preview before saving. */
export function riskBandOf(likelihood: number, severity: number): {
  score: number;
  band: RiskBand;
} {
  const score = likelihood * severity;
  return {
    score,
    band:
      score >= 20 ? "Critical" : score >= 10 ? "High" : score >= 5 ? "Medium" : "Low",
  };
}

/* ── PPE ───────────────────────────────────────────────────────────────── */

export interface PpeStockSnapshot { id: number; quantity: number; revision: string }
export interface PpeStockAdjustmentInput {
  previousQuantity: number;
  newQuantity: number;
  expectedRevision: string;
  reason: string;
  requestId: string;
  locationId: number | null;
}
export interface PpeAdjustment {
  id: number; item_id: number; item_name: string; location_name: string | null;
  previous_quantity: number; new_quantity: number; difference: number;
  reason: string; adjusted_by: number; adjusted_by_name: string; adjusted_at: string;
}
export const getPpeStockSnapshot = (id: number, locationId?: number) =>
  request<PpeStockSnapshot>(`/api/hse/ppe/items/${id}/stock-snapshot${locationId ? `?locationId=${locationId}` : ""}`);
export const listPpeAdjustments = (itemId?: number, locationId?: number) => {
  const params = new URLSearchParams();
  if (itemId) params.set("itemId", String(itemId));
  if (locationId) params.set("locationId", String(locationId));
  return request<PpeAdjustment[]>(`/api/hse/ppe/adjustments?${params}`);
};

export interface PpeStockRow {
  id: number;
  name: string;
  unit: string;
  min_stock: number;
  reorder_level: number;
  unit_cost: string | null;
  received: number;
  issued: number;
  /** Derived as receipts minus direct issuances plus adjustments. */
  on_hand: number;
  total_cost: string;
  status: "ok" | "reorder" | "critical";
}

export interface PpeIssuanceRow {
  issuanceReference?: string | null;
  issuanceMethod?: string;
  qrRequestId?: string | null;
  manpowerId?: number | null;
  manpowerDatabaseId?: number | null;
  issuedAt?: string | null;
  confirmedBy?: number | null;
  id: number;
  /**
   * Set when the holding was one of several handed over together. Null on a
   * standalone loan, and on everything issued before batches existed.
   */
  batchId: string | null;
  /**
   * The holding this one was passed on from. Null means it came from the
   * store; set means someone delegated it to this holder.
   */
  delegatedFromId: number | null;
  itemId: number;
  itemName: string | null;
  unit: string | null;
  locationId: number | null;
  locationName: string | null;
  holderName: string;
  nric: string | null;
  phone: string | null;
  /** CTR number or external project reference — see hse-contract-options. */
  contractAttachedTo: string | null;
  issuedBy: string | null;
  role: string | null;
  brand: string | null;
  size: string | null;
  issuedDate: string | null;
  quantity: number;
  condition: string | null;
  remark: string | null;
  /** Returned holdings are kept, not deleted — the register is the record. */
  returned: boolean;
  returnedDate: string | null;
  returnCondition: string | null;
  returnRemark: string | null;
  /** Derived from the issue date on every read. */
  monthsHeld: number | null;
}

export interface PpeItem {
  id: number;
  name: string;
  /** The name broken into its parts — null on items registered by hand. */
  category: string | null;
  variant: string | null;
  size: string | null;
  unit: string;
  /** "consumable" | "returnable" | null — null means not yet classified. */
  itemClass: string | null;
  minStock: number;
  reorderLevel: number;
  unitCost: string | null;
  sortOrder: number;
  active: number;
}

/** Whether an item is expected back. Mirrors PPE_ITEM_CLASSES on the server. */
export const PPE_ITEM_CLASSES = ["consumable", "returnable"] as const;

/** One damaged holding, from the HSE-super-admin-only verification view. */
export interface PpeVerificationRow extends PpeIssuanceRow {
  itemClass: string | null;
  /** Which end of the loan the damage was recorded at. */
  damagedAt: "issue" | "return";
  /** Damaged PPE still out with someone — the actionable half. */
  needsReplacement: boolean;
}

export const listPpeStock = (locationId?: number) =>
  request<PpeStockRow[]>(
    `/api/hse/ppe/stock${locationId ? `?locationId=${locationId}` : ""}`,
  );

export const listPpeSpend = (locationId?: number) =>
  request<{ month: string; cost: string; quantity: number }[]>(
    `/api/hse/ppe/spend${locationId ? `?locationId=${locationId}` : ""}`,
  );

export const listPpeItems = () => request<PpeItem[]>("/api/hse/ppe/items");

export const listPpeIssuance = (locationId?: number) =>
  request<PpeIssuanceRow[]>(
    `/api/hse/ppe/issuance${locationId ? `?locationId=${locationId}` : ""}`,
  );

export const createPpeItem = (input: Partial<PpeItem>) =>
  request<PpeItem>("/api/hse/ppe/items", {
    method: "POST",
    body: JSON.stringify(input),
  });

/** Edit a registered item — its details, thresholds, class, or a price that
 *  was not known when it was first registered. Merged server-side. */
export const updatePpeItem = (id: number, input: Partial<PpeItem> & { stockAdjustment?: PpeStockAdjustmentInput }) =>
  request<PpeItem>(`/api/hse/ppe/items/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });

export const createPpeReceipt = (input: {
  itemId: number;
  locationId?: number | null;
  receivedDate?: string | null;
  quantity: number;
  totalCost?: string | null;
  supplier?: string | null;
}) =>
  request<unknown>("/api/hse/ppe/receipts", {
    method: "POST",
    body: JSON.stringify(input),
  });

export const createPpeIssuance = (input: Partial<PpeIssuanceRow>) =>
  request<unknown>("/api/hse/ppe/issuance", {
    method: "POST",
    body: JSON.stringify(input),
  });

/** One item on a multi-item loan — the part that differs line to line. */
export interface PpeIssuanceLine {
  itemId: number;
  quantity: number;
  size?: string | null;
  brand?: string | null;
  condition?: string | null;
  remark?: string | null;
}

/**
 * Issue several items to one person in one hand-over. The holder details are
 * sent once and the server copies them onto each line, writing one row per
 * item under a shared batch id — so each item still returns, and counts
 * against stock, on its own.
 */
export const createPpeIssuanceBatch = (input: {
  locationId?: number | null;
  holderName: string;
  nric?: string | null;
  phone?: string | null;
  contractAttachedTo?: string | null;
  issuedBy?: string | null;
  issuedDate?: string | null;
  lines: PpeIssuanceLine[];
}) =>
  request<PpeIssuanceRow[]>("/api/hse/ppe/issuance/batch", {
    method: "POST",
    body: JSON.stringify(input),
  });

/**
 * Pass a holding on to someone else. Writes a new holding for the delegate,
 * linked back to the one it came from — the item and location are inherited
 * server-side, and stock does not move because nothing left the store.
 */
export const delegatePpeIssuance = (
  id: number,
  input: {
    holderName: string;
    nric?: string | null;
    phone?: string | null;
    contractAttachedTo?: string | null;
    issuedBy?: string | null;
    issuedDate?: string | null;
    quantity: number;
    size?: string | null;
    brand?: string | null;
    condition?: string | null;
    remark?: string | null;
  },
) =>
  request<PpeIssuanceRow>(`/api/hse/ppe/issuance/${id}/delegate`, {
    method: "POST",
    body: JSON.stringify(input),
  });

/**
 * Edits one holding — in practice, recording that it came back. Merged
 * server-side against the stored record, so a partial patch is safe.
 */
export const updatePpeIssuance = (
  id: number,
  input: Partial<PpeIssuanceRow>,
) =>
  request<PpeIssuanceRow>(`/api/hse/ppe/issuance/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });

/**
 * Remove a holding from the register. HSE super admins only, server-enforced.
 *
 * For a mis-keyed entry — an item handed back is recorded with a return,
 * which keeps the record that the person had it. Deleting puts the quantity
 * back on the shelf, since on-hand is received minus issued.
 */
export const deletePpeIssuance = (id: number) =>
  request<{ ok: true }>(`/api/hse/ppe/issuance/${id}`, { method: "DELETE" });

/** Correct a receipt — a mis-keyed quantity, or a cost known only later. */
export const updatePpeReceipt = (
  id: number,
  input: { quantity?: number; totalCost?: string | null; supplier?: string | null; receivedDate?: string | null; remark?: string | null },
) =>
  request<unknown>(`/api/hse/ppe/receipts/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });

/**
 * Damaged PPE and who holds it. Server restricts this to HSE super admins;
 * the page hides the tab for everyone else, but the server is what enforces it.
 */
export const listPpeVerification = (locationId?: number) =>
  request<PpeVerificationRow[]>(
    `/api/hse/ppe/verification${locationId ? `?locationId=${locationId}` : ""}`,
  );

/* ── Competency ────────────────────────────────────────────────────────── */

export type CompetencyStatus =
  | "valid"
  | "expiring"
  | "expired"
  | "pending"
  | "missing"
  | "unlinked";

export interface CompetencyModule {
  id: number;
  name: string;
  short_name: string | null;
  group_name: string | null;
  course_id: number | null;
  sort_order: number;
}

export interface CompetencyPerson {
  employeeId: number;
  empCode: string | null;
  fullName: string;
  role: string | null;
  cells: Record<number, { status: CompetencyStatus; requirement: string | null }>;
}

export interface CompetencyMatrix {
  modules: CompetencyModule[];
  people: CompetencyPerson[];
  summary: {
    people: number;
    compulsoryCells: number;
    compliantCells: number;
    complianceRate: number | null;
    unlinkedModules: number;
    horizonDays: number;
  };
}

export const getCompetencyMatrix = () =>
  request<CompetencyMatrix>("/api/hse/competency/matrix");

export interface CompetencyRequirement {
  id: number;
  role: string;
  module_id: number;
  requirement: "C" | "O";
  module_name: string;
  short_name: string | null;
  group_name: string | null;
}

export const listCompetencyRequirements = () =>
  request<CompetencyRequirement[]>("/api/hse/competency/requirements");

export const setCompetencyRequirement = (input: {
  role: string;
  moduleId: number;
  requirement: "C" | "O" | null;
}) =>
  request<unknown>("/api/hse/competency/requirements", {
    method: "PUT",
    body: JSON.stringify(input),
  });

/* ── Dashboard ─────────────────────────────────────────────────────────── */

export interface HseDashboard {
  filters: {
    year: number | null;
    locationId: number | null;
    projectId: number | null;
    active: boolean;
    unfiltered: string[];
  };
  headline: {
    manhours: number;
    manhourEntries: number;
    recordableCases: number;
    /** Null when there are no manhours to divide by — not zero. */
    trcf: number | null;
    totalIncidents: number;
    openIncidents: number;
    uauc: number;
    inspections: number;
    auditClosure: number | null;
    healthScore: number | null;
    healthLabel: string | null;
    /** Every manhour ever logged — never narrowed by the filters. */
    cumulativeManhours: number;
    cumulativeSince: number | null;
    activeLocations: number;
  };
  /**
   * Days since the last recordable case. `basis` distinguishes a genuine clean
   * run from a system that simply has no incident on record — the caption must
   * not claim the former when it is the latter.
   */
  safety: {
    safeDays: number | null;
    since: string | null;
    basis: "last-recordable" | "first-record" | null;
  };
  manhours: {
    byMonth: { year: number; month: number; manhours: string }[];
    /** The same months, split by site — the stacked form of `byMonth`. */
    byMonthLocation: {
      year: number;
      month: number;
      location: string;
      manhours: string;
    }[];
    byLocation: { name: string; manhours: string }[];
    /** The same sites, split by workforce type — the stacked form of `byLocation`. */
    byLocationWorkforce: {
      name: string;
      workforce: string;
      manhours: string;
    }[];
    byWorkforce: { name: string; manhours: string }[];
    byYear: { year: number; manhours: string }[];
  };
  incidents: {
    categories: { key: string; label: string; value: number; recordable: boolean }[];
    byLocation: { name: string; value: number }[];
    /** The same counts split by month and location — one line per site on the timeline. */
    byMonthLocation: { year: number; month: number; location: string; value: number }[];
    /**
     * Incident risk matrix cells: `likelihood` is the occurrence score (1-5,
     * banded from cases per 100,000 manhours in the incident's month) and
     * `severity` the 1-5 score on the record. `riskUnscored` counts the cases
     * whose month has no manhours to divide by, which cannot be placed.
     */
    riskMatrix: { likelihood: number; severity: number; count: number }[];
    riskUnscored: number;
    byYear: { year: number; value: number }[];
    byMonth: { month: string; value: number }[];
    /** The same counts split into year and calendar month, for one line per year. */
    byYearMonth: { year: number; month: number; value: number }[];
    /**
     * The summary page's HSE Safety Index box, computed server-side so
     * exposure and the rates derived from it can never disagree. Each rate
     * is null, not 0, when there are no manhours to divide by, and each
     * states its own basis in the UI — they are on three different ones.
     */
    safetyIndex: {
      manhours: number;
      /** Recordable cases per 200,000 manhours. */
      trcf: number | null;
      /** Lost time injuries per 1,000,000 manhours. */
      ltif: number | null;
      /** Fatalities per 100,000,000 manhours. */
      far: number | null;
    };
    /** Most recent 100, so a count can always be traced to its rows. */
    register: {
      id: number;
      reference_no: string | null;
      incident_type: string;
      severity: string;
      /** 1-5 as entered, or the midpoint of the legacy band for older records. */
      severity_score: number;
      /** Null where the incident's month has no manhours to divide by. */
      occurrence_score: number | null;
      occurrence_rate: number | null;
      risk_score: number | null;
      status: string;
      incident_date: string;
      description: string;
      investigator: string | null;
      location_label: string;
    }[];
  };
  uauc: {
    byClassification: { name: string; value: number }[];
    byLocation: { name: string; value: number }[];
    /** Site × sub-location; `sub` is null where only the site was named. */
    byLocationSub: { name: string; sub: string | null; value: number }[];
    /** `sort_key` is the month itself, for merging series that a label cannot order. */
    byMonth: { month: string; sort_key: string; value: number }[];
    /** One row per quarter × classification; the page pivots it. */
    byQuarter: { quarter: string; name: string; value: number }[];
    /** The same split a month at a time — what the observation trend draws. */
    byMonthClass: { month: string; name: string; value: number }[];
    /** The eight most-recorded missing controls, already ranked and capped. */
    topGaps: { name: string; value: number }[];
    /** The eight most-recorded work categories, same ranking and cap. */
    topCaseSpecifics: { name: string; value: number }[];
    totals: { total: number; closed: number; stop_work: number };
  };
  audit: {
    totals: {
      total: number; passed: number; failed: number;
      open_cases: number; closed_cases: number; findings: number;
    };
    byType: { name: string; value: number }[];
    /** What was inspected — PPE Inspection, Site Inspection, Toolbox Talk. */
    byInspectionType: { name: string; value: number }[];
    /** Site × sub-location; `sub` is null where only the site was named. */
    byLocationSub: { name: string; sub: string | null; value: number }[];
    /** `sort_key` is the month itself, for merging series that a label cannot order. */
    byMonth: { month: string; sort_key: string; value: number; failed: number }[];
    /** Raised vs settled per month, one row per month × series. */
    closureFlow: {
      month: string;
      sort_key: string;
      series: "casesOpened" | "casesClosed" | "actionsOpened" | "actionsClosed";
      value: number;
    }[];
    register: {
      id: number;
      inspection_date: string;
      type: string;
      work_activity: string;
      result: string;
      case_status: string | null;
      finding: string;
      inspected_by: string | null;
      location_label: string;
    }[];
  };
  actions: { total: number; open: number; overdue: number };
  boc: {
    total: number;
    undesired: number;
    byMonth: { month: string; sort_key: string; value: number }[];
  };
  toolbox: {
    total: number;
    byMonth: { month: string; sort_key: string; value: number }[];
  };
  entry: {
    total: number; incomplete: number; expired: number;
    expiring: number; valid: number;
  };
  risk: {
    byBand: { name: string; value: number }[];
    matrix: { likelihood: number; severity: number; count: number }[];
  };
  ppe: {
    byMonth: { month: string; issued: number; received: number; spend: string }[];
    stock: (Omit<PpeStockRow, "id" | "received" | "issued" | "total_cost" | "unit_cost"> & { on_hand: number })[];
  };
  kpi: {
    leading: { name: string; value: number }[];
    lagging: { name: string; value: number }[];
  };
}

/**
 * Each filter takes any number of values and is sent comma-separated; an
 * empty list omits the parameter entirely, which is what the server reads as
 * "filter off". A single selection produces exactly the request this used to.
 */
export const getHseDashboard = (params: {
  year?: string[];
  locationId?: string[];
  projectId?: string[];
}) => {
  const qs = new URLSearchParams();
  const set = (key: string, values?: string[]) => {
    const clean = (values ?? []).filter((v) => v && v !== "all");
    if (clean.length > 0) qs.set(key, clean.join(","));
  };
  set("year", params.year);
  set("locationId", params.locationId);
  set("projectId", params.projectId);
  return request<HseDashboard>(`/api/hse/dashboard?${qs}`);
};
