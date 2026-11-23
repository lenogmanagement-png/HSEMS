import { randomBytes } from "node:crypto";
import { and, eq, isNull, ne, sql, type SQL } from "drizzle-orm";
import {
  db,
  hseTrainingSessionsTable as sessions,
  hseTrainingRegistrationTable as registration,
  hseTrainingAttendanceTable as attendance,
  hseTrainingAttendanceAuditTable as audit,
} from "@workspace/db";

export type TrainingTransaction = Parameters<
  Parameters<typeof db.transaction>[0]
>[0];
export const ATTENDANCE_CLOSED =
  "Attendance registration for this training session is closed.";
export const ATTENDANCE_DUPLICATE =
  "Attendance has already been recorded for this training session. Please contact the organizer if a correction is needed.";
export class AttendanceError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function publicTrainingAttendanceUrl(token: string): string {
  const configured = process.env.HSE_PUBLIC_APP_URL?.trim();
  if (!configured)
    throw new AttendanceError(
      503,
      "Set HSE_PUBLIC_APP_URL to the public application address before sharing training QR codes.",
    );
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new AttendanceError(
      503,
      "HSE_PUBLIC_APP_URL must be a valid HTTPS application address.",
    );
  }
  const local =
    process.env.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    /\.replit\.dev$|\.repl\.co$|\.webcontainer\.io$/i.test(url.hostname)
  ) {
    throw new AttendanceError(
      503,
      "HSE_PUBLIC_APP_URL must be a public HTTPS address, without credentials, query or fragment; preview addresses are not supported.",
    );
  }
  return `${url.toString().replace(/\/$/, "")}/training-attendance/${token}`;
}
export const newTrainingAttendanceToken = () => randomBytes(32).toString("hex");
export async function lockedTraining(
  tx: TrainingTransaction,
  id: string,
  writable = true,
) {
  const [session] = await tx
    .select()
    .from(sessions)
    .where(eq(sessions.id, id))
    .for("update");
  if (!session) throw new AttendanceError(404, "Training session not found.");
  if (writable && (session.archivedAt || session.status === "Cancelled"))
    throw new AttendanceError(
      409,
      "Archived or cancelled training cannot accept attendance changes.",
    );
  return session;
}
export async function attendanceEvent(
  tx: TrainingTransaction,
  sessionId: string,
  action: string,
  actorId: number | null,
  after: unknown,
  attendanceId?: string,
  before?: unknown,
) {
  await tx
    .insert(audit)
    .values({ sessionId, action, actorId, after, attendanceId, before });
}
export async function closeTrainingRegistration(
  tx: TrainingTransaction,
  sessionId: string,
  actorId: number,
) {
  const [closed] = await tx
    .update(registration)
    .set({ attendanceOpen: false, updatedAt: new Date() })
    .where(
      and(
        eq(registration.sessionId, sessionId),
        eq(registration.attendanceOpen, true),
      ),
    )
    .returning();
  if (closed)
    await attendanceEvent(
      tx,
      sessionId,
      "CLOSE",
      actorId,
      { attendanceOpen: false },
      undefined,
      { attendanceOpen: true },
    );
}
export async function trainingAttendanceTotals(
  tx: TrainingTransaction,
  where?: SQL,
) {
  const [totals] = await tx
    .select({
      totalAttendances: sql<number>`count(*)::integer`,
      uniqueParticipants: sql<number>`count(distinct ${attendance.identification})::integer`,
    })
    .from(attendance)
    .innerJoin(sessions, eq(attendance.sessionId, sessions.id))
    .where(
      and(
        where,
        eq(attendance.status, "Present"),
        ne(sessions.status, "Cancelled"),
        isNull(sessions.archivedAt),
      ),
    );
  return totals;
}
export function csvCell(value: unknown) {
  const text = String(value ?? "");
  const safe = /^[\s]*[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}
