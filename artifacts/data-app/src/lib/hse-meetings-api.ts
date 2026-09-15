import { HSE_FORM_CODES, hseFormRefNo } from "@/lib/hse-form-ref";

export const ATTENDANCE_STATUSES = [
  { value: "present", label: "Present" },
  { value: "late", label: "Late" },
  { value: "absent", label: "Absent" },
];
export const ATTENDANCE_LABEL: Record<string, string> = Object.fromEntries(
  ATTENDANCE_STATUSES.map((s) => [s.value, s.label]),
);

/** Anyone who can be picked as an attendee or an assignee. */
export interface MeetingPerson {
  id: number;
  name: string;
  position: string | null;
  department: string | null;
}

export interface MeetingAttendance {
  id: number;
  meetingId: number;
  userId: number | null;
  name: string;
  position: string | null;
  attendanceStatus: string;
}

export interface ParkingLotItem {
  id: number;
  meetingId: number;
  /** Short label. Null on items raised before the field existed. */
  title: string | null;
  /** The detail — what was discussed and decided. */
  description: string;
  assigneeUserId: number | null;
  /** A typed assignee, for people with no account here. */
  assigneeName: string | null;
  assignedBy: string | null;
  priority: string;
  dueDate: string | null;
  discussed: boolean;
  /** Set once the meeting is closed and the item becomes an action item. */
  promotedActionItemId: number | null;
}

export interface HseMeeting {
  id: number;
  meetingDate: string;
  meetingTime: string | null;
  title: string | null;
  location: string | null;
  /** Overridden report reference number; null means the derived one. */
  refNo: string | null;
  status: "open" | "closed";
  closedAt: string | null;
  createdAt: string;
  attendance: MeetingAttendance[];
  items: ParkingLotItem[];
}

class MeetingApiError extends Error {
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
    throw new MeetingApiError(res.status, body?.error || `Request failed (${res.status})`);
  }
  return body as T;
}

export function listMeetingPeople() {
  return request<MeetingPerson[]>("/api/hse/meetings/people");
}

export function listMeetings() {
  return request<HseMeeting[]>("/api/hse/meetings");
}

export function createMeeting(input: {
  meetingDate: string;
  meetingTime?: string | null;
  title?: string | null;
  location?: string | null;
}) {
  return request<HseMeeting>("/api/hse/meetings", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Edits the meeting's own details. Allowed on a closed meeting too. */
export function updateMeeting(
  meetingId: number,
  input: Partial<{
    meetingDate: string;
    meetingTime: string | null;
    title: string | null;
    location: string | null;
  }>,
) {
  return request<HseMeeting>(`/api/hse/meetings/${meetingId}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/**
 * Removes the meeting, its attendance and its parking lot. HSE super admins
 * only, and the server refuses with 409 once the meeting has produced action
 * items in the master list.
 */
export function deleteMeeting(meetingId: number) {
  return request<{ ok: true }>(`/api/hse/meetings/${meetingId}`, {
    method: "DELETE",
  });
}

/** Server-side this sits behind requireHseSuperAdmin. */
export function updateMeetingRefNo(meetingId: number, refNo: string) {
  return request<HseMeeting>(`/api/hse/meetings/${meetingId}/ref-no`, {
    method: "PATCH",
    body: JSON.stringify({ refNo }),
  });
}

/** Replaces the whole attendance list — it is edited as a table. */
export function saveAttendance(
  meetingId: number,
  attendance: {
    userId?: number | null;
    name: string;
    position?: string | null;
    attendanceStatus: string;
  }[],
) {
  return request<MeetingAttendance[]>(`/api/hse/meetings/${meetingId}/attendance`, {
    method: "PUT",
    body: JSON.stringify({ attendance }),
  });
}

export function addParkingLotItem(
  meetingId: number,
  input: {
    title?: string | null;
    description: string;
    assigneeUserId?: number | null;
    assigneeName?: string | null;
    assignedBy?: string | null;
    priority: string;
    dueDate?: string | null;
    discussed?: boolean;
  },
) {
  return request<ParkingLotItem>(`/api/hse/meetings/${meetingId}/items`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateParkingLotItem(
  itemId: number,
  input: Partial<{
    title: string | null;
    description: string;
    assigneeUserId: number | null;
    assigneeName: string | null;
    assignedBy: string | null;
    priority: string;
    dueDate: string | null;
    discussed: boolean;
  }>,
) {
  return request<ParkingLotItem>(`/api/hse/meetings/items/${itemId}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function deleteParkingLotItem(itemId: number) {
  return request<void>(`/api/hse/meetings/items/${itemId}`, { method: "DELETE" });
}

/** Promotes every discussed item into the master list and closes the meeting. */
export function closeMeeting(meetingId: number) {
  return request<HseMeeting & { promoted: number }>(
    `/api/hse/meetings/${meetingId}/close`,
    { method: "POST" },
  );
}

export { MeetingApiError };

/**
 * The meeting report's reference number.
 *
 * One meeting produces one report, so the meeting's own number is the
 * report's — derived from the meeting date and id in the same format every
 * other controlled HSE form uses, unless an HSE super admin has overridden it.
 */
export const meetingRefNo = (meeting: {
  id: number;
  meetingDate?: string | null;
  refNo?: string | null;
}) =>
  meeting.refNo?.trim() ||
  hseFormRefNo(HSE_FORM_CODES.meeting, meeting.meetingDate, meeting.id);
