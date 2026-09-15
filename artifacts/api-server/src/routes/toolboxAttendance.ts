import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import {
  db,
  hseToolboxMeetingsTable,
  hseToolboxAttendeesTable,
  insertHseToolboxAttendeeSchema,
} from "@workspace/db";

/**
 * Public attendance sign-in, reached by scanning a meeting's QR code.
 *
 * This router is mounted ABOVE requireAuth on purpose: the people signing in
 * are site crew and contractors who have no account here, and asking them to
 * have one would defeat the point of a QR taped to a board at the muster
 * point. The unguessable per-meeting token is the entire access control, so
 * everything here is written to assume the caller is anonymous and possibly
 * hostile:
 *
 *  - the token is looked up, never accepted as an id, so meetings cannot be
 *    enumerated by counting upward;
 *  - GET returns only what the form must display — topic, date, time,
 *    location — and never the attendee list, so a leaked token cannot be used
 *    to harvest the names and NRICs of everyone who signed in;
 *  - POST only ever inserts or updates the row matching the NRIC supplied,
 *    and nothing else in the database is reachable from here;
 *  - sign-in stops the moment the meeting's attendance is closed.
 */
const router: IRouter = Router();

async function meetingForToken(token: string) {
  if (!token || token.length < 8) return null;
  const [row] = await db
    .select()
    .from(hseToolboxMeetingsTable)
    .where(eq(hseToolboxMeetingsTable.attendanceToken, token));
  return row ?? null;
}

router.get("/public/toolbox/:token", async (req, res): Promise<void> => {
  const meeting = await meetingForToken(req.params.token);
  if (!meeting) {
    res.status(404).json({ error: "This attendance link is not valid." });
    return;
  }
  // Deliberately a hand-picked subset, not the whole row: the token must not
  // expose the attendee list or anything else about the meeting.
  res.json({
    topics: meeting.topics,
    meetingDate: meeting.meetingDate,
    meetingTime: meeting.meetingTime,
    location: meeting.location,
    subLocation: meeting.subLocation,
    ledBy: meeting.ledBy,
    attendanceOpen: meeting.attendanceOpen,
  });
});

router.post("/public/toolbox/:token/attend", async (req, res): Promise<void> => {
  const meeting = await meetingForToken(req.params.token);
  if (!meeting) {
    res.status(404).json({ error: "This attendance link is not valid." });
    return;
  }
  if (!meeting.attendanceOpen) {
    res.status(403).json({
      error: "Attendance for this toolbox meeting has been closed.",
    });
    return;
  }

  const parsed = insertHseToolboxAttendeeSchema.safeParse({
    meetingId: meeting.id,
    name: req.body?.name,
    nric: req.body?.nric,
    position: req.body?.position || null,
    company: req.body?.company || null,
    // Defaulted rather than required so an older cached form can still sign
    // someone in; contract is the majority case.
    manpowerType: req.body?.manpowerType === "freelance" ? "freelance" : "contract",
  });
  if (!parsed.success) {
    res.status(400).json({ error: "Please fill in your name and NRIC." });
    return;
  }

  // Scanning twice is normal — a weak signal, a back button, a second look at
  // the form. Treat the second sign-in as a correction of the first rather
  // than a duplicate or an error.
  const [row] = await db
    .insert(hseToolboxAttendeesTable)
    .values(parsed.data)
    .onConflictDoUpdate({
      target: [hseToolboxAttendeesTable.meetingId, hseToolboxAttendeesTable.nric],
      set: {
        name: parsed.data.name,
        position: parsed.data.position,
        company: parsed.data.company,
        manpowerType: parsed.data.manpowerType,
      },
    })
    .returning();

  // Echo back only the signer's own row, never the register.
  res.status(201).json({ ok: true, name: row.name });
});

export default router;
