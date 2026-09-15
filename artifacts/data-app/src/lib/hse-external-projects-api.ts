import {
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  type ProjectStatus,
} from "@/lib/safe-manhours-api";

export { PROJECT_STATUSES, PROJECT_STATUS_LABELS, type ProjectStatus };

/**
 * External Project Register — HSE's own projects, the ones with no Contract
 * Management record. Inside HSE they stand in for a master contract: the Safe
 * Manhours grid lists them alongside contracts and Manpower Entry Monitoring
 * offers them in its contract picker.
 *
 * Hand-written client rather than generated: this endpoint is not in
 * `openapi.yaml`, like every HSE module.
 */
export interface ExternalProject {
  id: number;
  /** Project Description — what the register and the grid call the project. */
  name: string | null;
  plant: string | null;
  client: string | null;
  /** The client's reference for the project; its CTR-number equivalent. */
  projectReference: string | null;
  contractStartDate: string | null;
  contractEndDate: string | null;
  projectStatus: ProjectStatus;
  location: string | null;
  subLocation: string | null;
  remark: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExternalProjectInput {
  name: string;
  plant: string;
  client: string;
  projectReference: string;
  contractStartDate: string;
  contractEndDate: string;
  projectStatus?: ProjectStatus;
  remark?: string | null;
}

class ExternalProjectApiError extends Error {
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
    throw new ExternalProjectApiError(
      res.status,
      body?.error || `Request failed (${res.status})`,
    );
  }
  return body as T;
}

export function listExternalProjects() {
  return request<ExternalProject[]>("/api/hse/external-projects");
}

/** HSE super admins only — the server refuses anyone else. */
export function createExternalProject(input: ExternalProjectInput) {
  return request<ExternalProject>("/api/hse/external-projects", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateExternalProject(
  id: number,
  input: Partial<ExternalProjectInput>,
) {
  return request<ExternalProject>(`/api/hse/external-projects/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/** Refused with 409 while manhours are recorded against the project. */
export function deleteExternalProject(id: number) {
  return request<{ ok: true }>(`/api/hse/external-projects/${id}`, {
    method: "DELETE",
  });
}

export { ExternalProjectApiError };

/**
 * The same test Safe Manhours applies to a contract, on the register's own
 * term: still running unless it was stopped, or its end date has passed.
 */
export function isExternalProjectActive(p: ExternalProject): boolean {
  if (p.projectStatus === "cancelled" || p.projectStatus === "completed")
    return false;
  if (!p.contractEndDate) return true;
  return new Date(p.contractEndDate) >= new Date(new Date().toDateString());
}

/**
 * What Manpower Entry Monitoring stores for a project, and what the grid and
 * the roster look it back up by. The reference is required at registration, so
 * the id fallback only covers rows registered before it was.
 */
export function externalProjectValue(p: ExternalProject): string {
  return p.projectReference?.trim() || `EXT-${p.id}`;
}
