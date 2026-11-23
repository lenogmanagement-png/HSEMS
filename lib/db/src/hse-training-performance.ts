import { z } from "zod/v4";
import { sessionHours, type AnalyticsSession } from "./hse-training-analytics";
import { TRAINING_CATEGORIES } from "./hse-training";

export const trainingPerformanceFiltersSchema = z
  .object({
    year: z.coerce.number().int().min(1900).max(2199),
    month: z.coerce.number().int().min(1).max(12).optional(),
    category: z.enum(TRAINING_CATEGORIES).optional(),
    project: z.string().max(4000).optional(),
  })
  .strict();
export type TrainingPerformanceFilters = z.infer<
  typeof trainingPerformanceFiltersSchema
>;
export type PerformanceSession = AnalyticsSession & {
  trainingType: string;
  venue: string;
  originalScheduledDate?: string | null;
  // Optional verified inputs for sources that support them. The current schema has neither.
  actualCompletionDate?: string | null;
  actualDurationMinutes?: number | null;
};
export type SessionAttendanceTotal = { sessionId: string; confirmed: number };
const validDate = (date: string | null | undefined): date is string =>
  !!date && z.iso.date().safeParse(date).success;
export const performancePlannedDate = (s: PerformanceSession) =>
  validDate(s.originalScheduledDate) ? s.originalScheduledDate : s.trainingDate;
export const performanceConductedDate = (s: PerformanceSession) =>
  validDate(s.actualCompletionDate) ? s.actualCompletionDate : s.trainingDate;
export function buildTrainingPerformance(
  sessions: PerformanceSession[],
  attendance: SessionAttendanceTotal[],
  filters: TrainingPerformanceFilters,
  today = new Date().toISOString().slice(0, 10),
) {
  const active = sessions.filter(
    (s) =>
      !s.archivedAt &&
      s.status !== "Cancelled" &&
      (filters.category === undefined || s.category === filters.category) &&
      (filters.project === undefined ||
        s.projectDepartment === filters.project),
  );
  const matches = (date: string) =>
    Number(date.slice(0, 4)) === filters.year &&
    (!filters.month || Number(date.slice(5, 7)) === filters.month);
  const planned = active.filter((s) => matches(performancePlannedDate(s)));
  const conducted = active.filter(
    (s) => s.status === "Completed" && matches(performanceConductedDate(s)),
  );
  const durations = conducted.map((s) =>
    typeof s.actualDurationMinutes === "number" &&
    Number.isFinite(s.actualDurationMinutes) &&
    s.actualDurationMinutes >= 0
      ? s.actualDurationMinutes / 60
      : sessionHours(s),
  );
  const attendanceBySession = new Map(
    attendance.map((a) => [a.sessionId, a.confirmed]),
  );
  const categories = new Map<string, number>();
  for (const s of conducted) {
    const name = s.category.trim() || "Other";
    categories.set(name, (categories.get(name) || 0) + 1);
  }
  return {
    filters,
    asOf: today,
    kpis: {
      planned: planned.length,
      conducted: conducted.length,
      trainingHours: durations.some((d) => d === null)
        ? null
        : Math.round(
            durations.reduce<number>((sum, d) => sum + (d || 0), 0) * 10000,
          ) / 10000,
      totalAttendances: conducted.reduce(
        (sum, s) => sum + (attendanceBySession.get(s.id) || 0),
        0,
      ),
    },
    categories: [...categories]
      .map(([name, sessions]) => ({ name, sessions }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    monthly: Array.from({ length: 12 }, (_, index) => ({
      month: new Date(Date.UTC(2000, index, 1)).toLocaleString("en", {
        month: "short",
        timeZone: "UTC",
      }),
      planned: planned.filter(
        (s) => Number(performancePlannedDate(s).slice(5, 7)) === index + 1,
      ).length,
      conducted: conducted.filter(
        (s) => Number(performanceConductedDate(s).slice(5, 7)) === index + 1,
      ).length,
      attendances: conducted
        .filter(
          (s) => Number(performanceConductedDate(s).slice(5, 7)) === index + 1,
        )
        .reduce((sum, s) => sum + (attendanceBySession.get(s.id) || 0), 0),
    })),
    upcoming: active
      .filter(
        (s) =>
          ["Planned", "Scheduled"].includes(s.status) &&
          s.trainingDate >= today &&
          matches(s.trainingDate),
      )
      .sort(
        (a, b) =>
          a.trainingDate.localeCompare(b.trainingDate) ||
          a.startTime.localeCompare(b.startTime) ||
          a.id.localeCompare(b.id),
      )
      .slice(0, 5)
      .map((s) => ({
        id: s.id,
        title: s.title,
        category: s.category || "Other",
        trainingType: s.trainingType || s.category || "Other",
        scheduledDate: s.trainingDate,
        venue: s.venue,
        status: s.status,
      })),
    quality: {
      scheduledDateFallbacks: planned.filter(
        (s) => !validDate(s.originalScheduledDate),
      ).length,
      completionDateFallbacks: conducted.filter(
        (s) => !validDate(s.actualCompletionDate),
      ).length,
      durationFallbacks: conducted.filter(
        (s) =>
          !(
            typeof s.actualDurationMinutes === "number" &&
            Number.isFinite(s.actualDurationMinutes) &&
            s.actualDurationMinutes >= 0
          ),
      ).length,
      missingDurations: durations.filter((d) => d === null).length,
      completedWithoutAttendance: conducted.filter(
        (s) => !attendanceBySession.has(s.id),
      ).length,
    },
  };
}
export type TrainingPerformance = ReturnType<
  typeof buildTrainingPerformance
> & { projects: string[] };
