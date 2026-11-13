import {
  toolboxPhotoUrl,
  toolboxRefNo,
  fullLocation,
  DEFAULT_TOOLBOX_TITLE,
  MANPOWER_TYPE_LABELS,
  type ToolboxMeeting,
} from "@/lib/toolbox-api";
import lenogLogo from "@/assets/lenog-logo.png";

/**
 * LENOG-ISO-HSE-F02 (rev.1) — page 1, the attendance sheet.
 *
 * Departures from the controlled document, all requested: the page 2
 * freelance continuation list is dropped and its distinction carried by a
 * Attendee Category column, which also replaces the team-designation bands that broke up
 * the table; the page 3 briefing checklist is not printed (it is still
 * recorded against the meeting in the app); and the Signature column is
 * removed. Everything else — wording, column order, the three numbered topic
 * rows — is as printed, so the sheet stays recognisable to anyone who has
 * signed the paper version.
 */

const INK = "#000000";
const HEAD_BG = "#f2f2f2";
const LINE = "#000000";

/** Blank rows so a printed sheet always has room to add a name by hand. */
const MIN_PRINTED_ROWS = 20;
/** The form numbers three topic lines whether or not they are used. */
const MIN_TOPIC_ROWS = 3;
/** Body row height. Generous, since these rows get written on by hand. */
const ROW_H = 24;

/**
 * Clock time a person signed in, from the timestamp the sign-in endpoint
 * writes — recorded, never typed, so the sheet shows when someone actually
 * scanned rather than when they say they arrived.
 */
function signInTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d.getTime())
    ? ""
    : d.toLocaleTimeString("en-MY", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
}

function longDate(iso: string): string {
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
  fontSize: 12,
  height: ROW_H,
  verticalAlign: "middle",
};
/** Bold label cell, white ground — the form only greys its table headers. */
const label: React.CSSProperties = { ...cell, fontWeight: 700 };
/** Grey column heading. */
const head: React.CSSProperties = {
  ...cell,
  fontWeight: 700,
  background: HEAD_BG,
  textAlign: "center",
};
/** Centred body cell — IC, Attendee Category and Position are short, uniform values. */
const cellCentre: React.CSSProperties = { ...cell, textAlign: "center" };
const band: React.CSSProperties = {
  ...cell,
  fontWeight: 700,
  background: HEAD_BG,
};

function FormHeader() {
  return (
    <table style={table}>
      <tbody>
        <tr>
          <td
            style={{
              ...cell,
              width: "23%",
              height: 78,
              textAlign: "center",
              padding: 8,
            }}
          >
            <img
              src={lenogLogo}
              alt="Lenog"
              style={{ width: "92%", objectFit: "contain" }}
            />
          </td>
          <td
            style={{
              ...cell,
              textAlign: "center",
              fontSize: 18,
              fontWeight: 700,
              letterSpacing: 0.3,
            }}
          >
            TOOLBOX ATTENDANCE FORM
          </td>
          <td
            style={{
              ...cell,
              width: "24%",
              textAlign: "center",
              fontSize: 9.5,
              lineHeight: 1.5,
            }}
          >
            Doc No:
            <br />
            LENOG-ISO-HSE-F02 (rev.1)
          </td>
        </tr>
      </tbody>
    </table>
  );
}

export function ToolboxMeetingDocument({
  meeting,
}: {
  meeting: ToolboxMeeting;
}) {
  // Defensive defaults: the report must still print from a response that
  // predates any of these fields.
  const attendees = meeting.attendees ?? [];
  const topics = meeting.topics ?? [];
  // One row of three; the server refuses a fourth, and this guards the print
  // in case an older record carries more.
  const photos = (meeting.photos ?? []).slice(0, 3);
  const blanks = Math.max(0, MIN_PRINTED_ROWS - attendees.length);
  const topicRows = Math.max(MIN_TOPIC_ROWS, topics.length);

  return (
    <div
      className="bg-white"
      style={{
        width: "760px",
        padding: "26px 30px",
        fontFamily: "Calibri, Carlito, Arial, sans-serif",
        color: INK,
      }}
    >
      <FormHeader />

      <table style={{ ...table, marginTop: 14 }}>
        <tbody>
          <tr>
            <td style={{ ...label, width: "11%" }}>Date:</td>
            <td style={{ ...cell, width: "23%" }}>{longDate(meeting.meetingDate)}</td>
            <td style={{ ...label, width: "10%" }}>Time:</td>
            <td style={{ ...cell, width: "10%" }}>{meeting.meetingTime ?? ""}</td>
            <td style={{ ...label, width: "12%" }}>Location:</td>
            <td style={cell}>{fullLocation(meeting)}</td>
          </tr>
          {/* Both label cells span the same two columns so Reference No and
              Title share one vertical rule, and their values start together. */}
          <tr>
            <td style={label} colSpan={2}>
              Reference No:
            </td>
            <td style={{ ...cell, fontWeight: 700 }} colSpan={4}>
              {toolboxRefNo(meeting)}
            </td>
          </tr>
          <tr>
            <td style={label} colSpan={2}>
              Title:
            </td>
            <td style={{ ...cell, fontWeight: 700 }} colSpan={4}>
              {meeting.title?.trim() || DEFAULT_TOOLBOX_TITLE}
            </td>
          </tr>
        </tbody>
      </table>

      <table style={{ ...table, marginTop: 14 }}>
        <thead>
          <tr>
            <th style={{ ...head, width: "11%" }}>No.</th>
            <th style={head}>Topics:</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: topicRows }, (_, i) => (
            <tr key={i}>
              <td style={{ ...cell, textAlign: "center", fontWeight: 700 }}>
                {i + 1}
              </td>
              <td style={cell}>{topics[i] ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* One list — the team bands are replaced by the Attendee Category column. */}
      <table style={{ ...table, marginTop: 16 }}>
        <thead>
          <tr>
            <th style={{ ...head, width: "6%" }}>No</th>
            <th style={head}>Name</th>
            <th style={{ ...head, width: "17%" }}>IC</th>
            <th style={{ ...head, width: "18%" }}>Attendee Category</th>
            {/* The form's "Remark" column, relabelled: the QR sign-in already
                collects a position, so the column now names what it holds. */}
            <th style={{ ...head, width: "18%" }}>Position</th>
            <th style={{ ...head, width: "12%" }}>Time In</th>
          </tr>
        </thead>
        <tbody>
          {attendees.map((a, i) => (
            <tr key={a.id}>
              <td style={cellCentre}>{i + 1}</td>
              <td style={cell}>{a.name}</td>
              <td style={cellCentre}>{a.nric}</td>
              <td style={cellCentre}>
                {MANPOWER_TYPE_LABELS[a.manpowerType] ?? a.manpowerType}
              </td>
              <td style={cellCentre}>{a.position ?? ""}</td>
              <td style={cellCentre}>{signInTime(a.registeredAt)}</td>
            </tr>
          ))}
          {Array.from({ length: blanks }, (_, i) => (
            <tr key={`blank-${i}`}>
              <td style={cellCentre}>{attendees.length + i + 1}</td>
              <td style={cell} />
              <td style={cell} />
              <td style={cell} />
              <td style={cell} />
              <td style={cell} />
            </tr>
          ))}
        </tbody>
      </table>

      {/* Photographs sit at the foot of the sheet rather than on a page of
          their own — three across, which is the most that stays legible at
          this width. Kept out of the tables above so the controlled form's
          own layout is untouched. */}
      {photos.length > 0 && (
        <div
          style={{
            marginTop: 16,
            breakInside: "avoid",
            pageBreakInside: "avoid",
          }}
        >
          <table style={table}>
            <tbody>
              <tr>
                <td style={band}>Pictures</td>
              </tr>
            </tbody>
          </table>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, 1fr)",
              gap: 6,
              marginTop: 6,
            }}
          >
            {photos.map((p) => (
              <img
                key={p.id}
                src={toolboxPhotoUrl(p.id)}
                alt={p.originalName}
                style={{
                  width: "100%",
                  height: 150,
                  objectFit: "cover",
                  border: `1px solid ${LINE}`,
                }}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
