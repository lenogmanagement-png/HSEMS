import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildTrainingPerformance,
  trainingPerformanceFiltersSchema,
  type PerformanceSession,
} from "@workspace/db/hse-training-performance";
const session = (
  id: string,
  patch: Partial<PerformanceSession> = {},
): PerformanceSession => ({
  id,
  referenceNo: `REF-${id}`,
  title: `Synthetic ${id}`,
  category: "HSE Awareness",
  trainingDate: "2026-01-10",
  originalScheduledDate: "2026-01-10",
  startTime: "09:00",
  endTime: "11:00",
  projectDepartment: "Project A",
  status: "Completed",
  plannedParticipants: 500,
  archivedAt: null,
  trainingType: "Classroom",
  venue: "Synthetic venue",
  ...patch,
});
const source = [
  session("rescheduled", {
    trainingDate: "2026-02-10",
    actualCompletionDate: "2026-03-01",
    actualDurationMinutes: 90,
  }),
  session("recorded"),
  session("future", {
    status: "Scheduled",
    trainingDate: "2026-12-10",
    originalScheduledDate: "2026-12-10",
  }),
  session("cancelled", { status: "Cancelled" }),
  session("archived", { archivedAt: "2026-02-01" }),
  session("prior", {
    originalScheduledDate: "2025-12-20",
    trainingDate: "2026-01-05",
    projectDepartment: "Project B",
    category: "Competency Training",
  }),
];
const attendance = [
  { sessionId: "rescheduled", confirmed: 3 },
  { sessionId: "recorded", confirmed: 2 },
  { sessionId: "future", confirmed: 50 },
  { sessionId: "cancelled", confirmed: 50 },
  { sessionId: "archived", confirmed: 50 },
  { sessionId: "prior", confirmed: 1 },
];
test("active planned cohort includes completed, excludes cancelled/archived, and counts rescheduled session once", () => {
  const d = buildTrainingPerformance(
    source,
    attendance,
    { year: 2026 },
    "2026-11-23",
  );
  assert.deepEqual(d.kpis, {
    planned: 3,
    conducted: 3,
    trainingHours: 5.5,
    totalAttendances: 6,
  });
  assert.equal(d.monthly[0].planned, 2);
  assert.equal(d.monthly[2].conducted, 1);
  assert.equal(d.monthly[1].conducted, 0);
  assert.equal(d.upcoming[0].id, "future");
  assert.equal(d.quality.completionDateFallbacks, 2);
  assert.equal(d.quality.durationFallbacks, 2);
});
test("planning and completion dates form independent monthly/yearly cohorts; filters cover cards and charts", () => {
  for (const filters of [
    { year: 2026 },
    { year: 2026, month: 1 },
    { year: 2026, month: 3 },
    { year: 2026, project: "Project B" },
    { year: 2026, month: 1, project: "Project A" },
    { year: 2025 },
  ]) {
    const d = buildTrainingPerformance(
      source,
      attendance,
      filters,
      "2026-11-23",
    );
    assert.equal(d.monthly.length, 12);
    assert.equal(
      d.monthly.reduce((n, r) => n + r.planned, 0),
      d.kpis.planned,
    );
    assert.equal(
      d.monthly.reduce((n, r) => n + r.conducted, 0),
      d.kpis.conducted,
    );
    assert.equal(
      d.categories.reduce((n, r) => n + r.sessions, 0),
      d.kpis.conducted,
    );
    assert.equal(
      d.monthly.reduce((n, r) => n + r.attendances, 0),
      d.kpis.totalAttendances,
    );
  }
  const january = buildTrainingPerformance(
    source,
    attendance,
    { year: 2026, month: 1 },
    "2026-11-23",
  );
  assert.equal(january.kpis.planned, 2);
  assert.equal(january.kpis.conducted, 2);
  assert.equal(january.kpis.totalAttendances, 3);
  const prior = buildTrainingPerformance(
    source,
    attendance,
    { year: 2025 },
    "2026-11-23",
  );
  assert.equal(prior.kpis.planned, 1);
  assert.equal(prior.kpis.conducted, 0);
  assert.equal(prior.kpis.totalAttendances, 0);
});
test("category filtering consistently restricts KPIs, all monthly series, categories and upcoming sessions", () => {
  const d = buildTrainingPerformance(
    source,
    attendance,
    { year: 2026, category: "Competency Training" },
    "2026-11-23",
  );
  assert.deepEqual(d.kpis, {
    planned: 0,
    conducted: 1,
    trainingHours: 2,
    totalAttendances: 1,
  });
  assert.deepEqual(d.categories, [
    { name: "Competency Training", sessions: 1 },
  ]);
  assert.equal(d.monthly[0].attendances, 1);
  assert.equal(
    d.monthly.reduce((n, r) => n + r.attendances, 0),
    1,
  );
  assert.equal(d.upcoming.length, 0);
  const upcoming = session("category-upcoming", {
    category: "Competency Training",
    status: "Scheduled",
    trainingDate: "2026-12-01",
  });
  const future = buildTrainingPerformance(
    [...source, upcoming],
    attendance,
    { year: 2026, month: 12, category: "Competency Training" },
    "2026-11-23",
  );
  assert.deepEqual(
    future.upcoming.map((s) => [s.id, s.category]),
    [["category-upcoming", "Competency Training"]],
  );
  assert.equal(future.kpis.totalAttendances, 0);
});
test("hours use actual verified duration when available; never multiply by estimates or attendances", () => {
  const actual = session("1", {
    actualDurationMinutes: 75,
    startTime: "09:00",
    endTime: "18:00",
  });
  assert.equal(
    buildTrainingPerformance([actual], [{ sessionId: "1", confirmed: 100 }], {
      year: 2026,
    }).kpis.trainingHours,
    1.25,
  );
  const missing = buildTrainingPerformance(
    [session("1", { endTime: "" })],
    [],
    { year: 2026 },
  );
  assert.equal(missing.kpis.trainingHours, null);
  assert.equal(missing.quality.missingDurations, 1);
  assert.equal(missing.kpis.totalAttendances, 0);
  assert.equal(missing.quality.completedWithoutAttendance, 1);
});
test("missing historical dates fall back explicitly; category breakdown comes from saved records", () => {
  const d = buildTrainingPerformance(
    [
      session("1", {
        originalScheduledDate: null,
        category: "External Training",
      }),
      session("2", {
        originalScheduledDate: "invalid",
        category: "Saved custom category",
      }),
      session("3", { category: "" }),
    ],
    [],
    { year: 2026 },
  );
  assert.equal(d.quality.scheduledDateFallbacks, 2);
  assert.equal(d.categories.length, 3);
  assert.ok(d.categories.some((c) => c.name === "Saved custom category"));
  assert.ok(d.categories.some((c) => c.name === "Other"));
});
test("upcoming uses current schedule, excludes overdue/completed/cancelled, sorts and caps five with active filters", () => {
  const list = Array.from({ length: 8 }, (_, i) =>
    session(String(i), {
      status: "Scheduled",
      trainingDate: `2026-12-${String(20 - i).padStart(2, "0")}`,
      originalScheduledDate: "2026-01-01",
    }),
  );
  list.push(
    session("past", { status: "Scheduled" }),
    session("done", { trainingDate: "2026-12-01" }),
    session("cancel", { status: "Cancelled", trainingDate: "2026-12-01" }),
  );
  const d = buildTrainingPerformance(
    list,
    [],
    { year: 2026, month: 12 },
    "2026-11-23",
  );
  assert.equal(d.upcoming.length, 5);
  assert.equal(d.upcoming[0].scheduledDate, "2026-12-13");
  assert.equal(d.kpis.planned, 0);
  assert.equal(
    buildTrainingPerformance(
      list,
      [],
      { year: 2026, month: 12, project: "Other" },
      "2026-11-23",
    ).upcoming.length,
    0,
  );
});
test("empty data returns zeros and valid reporting year/month/project filters reject invalid input", () => {
  assert.deepEqual(buildTrainingPerformance([], [], { year: 2026 }).kpis, {
    planned: 0,
    conducted: 0,
    trainingHours: 0,
    totalAttendances: 0,
  });
  for (const v of [
    {},
    { year: 1800 },
    { year: 2026, month: 13 },
    { year: 2026, category: "unknown" },
    { year: 2026, projectId: 1 },
    { year: 2026, identification: "secret" },
  ])
    assert.equal(trainingPerformanceFiltersSchema.safeParse(v).success, false);
  assert.equal(
    trainingPerformanceFiltersSchema.safeParse({
      year: "2026",
      month: "2",
      project: "",
    }).success,
    true,
  );
});
