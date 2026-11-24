import type {
  AttendanceImportPreview,
  TrainingAttendanceData,
  TrainingAttendeeInput,
  PublicTrainingAttendance,
} from "@workspace/db/hse-training";
export type AttendanceFilters = { status?: string; participantType?: string };
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    credentials: "include",
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok)
    throw new Error(body?.error || "Unable to process training attendance.");
  return body as T;
}
const base = (id: string) => `/hse/training/${id}/attendance`;
const params = (filters: AttendanceFilters) =>
  new URLSearchParams(
    Object.entries(filters).filter(([, value]) => !!value) as [
      string,
      string,
    ][],
  ).toString();
export const trainingAttendanceApi = {
  previewImport: async (id: string, file: File) => {
    const body = new FormData();
    body.append("file", file);
    const res = await fetch(`/api${base(id)}/import/preview`, {
      method: "POST",
      credentials: "include",
      body,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Unable to preview attendance.");
    return data as AttendanceImportPreview;
  },
  confirmImport: async (id: string, file: File, proof: string) => {
    const body = new FormData();
    body.append("file", file);
    body.append("proof", proof);
    const res = await fetch(`/api${base(id)}/import/confirm`, {
      method: "POST",
      credentials: "include",
      body,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Unable to import attendance.");
    return data as { imported: number; duplicates: number; invalid: number };
  },
  list: (id: string, filters: AttendanceFilters = {}) =>
    request<TrainingAttendanceData>(`${base(id)}?${params(filters)}`),
  generate: (id: string) =>
    request<{ attendanceUrl: string }>(`${base(id)}/qr`, {
      method: "POST",
      body: "{}",
    }),
  open: (id: string, attendanceOpen: boolean) =>
    request(`${base(id)}/registration`, {
      method: "PATCH",
      body: JSON.stringify({ attendanceOpen }),
    }),
  add: (id: string, participant: TrainingAttendeeInput, status: string) =>
    request(base(id), {
      method: "POST",
      body: JSON.stringify({ participant, status }),
    }),
  status: (
    id: string,
    attendanceId: string,
    status: string,
    expectedStatus: string,
  ) =>
    request(`${base(id)}/${attendanceId}`, {
      method: "PATCH",
      body: JSON.stringify({ status, expectedStatus }),
    }),
  participantType: (
    id: string,
    attendanceId: string,
    participantType: string,
    expectedParticipantType: string,
  ) =>
    request(`${base(id)}/${attendanceId}/participant-type`, {
      method: "PATCH",
      body: JSON.stringify({ participantType, expectedParticipantType }),
    }),
  matches: (id: string, attendanceId: string) =>
    request<{ id: number; name: string; position: string }[]>(
      `${base(id)}/${attendanceId}/manpower-matches`,
    ),
  link: (id: string, attendanceId: string, manpowerId: number | null) =>
    request(`${base(id)}/${attendanceId}/manpower`, {
      method: "PATCH",
      body: JSON.stringify({ manpowerId }),
    }),
  export: async (id: string, filename: string, filters: AttendanceFilters) => {
    const res = await fetch(`/api${base(id)}/export?${params(filters)}`, {
      credentials: "include",
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.error || "Unable to export attendance.");
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  publicInfo: (token: string) =>
    request<PublicTrainingAttendance>(
      `/public/training/${encodeURIComponent(token)}`,
    ),
  submit: (token: string, input: TrainingAttendeeInput) =>
    request<{ ok: true }>(
      `/public/training/${encodeURIComponent(token)}/attend`,
      { method: "POST", body: JSON.stringify(input) },
    ),
};
