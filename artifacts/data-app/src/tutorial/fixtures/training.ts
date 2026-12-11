import { trainingAttendeeInputSchema, trainingInputSchema, TRAINING_TRANSITIONS, type TrainingStatus } from "@workspace/db/hse-training";
import type { HseMatrixData } from "@workspace/db/hse-matrix";
import { CAPTURED } from "./captured";
import { nowIso, ok, notFound, type Json, type Routes, type SandboxContext } from "../sandbox-kit";
import type { SandboxRequest } from "../types";
import type { Stores } from "./index";

type Session = Json & {
  id: string;
  referenceNo: string;
  title: string;
  category: string;
  trainingDate: string;
  startTime: string;
  endTime: string;
  venue: string;
  projectDepartment: string;
  status: TrainingStatus;
  version: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type Attendee = Json & { id: string; sessionId: string; identification: string; status: string; participantType: string };

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const DAY = 86_400_000;

/** Today in the browser's time zone, as YYYY-MM-DD (the server uses Malaysia time). */
function localDay(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * DAY);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function minutes(time: string): number | null {
  const m = /^(\d{2}):(\d{2})/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Hours a session ran, or null when its times are missing (as the server works it out). */
function sessionHours(s: Session): number | null {
  const start = minutes(s.startTime);
  const end = minutes(s.endTime);
  return start === null || end === null || end <= start ? null : (end - start) / 60;
}

function bad(error: string, status = 400) {
  return { status, body: { error } };
}

/**
 * HSE Training. The captured sessions are moved by the same number of days as
 * have passed since the capture, so the completed ones stay in the recent past
 * and the scheduled one stays ahead, whatever the date the lesson runs. Lists,
 * the planner calendar and the overview figures are then worked out from that
 * list, with the same filters and rules as the server, so a session the learner
 * adds or completes shows everywhere at once.
 */
export function registerTraining(routes: Routes, stores: Stores, ctx: SandboxContext): void {
  void stores;
  const captured = (CAPTURED["/api/hse/training?year=2026&archived=false"] as Session[] | undefined) ?? [];
  const capturedOn = captured[0]?.createdAt?.slice(0, 10) ?? localDay();
  const shift = Math.round((Date.parse(localDay()) - Date.parse(capturedOn)) / DAY);
  const sessions: Session[] = captured.map((row) => {
    const s = structuredClone(row);
    s.trainingDate = new Date(Date.parse(s.trainingDate) + shift * DAY).toISOString().slice(0, 10);
    return s;
  });
  const attendees: Attendee[] = [];
  const registrations = new Map<string, boolean>();
  let nextRef = 990001;
  const userId = Number(ctx.user.id ?? 0);

  const filtered = (req: SandboxRequest) => {
    const q = req.query;
    const year = Number(q.get("year") || 0);
    const month = Number(q.get("month") || 0);
    const search = (q.get("search") ?? "").trim().toLowerCase();
    return sessions.filter((s) => {
      if ((q.get("archived") === "true") !== !!s.archivedAt) return false;
      if (year && Number(s.trainingDate.slice(0, 4)) !== year) return false;
      if (month && Number(s.trainingDate.slice(5, 7)) !== month) return false;
      if (q.get("status") && s.status !== q.get("status")) return false;
      if (q.get("category") && s.category !== q.get("category")) return false;
      if (
        search &&
        ![s.title, s.referenceNo, s.venue, s.projectDepartment].some((v) => String(v ?? "").toLowerCase().includes(search))
      )
        return false;
      return true;
    });
  };

  const byDateDesc = (a: Session, b: Session) => b.trainingDate.localeCompare(a.trainingDate) || b.id.localeCompare(a.id);

  routes.addFirst("GET", /^\/api\/hse\/training(\/calendar)?$/, (req) => ok(filtered(req).sort(byDateDesc)));

  routes.addFirst("GET", "/api/hse/training/statistics", (req) => {
    const records = filtered(req).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const today = localDay();
    const upcoming = records
      .filter((r) => ["Planned", "Scheduled"].includes(r.status) && r.trainingDate >= today)
      .sort((a, b) => a.trainingDate.localeCompare(b.trainingDate) || a.startTime.localeCompare(b.startTime));
    const durations = records.filter((r) => r.status === "Completed").map(sessionHours);
    const incomplete = durations.filter((h) => h === null).length;
    const ids = new Set(records.map((r) => r.id));
    const active = attendees.filter((a) => ids.has(a.sessionId) && a.status === "Present");
    return ok({
      total: records.length,
      completed: records.filter((r) => r.status === "Completed").length,
      upcoming: upcoming.length,
      cancelled: records.filter((r) => r.status === "Cancelled").length,
      trainingHours: incomplete ? null : durations.reduce<number>((sum, h) => sum + (h ?? 0), 0),
      incompleteDurations: incomplete,
      totalAttendances: active.length,
      uniqueParticipants: new Set(active.map((a) => a.identification)).size,
      recent: records.slice(0, 8),
      upcomingSessions: upcoming.slice(0, 8),
    });
  });

  const find = (id: string) => sessions.find((s) => s.id === id);

  routes.addFirst("GET", new RegExp(`^/api/hse/training/(${UUID})$`), (_req, m) => {
    const s = find(m[1]);
    return s ? ok(s) : notFound("Training session");
  });

  routes.addFirst("POST", "/api/hse/training", (req) => {
    const parsed = trainingInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) return bad(parsed.error.issues.map((i) => i.message).join("; "));
    if (parsed.data.status === "Completed" && parsed.data.trainingDate > localDay()) {
      return bad("Future training cannot be marked completed");
    }
    const now = nowIso();
    const s: Session = {
      ...parsed.data,
      id: crypto.randomUUID(),
      referenceNo: `HSE-TR-00${nextRef++}`,
      version: 1,
      archivedAt: null,
      createdBy: userId,
      updatedBy: userId,
      createdAt: now,
      updatedAt: now,
    };
    sessions.push(s);
    return { status: 201, body: s };
  });

  // Edit, status change and archive share the server's version and transition checks.
  routes.addFirst("PATCH", new RegExp(`^/api/hse/training/(${UUID})(/status|/archive)?$`), (req, m) => {
    const s = find(m[1]);
    if (!s) return notFound("Training session");
    const body = (req.body ?? {}) as Json;
    if (body.version !== s.version) {
      return bad("This training was updated by another user. Refresh and try again.", 409);
    }
    if (m[2] === "/archive") {
      if (body.confirmation !== s.referenceNo) return bad("Confirm the training reference to archive or restore");
      s.archivedAt = body.archived ? nowIso() : null;
    } else {
      if (s.archivedAt) return bad("Restore archived training before editing it", 409);
      const { version: _v, ...payload } = body;
      void _v;
      const current = Object.fromEntries(
        Object.keys(trainingInputSchema.shape).map((k) => [k, s[k]]),
      );
      const parsed = trainingInputSchema.safeParse(m[2] === "/status" ? { ...current, ...payload } : payload);
      if (!parsed.success) return bad(parsed.error.issues.map((i) => i.message).join("; "));
      const to = parsed.data.status;
      if (to !== s.status && !TRAINING_TRANSITIONS[s.status].includes(to)) {
        return bad(`Cannot change ${s.status} training to ${to}`, 409);
      }
      if (to === "Completed" && parsed.data.trainingDate > localDay()) {
        return bad("Future training cannot be marked completed");
      }
      Object.assign(s, parsed.data);
    }
    s.version += 1;
    s.updatedAt = nowIso();
    s.updatedBy = userId;
    return ok(s);
  });

  // Attendance for a session: the list with its counts, and a manual entry.
  const attendance = (sessionId: string) => attendees.filter((a) => a.sessionId === sessionId);
  routes.addFirst("GET", new RegExp(`^/api/hse/training/(${UUID})/attendance$`), (req, m) => {
    const s = find(m[1]);
    if (!s) return notFound("Training session");
    const all = attendance(s.id).sort((a, b) => String(b.registeredAt).localeCompare(String(a.registeredAt)));
    const status = req.query.get("status");
    const type = req.query.get("participantType");
    const active = s.archivedAt || s.status === "Cancelled" ? [] : all.filter((a) => a.status !== "Cancelled");
    const generated = registrations.has(s.id);
    const byType: Record<string, number> = {};
    for (const a of active) byType[a.participantType] = (byType[a.participantType] ?? 0) + 1;
    return ok({
      referenceNo: s.referenceNo,
      attendees: all.filter((a) => (!status || a.status === status) && (!type || a.participantType === type)),
      summary: {
        registered: active.length,
        confirmed: active.filter((a) => a.status === "Present").length,
        byType,
      },
      registration: {
        generated,
        attendanceOpen: !!registrations.get(s.id) && !s.archivedAt && s.status !== "Cancelled",
        attendanceUrl: generated ? `${location.origin}/training-attendance/tutorial-demo` : null,
        configurationError: null,
        blockedReason:
          s.archivedAt || s.status === "Cancelled" ? "Archived or cancelled training cannot accept attendance." : null,
      },
    });
  });

  routes.addFirst("POST", new RegExp(`^/api/hse/training/(${UUID})/attendance$`), (req, m) => {
    const s = find(m[1]);
    if (!s) return notFound("Training session");
    if (s.archivedAt || s.status === "Cancelled") return bad("Archived or cancelled training cannot accept attendance.", 409);
    const body = (req.body ?? {}) as Json;
    const participant = trainingAttendeeInputSchema.safeParse(body.participant);
    const status = String(body.status ?? "Present");
    if (!participant.success || !["Present", "Absent", "Pending"].includes(status)) {
      return bad("Enter a valid name, NRIC/passport, company, participant type and attendance status.");
    }
    if (attendance(s.id).some((a) => a.identification === participant.data.identification)) {
      return bad("This person already has attendance recorded for this training.", 409);
    }
    const now = nowIso();
    attendees.push({
      ...participant.data,
      id: crypto.randomUUID(),
      sessionId: s.id,
      status,
      manpowerId: null,
      source: "Manual",
      registeredAt: now,
      updatedAt: now,
    });
    return { status: 201, body: { ok: true } };
  });

  routes.addFirst("PATCH", new RegExp(`^/api/hse/training/(${UUID})/attendance/(${UUID})$`), (req, m) => {
    const a = attendance(m[1]).find((x) => x.id === m[2]);
    if (!a) return notFound("Attendance");
    const body = (req.body ?? {}) as Json;
    if (body.expectedStatus !== a.status) return bad("This attendance changed. Refresh and try again.", 409);
    a.status = String(body.status);
    a.updatedAt = nowIso();
    return ok({ ok: true });
  });

  routes.addFirst("POST", new RegExp(`^/api/hse/training/(${UUID})/attendance/qr$`), (_req, m) => {
    if (!find(m[1])) return notFound("Training session");
    registrations.set(m[1], true);
    return ok({ attendanceUrl: `${location.origin}/training-attendance/tutorial-demo` });
  });

  routes.addFirst("PATCH", new RegExp(`^/api/hse/training/(${UUID})/attendance/registration$`), (req, m) => {
    if (!find(m[1])) return notFound("Training session");
    registrations.set(m[1], !!(req.body as Json | null)?.attendanceOpen);
    return ok({ ok: true });
  });

  // HSE Matrix: the captured grid, with requirement ticks kept for the lesson.
  const matrix = structuredClone(CAPTURED["/api/hse/training/matrix"] as HseMatrixData);
  routes.addFirst("GET", "/api/hse/training/matrix", () => ok(structuredClone(matrix)));
  routes.addFirst("PUT", "/api/hse/training/matrix/requirements", (req) => {
    const b = (req.body ?? {}) as Json;
    const positionId = String(b.positionId ?? "");
    const trainingTypeId = String(b.trainingTypeId ?? "");
    if (!matrix.positions.some((p) => p.id === positionId) || !matrix.trainingTypes.some((t) => t.id === trainingTypeId)) {
      return bad("The position or training type is no longer active. Refresh the matrix.", 409);
    }
    const at = matrix.requirements.findIndex((r) => r.positionId === positionId && r.trainingTypeId === trainingTypeId);
    if ((at >= 0) !== b.expectedRequired) {
      return bad("This requirement changed. Review the refreshed matrix and try again.", 409);
    }
    if (b.required && at < 0) matrix.requirements.push({ positionId, trainingTypeId });
    if (!b.required && at >= 0) matrix.requirements.splice(at, 1);
    return ok({ saved: true });
  });
}
