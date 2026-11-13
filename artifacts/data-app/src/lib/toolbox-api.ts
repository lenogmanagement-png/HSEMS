import { hseFormRefNo, HSE_FORM_CODES } from "@/lib/hse-form-ref";
/**
 * Fetch client for HSE toolbox meetings.
 *
 * Two audiences share this file. Everything under `/api/hse/toolbox` needs a
 * staff session; the three `public*` calls at the bottom are what the QR
 * sign-in page uses and deliberately work with no session at all.
 */

import type { ManpowerType } from "@workspace/db/toolbox-categories";
export {
  MANPOWER_TYPE_LABELS,
  countToolboxCategories,
  type ManpowerType,
} from "@workspace/db/toolbox-categories";

export interface ToolboxAttendee {
  id: number;
  meetingId: number;
  name: string;
  nric: string;
  position: string | null;
  company: string | null;
  manpowerType: ManpowerType;
  registeredAt: string;
}

export interface ToolboxPhoto {
  id: number;
  meetingId: number;
  fileName: string;
  originalName: string;
  mimeType: string | null;
  fileSize: number | null;
  createdAt: string;
}

export interface ToolboxMeeting {
  id: number;
  meetingDate: string;
  meetingTime: string | null;
  location: string | null;
  subLocation: string | null;
  title: string | null;
  topics: string[];
  ledBy: string | null;
  wlWs: string | null;
  checklist: string[];
  otherTopics: string | null;
  attendanceToken: string;
  attendanceOpen: boolean;
  /** Overridden reference number; null means the derived one is used. */
  refNo: string | null;
  createdAt: string;
  updatedAt: string;
  attendees: ToolboxAttendee[];
  photos: ToolboxPhoto[];
}

export type NewToolboxMeeting = {
  meetingDate: string;
  meetingTime?: string | null;
  location?: string | null;
  subLocation?: string | null;
  title?: string | null;
  topics: string[];
  ledBy?: string | null;
  wlWs?: string | null;
  checklist?: string[];
  otherTopics?: string | null;
};

/**
 * A participant typed in rather than signed in. NRIC is optional — a paper
 * attendance sheet from before this system existed often only carries a name,
 * and the server fills the gap so the record can still be entered.
 */
export type ManualToolboxAttendee = {
  name: string;
  nric?: string | null;
  position?: string | null;
  company?: string | null;
  manpowerType?: ManpowerType;
};

export type ManualToolboxMeeting = NewToolboxMeeting & {
  attendees?: ManualToolboxAttendee[];
  /** Left closed unless asked otherwise — a past briefing has nobody left to scan. */
  attendanceOpen?: boolean;
};

class ToolboxApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    headers: init?.body ? { "content-type": "application/json" } : undefined,
    ...init,
  });
  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new ToolboxApiError(
      res.status,
      body?.error || `Request failed (${res.status})`,
    );
  }
  return body as T;
}

export const listToolboxMeetings = () =>
  request<ToolboxMeeting[]>("/api/hse/toolbox");

export const createToolboxMeeting = (input: NewToolboxMeeting) =>
  request<ToolboxMeeting>("/api/hse/toolbox", {
    method: "POST",
    body: JSON.stringify(input),
  });

export const updateToolboxMeeting = (
  id: number,
  input: Partial<NewToolboxMeeting> & { attendanceOpen?: boolean },
) =>
  request<ToolboxMeeting>(`/api/hse/toolbox/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });

/**
 * Record a briefing that already happened, participants and all.
 *
 * Server-side this sits behind requireHseSuperAdmin — typing names straight
 * into an attendance register bypasses the QR sign-in that normally produces
 * it, so the page hides the control for everyone else.
 */
export const createManualToolboxMeeting = (input: ManualToolboxMeeting) =>
  request<ToolboxMeeting>("/api/hse/toolbox/manual", {
    method: "POST",
    body: JSON.stringify(input),
  });

/** Add participants to an existing meeting. Also HSE super admin only. */
export const addToolboxAttendees = (
  meetingId: number,
  attendees: ManualToolboxAttendee[],
) =>
  request<ToolboxMeeting>(`/api/hse/toolbox/${meetingId}/attendees`, {
    method: "POST",
    body: JSON.stringify({ attendees }),
  });

export const deleteToolboxMeeting = (id: number) =>
  request<{ ok: true }>(`/api/hse/toolbox/${id}`, { method: "DELETE" });

export const deleteToolboxAttendee = (id: number) =>
  request<{ ok: true }>(`/api/hse/toolbox/attendees/${id}`, {
    method: "DELETE",
  });

export async function uploadToolboxPhotos(meetingId: number, files: File[]) {
  const form = new FormData();
  files.forEach((f) => form.append("files", f));
  // No content-type header — the browser sets the multipart boundary itself.
  const res = await fetch(`/api/hse/toolbox/${meetingId}/photos`, {
    method: "POST",
    credentials: "include",
    body: form,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ToolboxApiError(res.status, body?.error || "Upload failed");
  }
  return body as ToolboxPhoto[];
}

export const deleteToolboxPhoto = (id: number) =>
  request<{ ok: true }>(`/api/hse/toolbox/photos/${id}`, { method: "DELETE" });

export const toolboxPhotoUrl = (id: number) =>
  `/api/hse/toolbox/photos/${id}/file`;

/** What the form's Title cell prints when a meeting doesn't set one. */
export const DEFAULT_TOOLBOX_TITLE = "Daily Attendance Form / TBM";

/** "PCMSB Plant 1 - Workshop", or just the location when there is no sub. */
export function fullLocation(m: {
  location: string | null;
  subLocation?: string | null;
}): string {
  return [m.location, m.subLocation].filter(Boolean).join(" - ");
}

/**
 * The controlled-document reference for a meeting, e.g.
 * LENOG-ISO-HSE-F02-PCMSB_0007.
 *
 * Derived from the meeting id rather than stored. That makes it unique and
 * fixed for the life of the record with no extra column, no allocation race
 * between two people creating meetings at once, and — most importantly — no
 * way for it to change after a form has been printed and signed. Deleting a
 * meeting therefore leaves a gap in the sequence, which is the correct
 * behaviour: renumbering would repoint an already-issued reference at a
 * different briefing.
 */
/**
 * An HSE super admin can override this — the stored value always wins, so the
 * derived format is only the default.
 */
export const toolboxRefNo = (meeting: {
  id: number;
  meetingDate?: string | null;
  refNo?: string | null;
}) =>
  meeting.refNo?.trim() ||
  hseFormRefNo(HSE_FORM_CODES.toolbox, meeting.meetingDate, meeting.id);

/** Server-side this sits behind requireHseSuperAdmin. */
export function updateToolboxRefNo(id: number, refNo: string) {
  return request<ToolboxMeeting>(`/api/hse/toolbox/${id}/ref-no`, {
    method: "PATCH",
    body: JSON.stringify({ refNo }),
  });
}

/** The URL the QR code encodes — an absolute one, since it is scanned from a phone. */
export const attendanceUrl = (token: string) =>
  `${window.location.origin}/toolbox-attendance/${token}`;

/* ── Public, no session ─────────────────────────────────────────────────── */

export interface PublicToolboxMeeting {
  topics: string[];
  meetingDate: string;
  meetingTime: string | null;
  location: string | null;
  subLocation: string | null;
  ledBy: string | null;
  attendanceOpen: boolean;
}

export const getPublicToolboxMeeting = (token: string) =>
  request<PublicToolboxMeeting>(`/api/public/toolbox/${token}`);

export const submitToolboxAttendance = (
  token: string,
  input: {
    name: string;
    nric: string;
    position?: string;
    company?: string;
    manpowerType: ManpowerType;
  },
) =>
  request<{ ok: true; name: string }>(`/api/public/toolbox/${token}/attend`, {
    method: "POST",
    body: JSON.stringify(input),
  });

export { ToolboxApiError };
