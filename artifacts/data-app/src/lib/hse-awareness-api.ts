/** Mirrors AWARENESS_DOCUMENT_STATUSES in the schema. */
export const AWARENESS_DOCUMENT_STATUSES = [
  "Pending",
  "Submitted",
  "Approved",
];
export type AwarenessDocumentStatus =
  (typeof AWARENESS_DOCUMENT_STATUSES)[number];

/** Mirrors AWARENESS_PROGRAM_STATUSES in the schema. */
export const AWARENESS_PROGRAM_STATUSES = [
  "Preparation",
  "Ongoing",
  "Pending Proposal",
  "Pending Program Closure Report",
  "Completed",
];
export type AwarenessProgramStatus =
  (typeof AWARENESS_PROGRAM_STATUSES)[number];

export interface HseAwarenessProgram {
  id: number;
  programDate: string;
  programTime: string | null;
  location: string | null;
  subLocation: string | null;
  programTitle: string;
  /** numeric comes back as a string from Postgres. */
  budgetValue: string | null;
  targetParticipants: number | null;
  pic: string | null;
  proposalStatus: AwarenessDocumentStatus;
  closureReportStatus: AwarenessDocumentStatus;
  programStatus: AwarenessProgramStatus;
  remark: string | null;
  createdAt: string;
  updatedAt: string;
}

export type InsertHseAwarenessProgram = Omit<
  HseAwarenessProgram,
  "id" | "budgetValue" | "createdAt" | "updatedAt"
> & { budgetValue: number | null };

class AwarenessApiError extends Error {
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
    throw new AwarenessApiError(
      res.status,
      body?.error || `Request failed (${res.status})`,
    );
  }
  return body as T;
}

export function listAwarenessPrograms() {
  return request<HseAwarenessProgram[]>("/api/hse/awareness-programs");
}

export function createAwarenessProgram(input: InsertHseAwarenessProgram) {
  return request<HseAwarenessProgram>("/api/hse/awareness-programs", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateAwarenessProgram(
  id: number,
  input: Partial<InsertHseAwarenessProgram>,
) {
  return request<HseAwarenessProgram>(`/api/hse/awareness-programs/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/** Server-side this sits behind requireHseSuperAdmin. */
export function deleteAwarenessProgram(id: number) {
  return request<{ ok: true }>(`/api/hse/awareness-programs/${id}`, {
    method: "DELETE",
  });
}

export { AwarenessApiError };

/** Budget formatted for display; null budgets read as a dash, not RM 0.00. */
export function formatBudget(value: string | null): string {
  if (value == null || value === "") return "—";
  const n = Number(value);
  if (Number.isNaN(n)) return "—";
  return `RM ${n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
