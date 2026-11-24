import { z } from "zod/v4";
import { TRAINING_CATEGORIES, normalizeTrainingIdentity } from "./hse-training";

export const ANALYTICS_STATUSES = [
  "Completed",
  "Scheduled",
  "Planned",
  "Cancelled",
  "Overdue",
] as const;
export const analyticsFiltersSchema = z
  .object({
    year: z.coerce.number().int().min(1900).max(2199),
    month: z.coerce.number().int().min(1).max(12).optional(),
    category: z.enum(TRAINING_CATEGORIES).optional(),
    project: z.string().max(4000).optional(),
    status: z.enum(ANALYTICS_STATUSES).optional(),
  })
  .strict();
export type AnalyticsFilters = {
  year: number;
  month?: number;
  category?: string;
  project?: string;
  status?: string;
};
export type AnalyticsSession = {
  id: string;
  referenceNo: string;
  title: string;
  category: string;
  trainingDate: string;
  startTime: string;
  endTime: string;
  projectDepartment: string;
  status: string;
  plannedParticipants: number | null;
  archivedAt: unknown;
};
export type AnalyticsAttendance = {
  id: string;
  sessionId: string;
  identification: string;
  status: string;
  source: string;
  updatedAt: Date | string;
  // Optional future actual-duration source. The current attendance schema does not collect it.
  attendedMinutes?: number | null;
};
export function sessionHours(
  s: Pick<AnalyticsSession, "startTime" | "endTime">,
): number | null {
  const minutes = (v: string) => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return null;
    const [h, m] = v.split(":").map(Number);
    return h * 60 + m;
  };
  const start = minutes(s.startTime),
    end = minutes(s.endTime);
  return start === null || end === null || end <= start
    ? null
    : (end - start) / 60;
}
export function analyticsStatus(s: AnalyticsSession, today: string) {
  return ["Planned", "Scheduled"].includes(s.status) && s.trainingDate < today
    ? "Overdue"
    : s.status;
}
const round = (n: number) => Math.round(n * 10000) / 10000;
export function buildTrainingAnalytics(
  sessions: AnalyticsSession[],
  attendance: AnalyticsAttendance[],
  filters: AnalyticsFilters,
  today = new Date().toISOString().slice(0, 10),
) {
  const active = sessions.filter((s) => !s.archivedAt);
  const selected = active.filter(
    (s) =>
      Number(s.trainingDate.slice(0, 4)) === filters.year &&
      (!filters.month ||
        Number(s.trainingDate.slice(5, 7)) === filters.month) &&
      (!filters.category || s.category === filters.category) &&
      (filters.project === undefined ||
        s.projectDepartment === filters.project) &&
      (!filters.status || analyticsStatus(s, today) === filters.status),
  );
  const ids = new Set(
    selected.filter((s) => s.status !== "Cancelled").map((s) => s.id),
  );
  // Choose latest status before filtering Present so an older Present cannot revive an Absent record.
  const dedup = new Map<string, AnalyticsAttendance>();
  for (const a of attendance) {
    if (!ids.has(a.sessionId)) continue;
    const identity = normalizeTrainingIdentity(a.identification || "");
    const key = `${a.sessionId}:${identity || `row:${a.id}`}`;
    const previous = dedup.get(key);
    if (
      !previous ||
      String(
        a.updatedAt instanceof Date ? a.updatedAt.toISOString() : a.updatedAt,
      ) >
        String(
          previous.updatedAt instanceof Date
            ? previous.updatedAt.toISOString()
            : previous.updatedAt,
        )
    )
      dedup.set(key, a);
  }
  const confirmed = [...dedup.values()].filter((a) => a.status === "Present");
  const confirmedBySession = new Map<string, AnalyticsAttendance[]>();
  for (const row of confirmed) {
    const rows = confirmedBySession.get(row.sessionId) || [];
    rows.push(row);
    confirmedBySession.set(row.sessionId, rows);
  }
  const reliable = confirmed
    .map((a) => normalizeTrainingIdentity(a.identification || ""))
    .filter((id) => /^[A-Z0-9]{4,30}$/.test(id));
  const completed = selected.filter((s) => s.status === "Completed");
  const durations = completed.map(sessionHours);
  const sessionsWithAttendance = new Set(
    [...dedup.values()].map((a) => a.sessionId),
  );
  const missingCompletedAttendance = completed.some(
    (s) => !sessionsWithAttendance.has(s.id),
  );
  const manHours = missingCompletedAttendance
    ? null
    : confirmed.length === 0
      ? 0
      : confirmed.every(
            (a) =>
              typeof a.attendedMinutes === "number" &&
              Number.isFinite(a.attendedMinutes) &&
              a.attendedMinutes >= 0,
          )
        ? round(confirmed.reduce((sum, a) => sum + a.attendedMinutes! / 60, 0))
        : null;
  const records = selected.map((s) => ({
    id: s.id,
    reference: s.referenceNo,
    title: s.title,
    date: s.trainingDate,
    category: s.category,
    project: s.projectDepartment || "Unassigned",
    status: analyticsStatus(s, today),
    plannedParticipants: s.plannedParticipants,
    confirmedAttendances: (confirmedBySession.get(s.id) || []).length,
    trainingHours: s.status === "Completed" ? sessionHours(s) : null,
    manHours: (() => {
      const rows = confirmedBySession.get(s.id) || [];
      return s.status === "Completed" && !sessionsWithAttendance.has(s.id)
        ? null
        : !rows.length
          ? 0
          : rows.every(
                (a) =>
                  typeof a.attendedMinutes === "number" &&
                  Number.isFinite(a.attendedMinutes) &&
                  a.attendedMinutes >= 0,
              )
            ? round(rows.reduce((n, a) => n + a.attendedMinutes! / 60, 0))
            : null;
    })(),
  }));
  return {
    filters,
    asOf: today,
    projects: [...new Set(active.map((s) => s.projectDepartment))].sort(),
    kpis: {
      total: selected.length,
      completed: completed.length,
      upcoming: selected.filter(
        (s) =>
          ["Scheduled", "Planned"].includes(s.status) &&
          s.trainingDate >= today,
      ).length,
      cancelled: selected.filter((s) => s.status === "Cancelled").length,
      totalAttendances: confirmed.length,
      uniqueParticipants:
        reliable.length === confirmed.length ? new Set(reliable).size : null,
      trainingHours: durations.some((h) => h === null)
        ? null
        : round(durations.reduce<number>((n, h) => n + (h || 0), 0)),
      manHours,
      completionRate: selected.length
        ? round((completed.length / selected.length) * 100)
        : null,
    },
    quality: {
      missingSessionDurations: durations.filter((h) => h === null).length,
      missingAttendedDurations: confirmed.filter(
        (a) => a.attendedMinutes == null,
      ).length,
      unreliableIdentities: confirmed.length - reliable.length,
      sessionsWithoutAttendanceRecords: selected.filter(
        (s) => s.status !== "Cancelled" && !sessionsWithAttendance.has(s.id),
      ).length,
      qrAttendances: confirmed.filter((a) => a.source === "QR").length,
      importedAttendances: confirmed.filter((a) => a.source === "Import").length,
      manualAttendances: confirmed.filter((a) => a.source === "Manual").length,
    },
    monthly: Array.from({ length: 12 }, (_, i) => {
      const monthRecords = records.filter(
        (s) => Number(s.date.slice(5, 7)) === i + 1,
      );
      return {
        month: new Date(Date.UTC(2000, i, 1)).toLocaleString("en", {
          month: "short",
          timeZone: "UTC",
        }),
        planned: monthRecords.length,
        completed: monthRecords.filter((s) => s.status === "Completed").length,
        attendances: monthRecords.reduce(
          (n, s) => n + s.confirmedAttendances,
          0,
        ),
        trainingHours: monthRecords.some(
          (s) => s.status === "Completed" && s.trainingHours === null,
        )
          ? null
          : round(monthRecords.reduce((n, s) => n + (s.trainingHours || 0), 0)),
        manHours: monthRecords.some((s) => s.manHours === null)
          ? null
          : round(monthRecords.reduce((n, s) => n + (s.manHours || 0), 0)),
      };
    }),
    categories: TRAINING_CATEGORIES.map((name) => ({
      name,
      sessions: records.filter((s) => s.category === name).length,
    })),
    projectsBreakdown: [...new Set(records.map((s) => s.project))]
      .sort()
      .map((name) => ({
        name,
        sessions: records.filter((s) => s.project === name).length,
        attendances: records
          .filter((s) => s.project === name)
          .reduce((n, s) => n + s.confirmedAttendances, 0),
      })),
    statuses: ANALYTICS_STATUSES.map((name) => ({
      name,
      sessions: records.filter((s) => s.status === name).length,
    })),
    topics: [
      ...new Set(completed.map((s) => s.title.trim().toLocaleLowerCase())),
    ]
      .map((key) => ({
        name: completed.find((s) => s.title.trim().toLocaleLowerCase() === key)!
          .title,
        sessions: completed.filter(
          (s) => s.title.trim().toLocaleLowerCase() === key,
        ).length,
      }))
      .sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name))
      .slice(0, 10),
    records: records.sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference),
    ),
  };
}
export type TrainingAnalytics = ReturnType<typeof buildTrainingAnalytics>;
