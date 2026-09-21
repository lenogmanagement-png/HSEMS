/**
 * Scheduled Waste registers — fetch client and the rules the SW dashboard and
 * register pages share. Server: routes/hseSwRegisters.ts.
 *
 * Every status word here (Overdue, Expiring, >30 days…) is derived from
 * stored dates at render time, so the dashboard and the registers always
 * agree and nothing goes stale overnight.
 */

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

/* ── Records ───────────────────────────────────────────────────────────── */

interface Stamped {
  id: number;
  createdAt: string;
  updatedAt: string;
}

export type SwContractorRole = "transporter" | "receiver" | "both";
export interface SwContractor extends Stamped {
  name: string;
  role: SwContractorRole;
  licenceNo: string | null;
  licenceExpiry: string | null;
  swCodesCovered: string | null;
  contactPerson: string | null;
  phone: string | null;
  remark: string | null;
}

export type SwInventoryStatus =
  | "in_storage"
  | "awaiting_collection"
  | "in_transit"
  | "completed";
export interface SwInventory extends Stamped {
  swCode: string;
  wasteName: string;
  sourceProcess: string | null;
  containerRef: string | null;
  containerType: string | null;
  containerCount: number | null;
  quantityKg: string;
  generationDate: string;
  storageLocation: string | null;
  status: SwInventoryStatus;
  eswisNotifiedDate: string | null;
  collectionDate: string | null;
  transporterId: number | null;
  receiverId: number | null;
  consignmentNoteNo: string | null;
  cnClosedDate: string | null;
  disposalCostRm: string | null;
  remark: string | null;
}

export type SwCheckResult = "yes" | "no" | "na";
export interface SwInspection extends Stamped {
  inspectionDate: string;
  storageLocation: string | null;
  inspectorName: string;
  items: { key: string; result: SwCheckResult; remark?: string }[];
  findings: string | null;
  remark: string | null;
}

export type SwPersonnelRole = "handler" | "competent_person";
export interface SwPersonnel extends Stamped {
  name: string;
  position: string | null;
  role: SwPersonnelRole;
  trainingDate: string | null;
  refresherDue: string | null;
  certificateNo: string | null;
  certificateExpiry: string | null;
  remark: string | null;
}

export type SwIncidentType =
  | "spill"
  | "leakage"
  | "improper_segregation"
  | "damaged_container"
  | "other";
export interface SwIncident extends Stamped {
  incidentDate: string;
  type: SwIncidentType;
  location: string | null;
  swCode: string | null;
  quantityKg: string | null;
  description: string;
  actionTaken: string | null;
  reportedBy: string | null;
  status: "open" | "closed";
}

export type SwActionSource =
  | "inspection"
  | "internal_audit"
  | "incident"
  | "doe_visit"
  | "doe_letter"
  | "doe_submission"
  | "doe_commitment"
  | "other";
export interface SwAction extends Stamped {
  source: SwActionSource;
  reference: string | null;
  raisedDate: string;
  finding: string;
  action: string | null;
  pic: string | null;
  dueDate: string | null;
  closedDate: string | null;
  remark: string | null;
}

export interface SwRegisters {
  contractors: SwContractor;
  inventory: SwInventory;
  inspections: SwInspection;
  personnel: SwPersonnel;
  incidents: SwIncident;
  actions: SwAction;
}
export type SwRegisterKey = keyof SwRegisters;

type Editable<T> = Omit<T, keyof Stamped>;

export const listSw = <K extends SwRegisterKey>(key: K) =>
  request<SwRegisters[K][]>(`/api/hse/sw/${key}`);

export const createSw = <K extends SwRegisterKey>(
  key: K,
  input: Partial<Editable<SwRegisters[K]>>,
) =>
  request<SwRegisters[K]>(`/api/hse/sw/${key}`, {
    method: "POST",
    body: JSON.stringify(input),
  });

export const updateSw = <K extends SwRegisterKey>(
  key: K,
  id: number,
  input: Partial<Editable<SwRegisters[K]>>,
) =>
  request<SwRegisters[K]>(`/api/hse/sw/${key}/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });

export const deleteSw = (key: SwRegisterKey, id: number) =>
  request<{ ok: boolean }>(`/api/hse/sw/${key}/${id}`, { method: "DELETE" });

export const swQueryKey = (key: SwRegisterKey) => ["hse-sw", key] as const;

/* ── Labels ────────────────────────────────────────────────────────────── */

export const INVENTORY_STATUS_LABEL: Record<SwInventoryStatus, string> = {
  in_storage: "In storage",
  awaiting_collection: "Awaiting collection",
  in_transit: "In transit",
  completed: "Completed",
};

export const CONTRACTOR_ROLE_LABEL: Record<SwContractorRole, string> = {
  transporter: "Transporter",
  receiver: "Receiving facility",
  both: "Transporter & facility",
};

export const PERSONNEL_ROLE_LABEL: Record<SwPersonnelRole, string> = {
  handler: "SW handler",
  competent_person: "Competent person (CePSWaM)",
};

export const INCIDENT_TYPE_LABEL: Record<SwIncidentType, string> = {
  spill: "Spill",
  leakage: "Leakage",
  improper_segregation: "Improper segregation",
  damaged_container: "Damaged drum / container",
  other: "Other",
};

export const ACTION_SOURCE_LABEL: Record<SwActionSource, string> = {
  inspection: "Storage inspection",
  internal_audit: "Internal audit",
  incident: "Incident",
  doe_visit: "DOE inspection / visit",
  doe_letter: "DOE letter",
  doe_submission: "DOE submission",
  doe_commitment: "DOE commitment",
  other: "Other",
};

export const isDoeSource = (s: SwActionSource) => s.startsWith("doe_");

/**
 * The storage inspection checklist. `label: true` marks the container & label
 * questions — those alone make up the Container & Label Compliance KPI.
 * Keys are stored with each answer; never reuse a key for a new question.
 */
export const SW_CHECKLIST: {
  key: string;
  group: string;
  question: string;
  label?: boolean;
}[] = [
  { key: "c_condition", group: "Containers", question: "Containers in good condition — no rust, leak, bulge or damage", label: true },
  { key: "c_closed", group: "Containers", question: "Containers closed / lids secured when not in use", label: true },
  { key: "c_compatible", group: "Containers", question: "Container material compatible with the waste", label: true },
  { key: "l_code", group: "Labelling", question: "SW code marked on every container", label: true },
  { key: "l_hazard", group: "Labelling", question: "Hazard label / symbol affixed and legible", label: true },
  { key: "l_gendate", group: "Labelling", question: "Date of first generation marked", label: true },
  { key: "l_generator", group: "Labelling", question: "Generator name and address marked", label: true },
  { key: "s_segregation", group: "Storage area", question: "Incompatible wastes segregated" },
  { key: "s_bund", group: "Storage area", question: "Bunding / secondary containment intact and clean" },
  { key: "s_roof", group: "Storage area", question: "Roofed, ventilated, protected from rain" },
  { key: "s_floor", group: "Storage area", question: "Impermeable floor, no cracks or stains" },
  { key: "s_signage", group: "Storage area", question: "Signage displayed; area locked / restricted" },
  { key: "e_spillkit", group: "Emergency", question: "Spill kit available and complete" },
  { key: "e_fire", group: "Emergency", question: "Fire extinguisher available and in date" },
  { key: "r_logbook", group: "Records", question: "Inventory logbook up to date" },
  { key: "r_limits", group: "Records", question: "Nothing stored over 180 days or above 20 MT" },
];

/** yes / (yes + no), ignoring N/A. Null when nothing was answered. */
export function inspectionCompliance(
  i: Pick<SwInspection, "items">,
  onlyLabelItems = false,
): number | null {
  const keys = onlyLabelItems
    ? new Set(SW_CHECKLIST.filter((c) => c.label).map((c) => c.key))
    : null;
  let yes = 0;
  let no = 0;
  for (const item of i.items) {
    if (keys && !keys.has(item.key)) continue;
    if (item.result === "yes") yes++;
    else if (item.result === "no") no++;
  }
  return yes + no === 0 ? null : (yes / (yes + no)) * 100;
}

/* ── Date rules ────────────────────────────────────────────────────────── */

/** Regulation 9: no longer than 180 days in storage. */
export const STORAGE_LIMIT_DAYS = 180;
/** …and no more than 20 metric tonnes on site. */
export const STORAGE_LIMIT_KG = 20_000;
/** eSWIS notification is due within 30 days of generation. */
export const ESWIS_DUE_DAYS = 30;
/** A consignment note still open this long after collection is flagged. */
export const CN_FLAG_DAYS = 30;
/** Licences / certificates / refreshers inside this window are "Expiring". */
export const EXPIRING_WINDOW_DAYS = 60;
/** Actions due inside this window are "Due". */
export const ACTION_DUE_WINDOW_DAYS = 14;

function today(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function parseDate(s: string): Date {
  // Date-only strings parse as UTC; build a local date instead so a day count
  // does not shift by one in Malaysia's +8.
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Whole days from `from` to `to` (default today). Positive = in the past. */
export function daysSince(from: string, to?: string | null): number {
  const end = to ? parseDate(to) : today();
  return Math.round((end.getTime() - parseDate(from).getTime()) / 86_400_000);
}

export function daysUntil(date: string): number {
  return -daysSince(date);
}

export const kg = (v: string | null | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Still physically on site — counts toward on-hand and the 180-day clock. */
export const isOnHand = (r: SwInventory) =>
  r.status === "in_storage" || r.status === "awaiting_collection";

export type Tone = "green" | "amber" | "red" | "blue" | "muted";

export function storageAge(r: SwInventory): {
  days: number;
  remaining: number;
  tone: Tone;
} {
  const days = daysSince(r.generationDate, isOnHand(r) ? null : r.collectionDate);
  const remaining = STORAGE_LIMIT_DAYS - days;
  const tone: Tone = !isOnHand(r)
    ? "muted"
    : remaining < 0
      ? "red"
      : remaining <= 30
        ? "amber"
        : "green";
  return { days, remaining, tone };
}

export type EswisStatus = "Updated" | "Due" | "Overdue";
export function eswisStatus(r: SwInventory): EswisStatus {
  if (r.eswisNotifiedDate) return "Updated";
  return daysSince(r.generationDate) > ESWIS_DUE_DAYS ? "Overdue" : "Due";
}

export type CnStatus = "No CN" | "Open" | "Open >30 days" | "Closed";
export function cnStatus(r: SwInventory): CnStatus {
  if (!r.consignmentNoteNo) return "No CN";
  if (r.cnClosedDate) return "Closed";
  if (r.collectionDate && daysSince(r.collectionDate) > CN_FLAG_DAYS)
    return "Open >30 days";
  return "Open";
}

export type ValidityStatus = "Valid" | "Expiring" | "Expired" | "Not recorded";
export function validity(date: string | null): ValidityStatus {
  if (!date) return "Not recorded";
  const left = daysUntil(date);
  if (left < 0) return "Expired";
  if (left <= EXPIRING_WINDOW_DAYS) return "Expiring";
  return "Valid";
}

export type TrainingStatus = "Trained" | "Refresher due" | "Overdue" | "Not trained";
export function trainingStatus(p: SwPersonnel): TrainingStatus {
  if (!p.trainingDate) return "Not trained";
  if (!p.refresherDue) return "Trained";
  const left = daysUntil(p.refresherDue);
  if (left < 0) return "Overdue";
  if (left <= EXPIRING_WINDOW_DAYS) return "Refresher due";
  return "Trained";
}

export type ActionStatus = "Open" | "Due" | "Overdue" | "Closed";
export function actionStatus(a: SwAction): ActionStatus {
  if (a.closedDate) return "Closed";
  if (!a.dueDate) return "Open";
  const left = daysUntil(a.dueDate);
  if (left < 0) return "Overdue";
  if (left <= ACTION_DUE_WINDOW_DAYS) return "Due";
  return "Open";
}

export const STATUS_TONE: Record<string, Tone> = {
  Updated: "green",
  Due: "amber",
  Overdue: "red",
  "No CN": "muted",
  Open: "blue",
  "Open >30 days": "red",
  Closed: "green",
  Valid: "green",
  Expiring: "amber",
  Expired: "red",
  "Not recorded": "muted",
  Trained: "green",
  "Refresher due": "amber",
  "Not trained": "red",
  "In storage": "blue",
  "Awaiting collection": "amber",
  "In transit": "blue",
  Completed: "green",
  open: "red",
  closed: "green",
};

/** "12,345.6" — kg with at most one decimal. */
export const fmtKg = (n: number) =>
  n.toLocaleString("en-MY", { maximumFractionDigits: 1 });

export const fmtRm = (n: number) =>
  `RM ${n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const fmtDate = (s: string | null | undefined) =>
  s
    ? parseDate(s).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "—";

/** "2026-09" for grouping by month. */
export const monthKey = (s: string) => s.slice(0, 7);
