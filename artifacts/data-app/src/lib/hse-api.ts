export type HseSpecification = "plant_entry" | "wah" | "confined_space" | "all";

export interface HseManpower {
  id: number;
  name: string;
  nric: string;
  phone: string;
  contractAttachedTo: string | null;
  position: string;
  specification: HseSpecification;

  ogspValidity: string | null;
  cidbValidity: string | null;
  medicalValidity: string | null;
  eVettingValidity: string | null;
  safetyBriefingValidity: string | null;

  workLeaderValidity: string | null;
  receivingAuthorityValidity: string | null;
  confinedSpaceValidity: string | null;
  wahValidity: string | null;
  shocValidity: string | null;

  pimsValidity: string | null; // derived server-side, earliest of the five PIMS fields
  archivedAt: string | null;   // set = off the active roster, reversibly
  createdAt: string;
  updatedAt: string;
}

export type InsertHseManpower = Omit<HseManpower, "id" | "pimsValidity" | "archivedAt" | "createdAt" | "updatedAt">;

class HseApiError extends Error {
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
  if (res.status === 204) return undefined as T;

  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    throw new HseApiError(res.status, body?.error || `Request failed (${res.status})`);
  }
  return body as T;
}

/** Active roster by default; pass `true` for the archived list instead. */
export function listHseManpower(archived = false) {
  return request<HseManpower[]>(`/api/hse/manpower${archived ? "?archived=1" : ""}`);
}

export function archiveHseManpower(id: number) {
  return request<HseManpower>(`/api/hse/manpower/${id}/archive`, { method: "POST" });
}

export function unarchiveHseManpower(id: number) {
  return request<HseManpower>(`/api/hse/manpower/${id}/unarchive`, { method: "POST" });
}

export function createHseManpower(input: InsertHseManpower) {
  return request<HseManpower>("/api/hse/manpower", { method: "POST", body: JSON.stringify(input) });
}

export function updateHseManpower(id: number, input: Partial<InsertHseManpower>) {
  return request<HseManpower>(`/api/hse/manpower/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function deleteHseManpower(id: number) {
  return request<void>(`/api/hse/manpower/${id}`, { method: "DELETE" });
}

export { HseApiError };

// ─── Expiry status, shared by any validity date badge in the HSE module ───

export type ExpiryStatus = "expired" | "expiring_soon" | "valid" | "not_applicable";

const EXPIRING_SOON_DAYS = 30;

export function getExpiryStatus(dateStr: string | null): ExpiryStatus {
  if (!dateStr) return "not_applicable";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(dateStr);
  const diffDays = Math.floor((target.getTime() - today.getTime()) / 86400000);
  if (diffDays < 0) return "expired";
  if (diffDays <= EXPIRING_SOON_DAYS) return "expiring_soon";
  return "valid";
}

export const EXPIRY_STATUS_LABEL: Record<ExpiryStatus, string> = {
  expired: "Expired",
  expiring_soon: "Expiring soon",
  valid: "Valid",
  not_applicable: "N/A",
};

export const SPECIFICATION_LABEL: Record<HseSpecification, string> = {
  plant_entry: "Plant Entry",
  wah: "WAH",
  confined_space: "Confined Space",
  all: "All",
};
