import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildTrainingAnalytics,
  sessionHours,
  type AnalyticsSession,
  type AnalyticsAttendance,
} from "@workspace/db/hse-training-analytics";
import { trainingExcel, trainingPdf } from "./training-analytics-report";
import { analyticsFiltersSchema } from "@workspace/db/hse-training-analytics";
import * as XLSX from "xlsx";
import { PDFDocument } from "pdf-lib";
const session = (
  id: string,
  patch: Partial<AnalyticsSession> = {},
): AnalyticsSession => ({
  id,
  referenceNo: `REF-${id}`,
  title: "Synthetic topic",
  category: "HSE Awareness",
  trainingDate: "2026-01-10",
  startTime: "09:00",
  endTime: "10:30",
  projectDepartment: "Project A",
  status: "Completed",
  plannedParticipants: 500,
  archivedAt: null,
  ...patch,
});
const attendee = (
  id: string,
  sessionId: string,
  identification: string,
  patch: Partial<AnalyticsAttendance> = {},
): AnalyticsAttendance => ({
  id,
  sessionId,
  identification,
  status: "Present",
  source: "QR",
  updatedAt: "2026-01-10T10:00:00Z",
  attendedMinutes: 60,
  ...patch,
});
const sessions = [
  session("1"),
  session("2", {
    trainingDate: "2026-02-10",
    category: "Competency Training",
    projectDepartment: "Project B",
    endTime: "11:00",
  }),
  session("3", { status: "Scheduled", trainingDate: "2026-12-01" }),
  session("4", { status: "Cancelled" }),
  session("5", { status: "Planned" }),
  session("6", { archivedAt: "2026-01-01" }),
  session("7", { trainingDate: "2025-01-01" }),
];
const attendances = [
  attendee("a", "1", "TEST1234"),
  attendee("duplicate", "1", "test-12 34", { source: "Manual" }),
  attendee("b", "1", "TEST5678", { source: "Manual", attendedMinutes: 90 }),
  attendee("c", "2", "TEST1234", { attendedMinutes: 120 }),
  attendee("d", "4", "TEST9999"),
  attendee("e", "6", "TEST9999"),
  attendee("f", "7", "TEST9999"),
  attendee("g", "1", "TEST0001", { status: "Pending" }),
  attendee("h", "1", "TEST0002", { status: "Absent" }),
];
const build = (s = sessions, a = attendances, filters = { year: 2026 }) =>
  buildTrainingAnalytics(s, a, filters, "2026-11-23");
test("KPI cohort, confirmed attendance, normalized duplicate prevention, unique participants and actual man-hours", () => {
  const data = build();
  assert.deepEqual(data.kpis, {
    total: 5,
    completed: 2,
    upcoming: 1,
    cancelled: 1,
    totalAttendances: 3,
    uniqueParticipants: 2,
    trainingHours: 3.5,
    manHours: 4.5,
    completionRate: 40,
  });
  assert.equal(data.quality.qrAttendances, 2);
  assert.equal(data.quality.manualAttendances, 1);
  assert.equal(data.quality.sessionsWithoutAttendanceRecords, 2);
  assert.equal(JSON.stringify(data).includes("TEST1234"), false);
});
test("all filters consistently affect KPI, charts, tables and exports; full 12-month axis remains", () => {
  for (const filters of [
    { year: 2025 },
    { year: 2026, month: 2 },
    { year: 2026, category: "Competency Training" },
    { year: 2026, project: "Project B" },
    { year: 2026, status: "Completed" },
    { year: 2026, status: "Overdue" },
    {
      year: 2026,
      month: 2,
      category: "Competency Training",
      project: "Project B",
      status: "Completed",
    },
  ]) {
    const d = buildTrainingAnalytics(
      sessions,
      attendances,
      filters,
      "2026-11-23",
    );
    assert.equal(d.monthly.length, 12);
    assert.equal(
      d.monthly.reduce((n, r) => n + r.planned, 0),
      d.kpis.total,
    );
    assert.equal(
      d.monthly.reduce((n, r) => n + r.completed, 0),
      d.kpis.completed,
    );
    assert.equal(
      d.monthly.reduce((n, r) => n + r.attendances, 0),
      d.kpis.totalAttendances,
    );
    assert.equal(
      d.categories.reduce((n, r) => n + r.sessions, 0),
      d.kpis.total,
    );
    assert.equal(
      d.statuses.reduce((n, r) => n + r.sessions, 0),
      d.kpis.total,
    );
    assert.equal(
      d.projectsBreakdown.reduce((n, r) => n + r.attendances, 0),
      d.kpis.totalAttendances,
    );
    assert.equal(
      d.topics.reduce((n, r) => n + r.sessions, 0),
      d.kpis.completed,
    );
  }
  assert.equal(
    buildTrainingAnalytics(sessions, attendances, { year: 2026, month: 2 }).kpis
      .total,
    1,
  );
  assert.equal(
    buildTrainingAnalytics(
      [session("1", { projectDepartment: "" }), session("2")],
      [],
      { year: 2026, project: "" },
    ).kpis.total,
    1,
  );
});
test("missing duration or identity stays unavailable; estimates never become attendance", () => {
  const d = build(
    [session("1", { endTime: "" })],
    [attendee("a", "1", "", { attendedMinutes: undefined })],
  );
  assert.equal(d.kpis.trainingHours, null);
  assert.equal(d.kpis.manHours, null);
  assert.equal(d.kpis.uniqueParticipants, null);
  assert.equal(d.quality.missingSessionDurations, 1);
  assert.equal(d.monthly[0].trainingHours, null);
  assert.equal(d.monthly[0].manHours, null);
  const missing = build([session("1")], []);
  assert.equal(missing.kpis.totalAttendances, 0);
  assert.equal(missing.kpis.manHours, null);
  assert.equal(missing.quality.sessionsWithoutAttendanceRecords, 1);
  for (const times of [
    { startTime: "", endTime: "" },
    { startTime: "23:00", endTime: "01:00" },
    { startTime: "12:00", endTime: "12:00" },
    { startTime: "25:00", endTime: "26:00" },
  ])
    assert.equal(sessionHours(times), null);
  assert.equal(sessionHours({ startTime: "09:15", endTime: "10:45" }), 1.5);
});
test("overdue excludes cancelled/completed and legitimately rescheduled sessions; latest attendance status wins", () => {
  const d = build(
    [
      session("1", { status: "Scheduled", trainingDate: "2026-12-10" }),
      session("2", { status: "Scheduled" }),
      session("3", { status: "Cancelled" }),
    ],
    [],
  );
  assert.equal(d.statuses.find((s) => s.name === "Overdue")?.sessions, 1);
  assert.equal(d.kpis.upcoming, 1);
  assert.equal(
    build(
      [session("1")],
      [
        attendee("old", "1", "TEST1234"),
        attendee("new", "1", "TEST-1234", {
          status: "Absent",
          updatedAt: "2026-01-11T10:00:00Z",
        }),
      ],
    ).kpis.totalAttendances,
    0,
  );
});
test("empty periods have no invented completion rate and topic ranking caps at ten", () => {
  assert.equal(build([], []).kpis.completionRate, null);
  const d = build(
    Array.from({ length: 12 }, (_, i) =>
      session(String(i), { title: `Topic ${i}` }),
    ),
    [],
  );
  assert.equal(d.topics.length, 10);
});
test("Excel and PDF are real readable documents, match filters and contain no participant identifiers", async () => {
  const d = buildTrainingAnalytics(
    sessions,
    attendances,
    { year: 2026, month: 2 },
    "2026-11-23",
  );
  const book = XLSX.read(trainingExcel(d), { type: "buffer" });
  assert.equal(book.SheetNames.length, 7);
  const rows = XLSX.utils.sheet_to_json(book.Sheets["Training records"]);
  assert.equal(rows.length, 1);
  const text = JSON.stringify(book);
  assert.ok(text.includes("LENOG"));
  assert.ok(!text.includes("TEST1234"));
  assert.ok(text.includes("2026-02"));
  assert.equal((rows[0] as { reference: string }).reference, "REF-2");
  const pdf = await trainingPdf(d);
  assert.equal(Buffer.from(pdf).subarray(0, 4).toString(), "%PDF");
  assert.ok((await PDFDocument.load(pdf)).getPageCount() >= 1);
  const long = build(
    Array.from({ length: 100 }, (_, i) =>
      session(String(i), { title: "Synthetic long training title ".repeat(8) }),
    ),
    [],
  );
  assert.ok(
    (await PDFDocument.load(await trainingPdf(long))).getPageCount() > 2,
  );
  const malicious = build([session("1", { title: '=HYPERLINK("bad")' })], []);
  const sheet = XLSX.read(trainingExcel(malicious)).Sheets["Training records"];
  assert.equal(sheet.B2.f, undefined);
  assert.equal(sheet.B2.t, "s");
});
test("analytics filters reject unknown fields and invalid ranges", () => {
  for (const value of [
    {},
    { year: 2026, month: 13 },
    { year: 2026, category: "invalid" },
    { year: 2026, status: "invalid" },
    { year: 2026, identification: "secret" },
    { year: 2200 },
  ])
    assert.equal(analyticsFiltersSchema.safeParse(value).success, false);
  assert.ok(
    analyticsFiltersSchema.safeParse({
      year: "2026",
      month: "2",
      status: "Overdue",
    }).success,
  );
});
