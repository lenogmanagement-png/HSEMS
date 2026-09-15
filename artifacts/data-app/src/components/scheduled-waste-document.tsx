import {
  scheduledWastePhotoUrl,
  scheduledWasteRefNo,
  signatureImageUrl,
  formatAmount,
  SCHEDULED_WASTE_STATUS_LABEL,
  type ScheduledWaste,
} from "@/lib/scheduled-waste-api";
import lenogLogo from "@/assets/lenog-logo.png";

/**
 * LENOG-ISO-HSE-F09 — Scheduled Waste Disposal Form.
 *
 * Laid out to the same rules as the toolbox attendance form
 * (`toolbox-meeting-document.tsx`): the same 760px sheet, the same three-cell
 * masthead with the logo, title and document number, the same black hairline
 * table with grey column headings, and the photographs at the foot rather than
 * on a page of their own. Anyone who has signed the toolbox sheet should
 * recognise this one as belonging to the same set of controlled forms.
 *
 * The one addition is the signature block, which the toolbox form does not
 * have — a disposal is authorised by a named person, and that is the whole
 * reason the record carries a signature.
 */

const INK = "#000000";
const HEAD_BG = "#f2f2f2";
const LINE = "#000000";

/** Body row height. Generous, since these rows get written on by hand. */
const ROW_H = 24;

function longDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-MY", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

/** Date and clock time a signature was assigned, from the recorded stamp. */
function signedStamp(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return `${d.toLocaleDateString("en-MY", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })} ${d.toLocaleTimeString("en-MY", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })}`;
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
/** Grey section band. */
const band: React.CSSProperties = {
  ...cell,
  fontWeight: 700,
  background: HEAD_BG,
};
/** A cell that has to hold several lines of typed description. */
const blockCell: React.CSSProperties = {
  ...cell,
  height: 64,
  verticalAlign: "top",
  whiteSpace: "pre-wrap",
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
            SCHEDULED WASTE DISPOSAL FORM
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
            LENOG-ISO-HSE-F09 (rev.1)
          </td>
        </tr>
      </tbody>
    </table>
  );
}

export function ScheduledWasteDocument({ waste }: { waste: ScheduledWaste }) {
  // Defensive default: the form must still print from a response that predates
  // the photos relation.
  const photos = (waste.photos ?? []).slice(0, 6);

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
            <td style={{ ...label, width: "22%" }}>Date of Disposal:</td>
            <td style={{ ...cell, width: "28%" }}>
              {longDate(waste.disposalDate)}
            </td>
            <td style={{ ...label, width: "18%" }}>Status:</td>
            <td style={{ ...cell, fontWeight: 700 }}>
              {SCHEDULED_WASTE_STATUS_LABEL[waste.status] ?? waste.status}
            </td>
          </tr>
          <tr>
            <td style={label}>Reference No:</td>
            <td style={{ ...cell, fontWeight: 700 }} colSpan={3}>
              {scheduledWasteRefNo(waste)}
            </td>
          </tr>
          <tr>
            <td style={label}>Name of Applicant:</td>
            <td style={cell} colSpan={3}>
              {waste.applicantName}
            </td>
          </tr>
          <tr>
            <td style={label}>Amount:</td>
            <td style={cell}>{formatAmount(waste)}</td>
            <td style={label}>Receiving PIC:</td>
            <td style={cell}>{waste.receivingPic ?? ""}</td>
          </tr>
        </tbody>
      </table>

      <table style={{ ...table, marginTop: 12 }}>
        <tbody>
          <tr>
            <td style={band}>Description of Disposal</td>
          </tr>
          <tr>
            <td style={blockCell}>{waste.description}</td>
          </tr>
          {waste.remark && (
            <>
              <tr>
                <td style={band}>Remark</td>
              </tr>
              <tr>
                <td style={{ ...blockCell, height: 40 }}>{waste.remark}</td>
              </tr>
            </>
          )}
        </tbody>
      </table>

      {/*
        The signature block. Always printed, whether or not the record has been
        signed: an unsigned form goes out as a sheet with an empty box to sign
        by hand, which is exactly what the paper process needs. When it has
        been signed in the app, the assigned image and the recorded name,
        position and timestamp are printed into the same box.
      */}
      <table style={{ ...table, marginTop: 12 }}>
        <tbody>
          <tr>
            <td style={band} colSpan={2}>
              Authorised By
            </td>
          </tr>
          <tr>
            <td style={{ ...label, width: "22%" }}>Signature:</td>
            <td style={{ ...cell, height: 74, verticalAlign: "middle" }}>
              {waste.signedByUserId != null && (
                <img
                  src={signatureImageUrl(waste.signedByUserId)}
                  alt=""
                  style={{ height: 56, objectFit: "contain" }}
                  // HSEMS has no shared signature store, so this image is often
                  // absent. The name and position below are the record; hide the
                  // broken image rather than printing a torn-paper icon.
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.display = "none";
                  }}
                />
              )}
            </td>
          </tr>
          <tr>
            <td style={label}>Name:</td>
            <td style={cell}>{waste.signedByName ?? ""}</td>
          </tr>
          <tr>
            <td style={label}>Position:</td>
            <td style={cell}>{waste.signedByPosition ?? ""}</td>
          </tr>
          <tr>
            <td style={label}>Date Signed:</td>
            <td style={cell}>{signedStamp(waste.signedAt)}</td>
          </tr>
        </tbody>
      </table>

      {/* Photographs sit at the foot of the sheet rather than on a page of
          their own — three across, which is the most that stays legible at
          this width. Kept out of the tables above so the controlled form's own
          layout is untouched. */}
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
                <td style={band}>Pictures of Disposal</td>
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
                src={scheduledWastePhotoUrl(p.id)}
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
