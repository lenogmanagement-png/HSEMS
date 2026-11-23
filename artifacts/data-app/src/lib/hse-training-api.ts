import type {
  TrainingFilters,
  TrainingInput,
  TrainingSession,
  TrainingSummary,
} from "@workspace/db/hse-training";
export * from "@workspace/db/hse-training";
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/hse/training${path}`, {
    credentials: "include",
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      body?.error || `Training request failed (${response.status})`,
    );
  return body as T;
}
export function trainingQuery(filters: TrainingFilters) {
  return new URLSearchParams(
    Object.entries(filters).filter(([, value]) => !!value) as [
      string,
      string,
    ][],
  ).toString();
}
export const trainingApi = {
  permissions: () =>
    request<{ canWrite: boolean; canArchive: boolean }>("/permissions"),
  list: (filters: TrainingFilters, calendar = false) =>
    request<TrainingSession[]>(
      `${calendar ? "/calendar" : ""}?${trainingQuery(filters)}`,
    ),
  summary: (filters: TrainingFilters) =>
    request<TrainingSummary>(`/statistics?${trainingQuery(filters)}`),
  get: (id: string) => request<TrainingSession>(`/${id}`),
  save: (input: TrainingInput, existing?: TrainingSession) =>
    request<TrainingSession>(existing ? `/${existing.id}` : "", {
      method: existing ? "PATCH" : "POST",
      body: JSON.stringify({
        ...input,
        ...(existing ? { version: existing.version } : {}),
      }),
    }),
  status: (record: TrainingSession, status: string) =>
    request<TrainingSession>(`/${record.id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ version: record.version, status }),
    }),
  archive: (record: TrainingSession, confirmation: string) =>
    request<TrainingSession>(`/${record.id}/archive`, {
      method: "PATCH",
      body: JSON.stringify({
        version: record.version,
        archived: !record.archivedAt,
        confirmation,
      }),
    }),
};
