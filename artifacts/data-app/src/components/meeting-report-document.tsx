import {
  meetingRefNo,
  ATTENDANCE_LABEL,
  type HseMeeting,
} from "@/lib/hse-meetings-api";
import { PRIORITY_LABEL } from "@/lib/open-action-items-api";
import lenogLogo from "@/assets/lenog-logo.png";

/**
 * The meeting report — one sheet per meeting, compiling everything discussed
 * in it under a single reference number.
 *
 * Five items discussed in one meeting are five rows of one report, not five
 * reports: the meeting is the unit that gets a number, which is why the
 * number lives on the meeting record (see `refNo` there) rather than on a
 * separate report table. Items are numbered within the sheet so they can be
 * referred to as "item 3 of LENOG-ISO-HSE-F03-2608_014".
 *
 * Laid out the way the other controlled HSE forms are — inline styles, fixed
 * table layout, black rules — so it prints identically in every browser and
 * matches the paper forms people already file.
 */

const INK = "#000000";
const HEAD_BG = "#f2f2f2";
const LINE = "#000000";
const ROW_H = 22;

/** Blank rows so a printed sheet has room to add a name by hand. */
const MIN_ATTENDANCE_ROWS = 12;

function longDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-MY", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

const table: React.CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  tableLayout: "fixed",
};
const cell: React.CSSProperties = {
  border: `1px solid ${LINE}`,
  padding: "3px 6px",
  fontSize: 11,
  height: ROW_H,
  verticalAlign: "top",
  wordBreak: "break-word",
};
const label: React.CSSProperties = { ...cell, fontWeight: 700, width: "16%" };
const head: React.CSSProperties = {
  ...cell,
  fontWeight: 700,
  background: HEAD_BG,
  textAlign: "center",
  verticalAlign: "middle",
};
const centre: React.CSSProperties = { ...cell, textAlign: "center" };
const sectionTitle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  margin: "12px 0 4px",
  letterSpacing: 0.3,
};

export function MeetingReportDocument({ meeting }: { meeting: HseMeeting }) {
  // Defensive defaults: the report must still print from a response that
  // predates any of these fields.
  const attendance = meeting.attendance ?? [];
  const items = meeting.items ?? [];
  // Only what was actually discussed reaches the report — the rest of the
  // parking lot stayed unreached, and a report that lists it claims a
  // discussion that never happened. The master list carries exactly the same
  // set, because closure promotes these and only these.
  const discussed = items.filter((i) => i.discussed);
  const blanks = Math.max(0, MIN_ATTENDANCE_ROWS - attendance.length);

  return (
    <div
      style={{
        width: "210mm",
        minHeight: "297mm",
        padding: "10mm",
        background: "#ffffff",
        color: INK,
        fontFamily: "Arial, Helvetica, sans-serif",
        boxSizing: "border-box",
      }}
    >
      <table style={table}>
        <tbody>
          <tr>
            <td style={{ ...cell, width: "23%", height: 70, textAlign: "center", padding: 8 }}>
              <img src={lenogLogo} alt="Lenog" style={{ width: "92%", objectFit: "contain" }} />
            </td>
            <td
              style={{
                ...cell,
                textAlign: "center",
                fontSize: 17,
                fontWeight: 700,
                letterSpacing: 0.3,
                verticalAlign: "middle",
              }}
            >
              HSE MEETING REPORT
            </td>
            <td style={{ ...cell, width: "26%", textAlign: "center", fontSize: 9.5, lineHeight: 1.5 }}>
              Doc No:
              <br />
              {meetingRefNo(meeting)}
            </td>
          </tr>
        </tbody>
      </table>

      <table style={{ ...table, marginTop: 8 }}>
        <tbody>
          <tr>
            <td style={label}>Meeting</td>
            <td style={cell}>{meeting.title || "HSE Meeting"}</td>
            <td style={label}>Date</td>
            <td style={cell}>{longDate(meeting.meetingDate)}</td>
          </tr>
          <tr>
            <td style={label}>Location</td>
            <td style={cell}>{meeting.location || "—"}</td>
            <td style={label}>Time</td>
            <td style={cell}>{meeting.meetingTime || "—"}</td>
          </tr>
          <tr>
            <td style={label}>Items discussed</td>
            <td style={cell}>{discussed.length}</td>
            <td style={label}>Status</td>
            <td style={cell}>{meeting.status === "closed" ? "Closed" : "Open"}</td>
          </tr>
        </tbody>
      </table>

      <p style={sectionTitle}>1. ATTENDANCE</p>
      <table style={table}>
        <colgroup>
          <col style={{ width: "8%" }} />
          <col />
          <col style={{ width: "30%" }} />
          <col style={{ width: "16%" }} />
        </colgroup>
        <thead>
          <tr>
            <th style={head}>No.</th>
            <th style={head}>Name</th>
            <th style={head}>Position</th>
            <th style={head}>Attendance</th>
          </tr>
        </thead>
        <tbody>
          {attendance.map((a, i) => (
            <tr key={a.id}>
              <td style={centre}>{i + 1}</td>
              <td style={cell}>{a.name}</td>
              <td style={cell}>{a.position || ""}</td>
              <td style={centre}>
                {ATTENDANCE_LABEL[a.attendanceStatus] ?? a.attendanceStatus}
              </td>
            </tr>
          ))}
          {Array.from({ length: blanks }, (_, i) => (
            <tr key={`blank-${i}`}>
              <td style={centre}>{attendance.length + i + 1}</td>
              <td style={cell} />
              <td style={cell} />
              <td style={cell} />
            </tr>
          ))}
        </tbody>
      </table>

      <p style={sectionTitle}>2. ITEMS DISCUSSED</p>
      <table style={table}>
        <colgroup>
          <col style={{ width: "6%" }} />
          <col style={{ width: "22%" }} />
          <col />
          <col style={{ width: "15%" }} />
          <col style={{ width: "10%" }} />
          <col style={{ width: "14%" }} />
        </colgroup>
        <thead>
          <tr>
            <th style={head}>No.</th>
            <th style={head}>Title</th>
            <th style={head}>Action discussed</th>
            <th style={head}>Assignee</th>
            <th style={head}>Priority</th>
            <th style={head}>Due date</th>
          </tr>
        </thead>
        <tbody>
          {discussed.length === 0 ? (
            <tr>
              <td style={{ ...centre, height: 40 }} colSpan={6}>
                No items were marked as discussed in this meeting.
              </td>
            </tr>
          ) : (
            discussed.map((item, i) => (
              <tr key={item.id}>
                <td style={centre}>{i + 1}</td>
                <td style={cell}>{item.title || "—"}</td>
                <td style={cell}>{item.description}</td>
                <td style={cell}>{item.assigneeName || "—"}</td>
                <td style={centre}>{PRIORITY_LABEL[item.priority] ?? item.priority}</td>
                <td style={centre}>{item.dueDate || "—"}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      <p style={{ fontSize: 9.5, marginTop: 10, lineHeight: 1.6 }}>
        Every item above is carried into the Open Action Item master list when
        the meeting is closed, and is tracked there to completion. Items raised
        but not discussed remain in this meeting's parking lot.
      </p>

      <table style={{ ...table, marginTop: 18 }}>
        <tbody>
          <tr>
            <td style={{ ...cell, width: "50%", height: 60, verticalAlign: "bottom" }}>
              Prepared by: ______________________
            </td>
            <td style={{ ...cell, height: 60, verticalAlign: "bottom" }}>
              Acknowledged by: ______________________
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
