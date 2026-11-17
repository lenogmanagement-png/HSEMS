export type IncidentSeverity = "low" | "medium" | "high";
export type IncidentStatus = "open" | "closed";

/**
 * Severity on the 1-5 scale the form asks for. The legacy three-tier
 * `severity` word is derived from it server-side (routes/incidentRegister.ts),
 * so nothing sends both.
 */
export const INCIDENT_SEVERITY_SCORES = [1, 2, 3, 4, 5] as const;

export const INCIDENT_SEVERITY_LABELS: Record<number, string> = {
  1: "Negligible",
  2: "Minor",
  3: "Moderate",
  4: "Major",
  5: "Catastrophic",
};

/** The longer form, for the dropdown — a bare number says nothing about the line between 3 and 4. */
export const INCIDENT_SEVERITY_HELP: Record<number, string> = {
  1: "No treatment needed",
  2: "First aid only",
  3: "Medical treatment, no lost time",
  4: "Lost time or disabling injury",
  5: "Fatality or permanent disability",
};

/**
 * Occurrence bands, mirroring OCCURRENCE_BANDS in the server's
 * lib/incidentRisk.ts — cases per 100,000 manhours in the incident's month.
 * Display only; the score itself always comes from the server.
 */
export const OCCURRENCE_BAND_LABELS: Record<number, string> = {
  1: "Rare (under 1 per 100k manhours)",
  2: "Unlikely (1 to 3)",
  3: "Possible (3 to 6)",
  4: "Likely (6 to 10)",
  5: "Almost certain (10 and above)",
};

/** Risk score bands, the same 15/8 cut the HIRARC matrix uses. */
export function riskBandOf(score: number): "low" | "medium" | "high" {
  return score >= 15 ? "high" : score >= 8 ? "medium" : "low";
}

export const INCIDENT_TYPES = [
  "first_aid_case",
  "medical_treatment_case",
  "lost_time_injury",
  "fatality",
  "fire_explosion",
  "loss_of_containment",
  "spill",
  "asset_damage",
  "zero_rules_violation",
  "regulatory_non_compliance",
  "occupational_disease",
  "security_infringement",
  "near_miss",
] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];

export const INCIDENT_TYPE_LABELS: Record<IncidentType, string> = {
  first_aid_case: "First Aid Case",
  medical_treatment_case: "Medical Treatment Case",
  lost_time_injury: "Lost Time Injury",
  fatality: "Fatality",
  fire_explosion: "Fire / Explosion",
  loss_of_containment: "Loss of Containment",
  spill: "Spill (Major/Minor)",
  asset_damage: "Asset Damage",
  zero_rules_violation: "Zero Rules Violation",
  regulatory_non_compliance: "HSE Regulatory Non-Compliance",
  occupational_disease: "Occupational Disease",
  security_infringement: "Safety / Security Infringement",
  near_miss: "Near Miss",
};

export interface IncidentRegister {
  id: number;
  referenceNo: string | null;
  incidentDate: string;
  incidentType: IncidentType;
  location: string;
  /**
   * The registered site behind `location`, where the record was keyed from the
   * Location Register. Null on rows whose site was typed as free text; the
   * dashboard and the occurrence rate fall back to the month's company-wide
   * figures for those.
   */
  locationId: number | null;
  /** Derived band of severityScore, kept for the older readers of this field. */
  severity: IncidentSeverity;
  /** 1-5 as entered. Null only on records filed before the scale existed. */
  severityScore: number | null;
  description: string;
  investigator: string | null;
  correctiveAction: string | null;

  projectName: string | null;
  incidentTime: string | null;
  immediateAction: string | null;
  preventiveAction: string | null;
  personnelInvolved: string | null;
  activityPerformed: string | null;
  /** "if yes, please state" — blank means none involved. */
  propertyInvolved: string | null;
  /** "if yes, please state where" — blank means no injuries. */
  injuries: string | null;

  status: IncidentStatus;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;

  /**
   * Computed on every read, never stored — cases in this incident's month per
   * 100,000 manhours recorded for the same month, that rate banded 1-5, and
   * severity × occurrence. All null together when the month has no manhours to
   * divide by: unknown exposure is not the same as a low rate.
   */
  occurrenceRate: number | null;
  occurrenceScore: number | null;
  occurrenceManhours: number | null;
  occurrenceCases: number | null;
  riskScore: number | null;
}

export type InsertIncidentRegister = Omit<
  IncidentRegister,
  | "id"
  | "status"
  | "closedAt"
  | "createdAt"
  | "updatedAt"
  | "severity"
  | "occurrenceRate"
  | "occurrenceScore"
  | "occurrenceManhours"
  | "occurrenceCases"
  | "riskScore"
>;

class IncidentRegisterApiError extends Error {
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
  }).catch((error: unknown) => {
    if (init?.method === "DELETE") throw new IncidentRegisterApiError(0, "Network error. Refresh the register to check whether the incident was deleted before retrying.");
    throw error;
  });
  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new IncidentRegisterApiError(
      res.status,
      init?.method === "DELETE" ? incidentDeletionError(res.status, !!isJson, body?.code) : body?.error || `Request failed (${res.status})`,
    );
  }
  return body as T;
}

export function listIncidents() {
  return request<IncidentRegister[]>("/api/hse/incidents");
}

export function createIncident(input: InsertIncidentRegister) {
  return request<IncidentRegister>("/api/hse/incidents", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateIncident(
  id: number,
  input: Partial<InsertIncidentRegister> & { status?: IncidentStatus },
) {
  return request<IncidentRegister>(`/api/hse/incidents/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export { IncidentRegisterApiError };

function incidentDeletionError(status: number, isJson: boolean, code?: string): string {
  if (status === 400) return code === "INVALID_INCIDENT_CONFIRMATION"
    ? "Confirm the warning and type the exact incident reference."
    : "Invalid deletion request. Refresh the register and select the incident again.";
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You are not authorized to delete incidents.";
  if (status === 404) return isJson
    ? "Incident record not found. Refresh the register."
    : "Incident deletion is currently unavailable. Refresh the page and contact an administrator if this continues.";
  if (status === 409) return "Incident already deleted or changed by another user. Refresh the register.";
  return "Unable to delete the incident due to a server error. Refresh the register to verify its status before retrying.";
}

export async function deleteIncident(id: number, referenceNo: string) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new IncidentRegisterApiError(400, "Invalid incident ID. Refresh the register and select the incident again.");
  const result = await request<{ id: number; deleted: true }>(`/api/hse/incidents/${id}`, {
    method: "DELETE",
    body: JSON.stringify({ referenceNo, warningConfirmed: true }),
  });
  if (result?.id !== id || result?.deleted !== true) throw new IncidentRegisterApiError(502, "The deletion response could not be verified. Refresh the register before retrying.");
  return result;
}
