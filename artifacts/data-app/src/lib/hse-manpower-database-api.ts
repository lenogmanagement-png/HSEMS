import { HseApiError, type HseManpower, type InsertHseManpower } from "./hse-api";

/**
 * Manpower Database — the HSE Admin sub-module that mirrors Manpower Plant
 * Entry Monitoring over its own records. Same record shape as
 * `hse-api.ts`'s manpower endpoints, a different table behind it, and no
 * dashboard reads it.
 */
export type HseManpowerDatabase = HseManpower;
export type InsertHseManpowerDatabase = InsertHseManpower;

const BASE = "/api/hse/manpower-database";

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

/** Active records by default; pass `true` for the archived list instead. */
export function listHseManpowerDatabase(archived = false) {
  return request<HseManpowerDatabase[]>(`${BASE}${archived ? "?archived=1" : ""}`);
}

export function archiveHseManpowerDatabase(id: number) {
  return request<HseManpowerDatabase>(`${BASE}/${id}/archive`, { method: "POST" });
}

export function unarchiveHseManpowerDatabase(id: number) {
  return request<HseManpowerDatabase>(`${BASE}/${id}/unarchive`, { method: "POST" });
}

export function createHseManpowerDatabase(input: InsertHseManpowerDatabase) {
  return request<HseManpowerDatabase>(BASE, { method: "POST", body: JSON.stringify(input) });
}

export function updateHseManpowerDatabase(id: number, input: Partial<InsertHseManpowerDatabase>) {
  return request<HseManpowerDatabase>(`${BASE}/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function deleteHseManpowerDatabase(id: number) {
  return request<void>(`${BASE}/${id}`, { method: "DELETE" });
}
