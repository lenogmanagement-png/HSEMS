import type { HseWeeklyActivity } from "./hse-weekly-activities-api";
import type { ToolboxMeeting } from "./toolbox-api";
import type { InspectionRecord } from "./inspection-api";
import type { HseAwarenessProgram } from "./hse-awareness-api";

/**
 * Whether a planned activity actually happened, and whether it is finished.
 *
 * Matched by date against each module's own records rather than by anyone
 * ticking the schedule off, so a calendar reflects what was really recorded.
 * Red is only used once the day is over: an activity planned for today that
 * has not happened yet is pending, not missed.
 *
 * Shared by the Monthly Activity Schedule page and the HSE dashboard's
 * planning calendar so the two can never disagree about a day.
 */
export type ActivityState = "done" | "pending" | "missed" | "none";

export interface ActivitySources {
  toolboxMeetings?: ToolboxMeeting[];
  inspections?: InspectionRecord[];
  awarenessPrograms?: HseAwarenessProgram[];
  /** Today as YYYY-MM-DD — passed in so a caller can render a fixed day. */
  todayKey: string;
}

export function activityState(
  a: HseWeeklyActivity,
  { toolboxMeetings, inspections, awarenessPrograms, todayKey }: ActivitySources,
): ActivityState {
  const type = a.activityType ?? "other";
  // "Others" is free text with no module behind it — there is nothing to
  // detect, so it stays neutral rather than being reported as missed.
  if (type === "other") return "none";

  const overdue = a.activityDate < todayKey;

  // A meeting is recorded nowhere but the schedule, so its state is whatever
  // an HSE super admin has said it is. Until somebody says, it behaves like
  // every other type: pending while the day is ahead, missed once it is past.
  if (type === "meeting") {
    return a.manualStatus ?? (overdue ? "missed" : "pending");
  }

  if (type === "toolbox") {
    const onDay = (toolboxMeetings ?? []).filter(
      (m) => m.meetingDate === a.activityDate,
    );
    // A meeting held but left with attendance open counts the same as no
    // meeting at all — neither is a finished activity.
    if (onDay.some((m) => !m.attendanceOpen)) return "done";
    return overdue ? "missed" : "pending";
  }

  if (type === "awareness") {
    // A program counts as done once it is Completed — its own status is the
    // module's statement that the work finished, the same role attendance
    // being closed plays for a toolbox meeting.
    const onDay = (awarenessPrograms ?? []).filter(
      (p) => p.programDate === a.activityDate,
    );
    if (onDay.some((p) => p.programStatus === "Completed")) return "done";
    return overdue ? "missed" : "pending";
  }

  const onDay = (inspections ?? []).filter(
    (i) => i.inspectionDate === a.activityDate,
  );
  if (onDay.some((i) => i.caseStatus === "closed" || i.caseClosedAt)) return "done";
  return overdue ? "missed" : "pending";
}

// Colour says what kind of activity it is, so completion moves to a dot on
// the chip. Two independent facts, two independent channels — an inspection
// stays purple whether it is done or missed.
export const STATE_DOT: Record<ActivityState, string> = {
  done: "bg-emerald-500",
  missed: "bg-red-500",
  pending: "bg-amber-500",
  none: "bg-transparent",
};

export const STATE_LABELS: Record<ActivityState, string> = {
  done: "done and closed",
  missed: "not recorded or not closed",
  pending: "not done yet",
  none: "",
};

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Month grid cells, `null` for the blanks before the 1st. */
export function buildCalendarCells(year: number, month: number): (Date | null)[] {
  const firstDay = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const leadingBlanks = firstDay.getDay();
  const cells: (Date | null)[] = Array(leadingBlanks).fill(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(year, month, d));
  return cells;
}

/**
 * Local YYYY-MM-DD. Deliberately not `toISOString().slice(0,10)`, which
 * shifts the date by a day for anyone east of UTC — the schedule stores plain
 * dates, so "today" must be read in the reader's own timezone.
 */
export function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
