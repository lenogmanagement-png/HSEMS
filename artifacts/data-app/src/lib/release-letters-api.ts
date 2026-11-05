export const RELEASE_STATUSES = ["Draft", "Pending Approval", "Approved", "Issued", "Voided"] as const;
export type ReleaseStatus = typeof RELEASE_STATUSES[number];
export type ReleasePerson = { sourceId: number | null; fullName: string; icNumber: string; position: string };
export type ReleaseInput = { approverRecordId?: number | null; approverId?: number | null; runningNumber: string; approverName: string; approverPosition: string; letterDate: string; effectiveDate: string; effectivePeriodDays: number; manpower: ReleasePerson[] };
export type ReleaseDocument = ReleaseInput & { approvalSignatureConfigured?: boolean; validityExpiry: string; template: 1 | 2 };
export type ReleaseAudit = { id: number; actor_id: number; actor_name: string; event: string; details: Record<string, unknown>; created_at: string };
export type ReleaseRevision = { id: number; revision: number; sha256: string; original_sha256: string; authorization_reference: string; reason: string; signatory_name: string; signatory_position: string; created_by: number; created_at: string };
export type ReleaseLetter = { approval?: { superAdminOverride?: boolean; userId: number; allowed: boolean; reason: string | null }; signatureAuthorizationRecordedAtIssue?: boolean; originalPdfSha256?: string | null; revisions?: ReleaseRevision[]; id: number; version: number; status: ReleaseStatus; reference: string | null; document: ReleaseDocument; created_by: number; submitted_by?: number; approved_by: number | null; approved_at: string | null; issued_at: string | null; void_reason: string | null; created_at: string; updated_at: string; templateVersion: string | null; hasIssuedPdf: boolean; audit?: ReleaseAudit[] };
export type ReleaseApprover = { id: number; code: string; name: string; position: string; userId: number | null; active: boolean; version: number; linkedAccount?: { id: number; name: string; status: string; portal_linked: boolean } | null; pendingClaims?: { requestId: string; userId: number; name: string }[] };
export type ReleaseConfig = { revisionsReady?: boolean; revisionConverterError?: string | null; signatures?: { ready: boolean; errors: string[] }; deletionReady: boolean; approversReady: boolean; approvers: ReleaseApprover[]; ready: boolean; databaseReady: boolean; requiresRunningNumber?: boolean; blockers: string[]; referencePrefix?: string; sequenceMode?: string; permissions: { read: boolean; write: boolean; delete: boolean; approve: boolean; administer: boolean }; effectivePeriodConvention: string };
const base = "/api/hse/release-letters";
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(base + path, { credentials: "include", cache: "no-store", ...init, headers: { "content-type": "application/json", ...init?.headers } });
  const body = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
  if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
  if (!body) throw new Error("The Release Letter API did not return JSON. Check this environment's API routing.");
  return body as T;
}
export const getReleaseConfig = () => request<ReleaseConfig>("/config");
export const listReleaseLetters = (search: string, status: string, page: number) => request<{ letters: ReleaseLetter[]; total: number; pageSize: number }>(`?${new URLSearchParams({ search, status, page: String(page) })}`);
export const getReleaseLetter = (id: number) => request<ReleaseLetter>(`/${id}`);
export const searchReleaseManpower = (search: string) => request<(Omit<ReleasePerson, "sourceId"> & { id: number })[]>(`/manpower?${new URLSearchParams({ search })}`);
export const saveReleaseLetter = (document: ReleaseInput, letter?: ReleaseLetter | null) => request<ReleaseLetter>(letter ? `/${letter.id}` : "", { method: letter ? "PATCH" : "POST", body: JSON.stringify(letter ? { document, version: letter.version } : document) });
export const changeReleaseStatus = (letter: ReleaseLetter, action: "submit" | "approve" | "issue" | "return" | "void", reason?: string, signatureAuthorization?: { reference: string; confirmed: true }, documentSignatoryId?: number) => request<ReleaseLetter>(`/${letter.id}/transition`, { method: "POST", body: JSON.stringify({ action, version: letter.version, reason, signatureAuthorization, documentSignatoryId, superAdminOverrideConfirmed: action === "approve" && letter.approval?.superAdminOverride ? true : undefined }) });
export async function releasePdf(id: number, purpose: "preview" | "download" | "print", revision?: number) {
  const response = await fetch(`${base}/${id}/pdf?purpose=${purpose}${revision != null ? `&revision=${revision}` : ""}`, { credentials: "include", cache: "no-store" });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || "The letter PDF could not be generated.");
  }
  if (!response.headers.get("content-type")?.includes("application/pdf")) throw new Error("The server did not return a PDF.");
  return response.blob();
}
export function releaseExpiry(date: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(days) || days < 1 || days > 3650) return "";
  const value = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(value.getTime())) return "";
  value.setUTCDate(value.getUTCDate() + days - 1);
  return value.toISOString().slice(0, 10);
}

export async function previewReleasePdf(document: ReleaseInput) {
  const response = await fetch(`${base}/preview`, { method: "POST", credentials: "include", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(document) });
  if (!response.ok) { const error = await response.json().catch(() => null); throw new Error(error?.error || "Draft preview failed."); }
  if (!response.headers.get("content-type")?.includes("application/pdf")) throw new Error("The server did not return a PDF.");
  return response.blob();
}

export const getReleaseApprovers = () => request<ReleaseApprover[]>("/approvers");
export const updateReleaseApprover = (approver: ReleaseApprover) => request<ReleaseApprover[]>(`/approvers/${approver.id}`, { method: "PATCH", body: JSON.stringify({ name: approver.name, position: approver.position, active: approver.active, version: approver.version }) });

export const deleteReleaseLetter = (letter: ReleaseLetter) => request<{ id: number; deleted: boolean }>(`/${letter.id}`, { method: "DELETE", body: JSON.stringify({ version: letter.version }) });

export const generateSignedRevision = (letter: ReleaseLetter, reason: string, signatureAuthorization: { reference: string; confirmed: true }) => request<{ id: number; revision: number; sha256: string; created_at: string }>(`/${letter.id}/signed-revisions`, { method: "POST", body: JSON.stringify({ version: letter.version, expectedRevision: letter.revisions?.at(-1)?.revision ?? 0, reason, signatureAuthorization }) });

export type AccountInvitation = { approverName: string; userId: number; userName: string; claimed: boolean };
export const linkReleaseAccount = (id: number, value: { action: "self" | "unlink" | "confirm"; version: number; expectedUserId?: number; requestId?: string }) => request<ReleaseApprover[]>(`/approvers/${id}/account`, { method: "POST", body: JSON.stringify(value) });
export const inviteReleaseAccount = (approver: ReleaseApprover) => request<{ token: string }>(`/approvers/${approver.id}/invitations`, { method: "POST", body: JSON.stringify({ version: approver.version }) });
export const getAccountInvitation = (token: string) => request<AccountInvitation>(`/account-invitations/${token}`);
export const claimAccountInvitation = (token: string, expectedUserId: number) => request<AccountInvitation>(`/account-invitations/${token}`, { method: "POST", body: JSON.stringify({ expectedUserId }) });
