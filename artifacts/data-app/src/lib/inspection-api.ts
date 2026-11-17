import { hseFormRefNo, HSE_FORM_CODES } from "@/lib/hse-form-ref";

export type InspectionResult = "pass" | "fail";

/**
 * What was inspected. Stored as the display string, so the register reads the
 * same in the table, the filter and the export with nothing to map between.
 */
/**
 * The two inspections the register records. Both have a controlled form and a
 * multi-page wizard behind them, which is why recording one starts by picking
 * between them rather than by typing a type.
 *
 * Records made before this list was narrowed keep whatever type they were
 * given — the column is plain text, so nothing is invalidated by the change;
 * they simply no longer match either filter option.
 */
export const INSPECTION_TYPES = ["Site Inspection", "PPE Inspection"];

export interface InspectionRecord {
  id: number;
  /**
   * No longer collected — the register records site inspections, not
   * contract-scoped ones. Kept on the type as nullable so rows written while
   * the field existed still read back rather than being dropped silently.
   */
  contractId: number | null;
  ctrNumber: string | null;
  inspectionDate: string;
  inspectionTime: string | null;
  projectTitle?: string | null;
  inspectionType: string | null;
  ledBy: string | null;
  preparedBy: string | null;
  /** Overridden reference number; null means the derived one is used. */
  refNo: string | null;
  workActivity: string;
  /** The registered site's name, as chosen from the Location Register. */
  location: string | null;
  /**
   * The register row behind `location`, where one was picked. Kept beside the
   * name rather than instead of it — the name is what every existing row
   * carries, and reads prefer this where it is set.
   */
  locationId?: number | null;
  /** Free text — the specific spot within the location. */
  subLocation?: string | null;
  /**
   * Printed above Location on the PPE form. Optional on the type rather than
   * required: the register's own create/edit form does not ask for it, and
   * every record written before F28 has none.
   */
  area?: string | null;
  inspectedBy: string | null;
  finding: string;
  result: InspectionResult;
  correctiveActionImmediate: string | null;
  correctiveActionDueDate: string | null;
  preventiveAction: string | null;
  preventiveActionDueDate: string | null;
  caseStatus: "open" | "closed" | null;
  caseClosedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InspectionContract {
  id: number;
  ctrNumber: string | null;
  plant: string | null;
  contractEndDate: string | null;
  cancelled: boolean;
}

export type InsertInspection = Omit<InspectionRecord, "id" | "ctrNumber" | "createdAt" | "updatedAt">;

class InspectionApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    headers: { "content-type": "application/json" },
    ...init,
  });
  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new InspectionApiError(res.status, body?.error || `Request failed (${res.status})`);
  }
  return body as T;
}

export function listInspections() {
  return request<InspectionRecord[]>("/api/hse/inspections");
}

export function listInspectionContracts() {
  return request<InspectionContract[]>("/api/hse/inspections/contracts");
}

export function createInspection(input: InsertInspection) {
  return request<InspectionRecord>("/api/hse/inspections", { method: "POST", body: JSON.stringify(input) });
}

export function updateInspection(id: number, input: Partial<InsertInspection>) {
  return request<InspectionRecord>(`/api/hse/inspections/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

/**
 * Marks the entry's case settled. Available on every row in the register, not
 * only failed ones — an entry with no case is simply recorded as closed.
 * Closes any Open Action Item still open against the inspection too.
 */
export function closeInspectionCase(id: number) {
  return request<InspectionRecord>(`/api/hse/inspections/${id}/close`, {
    method: "PATCH",
  });
}

/**
 * Puts a closed case back. A failed inspection returns to "open"; a passing
 * one returns to having no case at all, which is the state it was in before
 * it was closed. Action items closed with the case come back open.
 */
export function reopenInspectionCase(id: number) {
  return request<InspectionRecord>(`/api/hse/inspections/${id}/reopen`, {
    method: "PATCH",
  });
}

// Server-side this sits behind requireHseSuperAdmin, so a non-super-admin
// gets a 403 with a readable message even if the button somehow shows.
// Deleting a register entry also removes its checklist, its findings and any
// Open Action Item exported from it.
export function deleteInspection(id: number) {
  return request<{ ok: true }>(`/api/hse/inspections/${id}`, { method: "DELETE" });
}

// ─── PPE inspection checklist ─────────────────────────────────────────────

export interface PpeInspectionItemRecord {
  id: number;
  manpowerId: number;
  itemKey: string;
  compliance: "yes" | "no" | "na";
  /** Absent/null means the original Yes=compliant interpretation. */
  evaluationVersion?: number | null;
  remark: string | null;
  photoFileName: string | null;
  photoOriginalName: string | null;
  photoMimeType: string | null;
  photoFileSize: number | null;
}

export interface PpeInspectionManpowerRecord {
  id: number;
  inspectionId: number;
  name: string;
  nric: string;
  /** "Employee details" on F28. Null on people recorded before it was asked for. */
  position: string | null;
  sortOrder: number;
  items: PpeInspectionItemRecord[];
}

export type PpeFormPayload = {
  submissionId?: string;
  inspectionDate: string;
  inspectionTime?: string | null;
  area?: string | null;
  location?: string | null;
  ledBy?: string | null;
  manpower: {
    name: string;
    nric: string;
    position?: string | null;
    items: { itemKey: string; compliance: string; remark?: string | null }[];
  }[];
};

/**
 * Saves the whole PPE form in one call. Work activity, finding and result are
 * derived server-side from the answers, so they are not sent.
 */
export function createPpeInspection(payload: PpeFormPayload) {
  return request<InspectionRecord & { manpower: PpeInspectionManpowerRecord[] }>(
    "/api/hse/inspections/ppe",
    { method: "POST", body: JSON.stringify(payload) },
  );
}

export function getPpeInspection(inspectionId: number) {
  return request<PpeInspectionManpowerRecord[]>(
    `/api/hse/inspections/${inspectionId}/ppe`,
  );
}

/**
 * Uploads the snapshot for one non-compliant item. multipart, so it does not
 * go through `request` — that sets a JSON content type, which would stop the
 * browser writing its own multipart boundary.
 */
export async function uploadPpeItemPhoto(itemId: number, file: File) {
  const body = new FormData();
  body.append("file", file);
  const res = await fetch(`/api/hse/inspections/ppe-items/${itemId}/photo`, {
    method: "POST",
    credentials: "include",
    body,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new InspectionApiError(res.status, err?.error || "Upload failed");
  }
  return (await res.json()) as PpeInspectionItemRecord;
}

export const ppeItemPhotoUrl = (itemId: number) =>
  `/api/hse/inspections/ppe-items/${itemId}/photo`;

/**
 * Running number for a PPE inspection. An HSE super admin can override it —
 * see updateInspectionRefNo — and the stored value always wins, so the
 * derived format below is only the default.
 */
export const ppeRefNo = (r: {
  id: number;
  inspectionDate?: string | null;
  refNo?: string | null;
}) =>
  r.refNo?.trim() ||
  hseFormRefNo(HSE_FORM_CODES.ppeInspection, r.inspectionDate, r.id);

// ─── Site inspection ──────────────────────────────────────────────────────

export interface SiteInspectionItemRecord {
  id: number;
  inspectionId: number;
  itemKey: string;
  compliance: "yes" | "no" | "na";
  remark: string | null;
}

export interface SiteFindingPhoto {
  id: number;
  findingId: number;
  kind: "finding" | "corrective";
  fileName: string;
  originalName: string | null;
}

export interface SiteInspectionFindingRecord {
  id: number;
  inspectionId: number;
  sortOrder: number;
  location: string | null;
  findingDate: string | null;
  finding: string;
  issuedBy: string | null;
  correctiveAction: string | null;
  actionParty: string | null;
  status: "open" | "closed";
  photos: SiteFindingPhoto[];
}

export type SiteFormPayload = {
  projectTitle: string;
  inspectionDate: string;
  inspectionTime?: string | null;
  location?: string | null;
  ledBy?: string | null;
  preparedBy?: string | null;
  items: { itemKey: string; compliance: string; remark?: string | null }[];
  findings: {
    location?: string | null;
    findingDate?: string | null;
    finding: string;
    issuedBy?: string | null;
    correctiveAction?: string | null;
    actionParty?: string | null;
    status: string;
  }[];
};

export function createSiteInspection(payload: SiteFormPayload) {
  return request<
    InspectionRecord & { findings: SiteInspectionFindingRecord[] }
  >("/api/hse/inspections/site", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getSiteInspection(inspectionId: number) {
  return request<{
    items: SiteInspectionItemRecord[];
    findings: SiteInspectionFindingRecord[];
  }>(`/api/hse/inspections/${inspectionId}/site`);
}

/** multipart, so it bypasses `request` for the same reason as the PPE upload. */
export async function uploadSiteFindingPhotos(
  findingId: number,
  kind: "finding" | "corrective",
  files: File[],
) {
  const body = new FormData();
  files.forEach((f) => body.append("files", f));
  const res = await fetch(
    `/api/hse/inspections/site-findings/${findingId}/photos?kind=${kind}`,
    { method: "POST", credentials: "include", body },
  );
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new InspectionApiError(res.status, err?.error || "Upload failed");
  }
  return (await res.json()) as SiteFindingPhoto[];
}

export const siteFindingPhotoUrl = (photoId: number) =>
  `/api/hse/inspections/site-photos/${photoId}/file`;

export const siteRefNo = (r: {
  id: number;
  inspectionDate?: string | null;
  refNo?: string | null;
}) =>
  r.refNo?.trim() ||
  hseFormRefNo(HSE_FORM_CODES.siteInspection, r.inspectionDate, r.id);

/**
 * Overrides the reference number. Server-side this sits behind
 * requireHseSuperAdmin; passing an empty string clears the override and the
 * derived number takes over again.
 */
export function updateInspectionRefNo(id: number, refNo: string) {
  return request<InspectionRecord>(`/api/hse/inspections/${id}/ref-no`, {
    method: "PATCH",
    body: JSON.stringify({ refNo }),
  });
}

export { InspectionApiError };
