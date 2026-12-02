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

  pimsValidity: string | null; // effective expiry, including any manual override
  pimsExpiryDate?: string | null; // manual override in Plant Entry Monitoring
  archivedAt: string | null;   // set = off the active roster, reversibly
  createdAt: string;
  updatedAt: string;
}

export type InsertHseManpower = Omit<HseManpower, "id" | "pimsValidity" | "pimsExpiryDate" | "archivedAt" | "createdAt" | "updatedAt">;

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

export function updateHseManpower(id: number, input: Partial<InsertHseManpower> & Pick<HseManpower, "pimsExpiryDate">) {
  return request<HseManpower>(`/api/hse/manpower/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function deleteHseManpower(id: number) {
  return request<void>(`/api/hse/manpower/${id}`, { method: "DELETE" });
}

export interface PimsRecipient {
  id: number;
  name: string;
  phone: string;
  wantsWhatsApp: boolean;
  optedIn: boolean;
}

export interface PimsReminderEntry {
  employeeName: string;
  expiryDate: string;
  recipientName: string;
  remainingDays: number;
  scheduledDate: string;
  updatedAt?: string;
}

export type PimsHistoryStatus = "pending" | "successful" | "failed";

const reminderPath = "/api/hse/manpower/pims-reminders";

export function getPimsReminders() {
  return request<{ enabled: boolean; configured: boolean; recipients: PimsRecipient[] }>(reminderPath);
}

export function setPimsReminderPreference(enabled: boolean) {
  return request<void>(`${reminderPath}/settings`, { method: "PUT", body: JSON.stringify({ enabled }) });
}

export function savePimsRecipient(recipient: Omit<PimsRecipient, "id">, id?: number) {
  return request<PimsRecipient>(`${reminderPath}/recipients${id ? `/${id}` : ""}`, {
    method: id ? "PUT" : "POST",
    body: JSON.stringify(recipient),
  });
}

export function getPimsReminderHistory(status: PimsHistoryStatus, page: number) {
  return request<{ entries: PimsReminderEntry[]; hasMore: boolean }>(
    `${reminderPath}/history?status=${status}&page=${page}`,
  );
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
