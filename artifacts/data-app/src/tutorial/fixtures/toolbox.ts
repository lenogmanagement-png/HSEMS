import { notFound, nowIso, ok, type Routes, type SandboxContext } from "../sandbox-kit";
import { store, type Row, type Stores } from "./index";

/** Crew who "scan the QR" during the Toolbox Meeting lesson. Invented names. */
const SIMULATED_CREW = [
  { name: "DEMO Worker Ali", nric: "900101-01-0001", position: "Rigger", company: "Lenog", manpowerType: "contract" },
  { name: "DEMO Worker Bala", nric: "900101-01-0002", position: "Scaffolder", company: "Lenog", manpowerType: "contract" },
  { name: "DEMO Worker Chong", nric: "900101-01-0003", position: "Welder", company: "Lenog", manpowerType: "freelance" },
];

/** How long after the meeting is created before the dummy crew have "signed in". */
const SIGN_IN_DELAY_MS = 3000;

/**
 * Toolbox Meeting. A new meeting gets a QR and an open attendance list, as on
 * the real server. Nobody can scan a QR in a lesson, so a few seconds after a
 * meeting is created the dummy crew appear in its list, the way real sign-ins
 * show after a refresh.
 */
export function registerToolbox(routes: Routes, stores: Stores, ctx: SandboxContext): void {
  void ctx;
  const meetings = store(stores, "/api/hse/toolbox");
  let nextAttendeeId = 990101;
  const createdAt = new Map<number, number>();

  const attendee = (meetingId: number, a: Record<string, unknown>) => ({
    id: nextAttendeeId++,
    meetingId,
    name: String(a.name ?? ""),
    nric: (a.nric as string) || "",
    position: (a.position as string) ?? null,
    company: (a.company as string) ?? null,
    manpowerType: (a.manpowerType as string) ?? "contract",
    registeredAt: nowIso(),
  });

  const withSignIns = (m: Row): Row => {
    const born = createdAt.get(m.id);
    const list = m.attendees as unknown[];
    if (born && m.attendanceOpen && list.length === 0 && Date.now() - born >= SIGN_IN_DELAY_MS) {
      m.attendees = SIMULATED_CREW.map((c) => attendee(m.id, c));
    }
    return m;
  };

  routes.addFirst("GET", "/api/hse/toolbox", () => ok(meetings.rows.map(withSignIns)));
  routes.addFirst("POST", "/api/hse/toolbox", (req) => {
    const row = meetings.create({
      checklist: [],
      otherTopics: null,
      refNo: null,
      ...(req.body ?? {}),
      attendanceToken: "demo-token-tutorial-new-meeting",
      attendanceOpen: true,
      attendees: [],
      photos: [],
    });
    createdAt.set(row.id, Date.now());
    return { status: 201, body: row };
  });
  routes.addFirst("POST", "/api/hse/toolbox/:id/attendees", (req, m) => {
    const meeting = meetings.find(m[1]);
    if (!meeting) return notFound("Meeting");
    const added = ((req.body?.attendees as Record<string, unknown>[]) ?? []).map((a) => attendee(meeting.id, a));
    meeting.attendees = [...(meeting.attendees as unknown[]), ...added];
    return ok(meeting);
  });
}
