import { Fragment } from "react";
import { SITE_CHECKLIST, SITE_ITEM_LABELS } from "@/lib/site-inspection-checklist";
import {
  siteFindingPhotoUrl,
  siteRefNo,
  type InspectionRecord,
  type SiteInspectionItemRecord,
  type SiteInspectionFindingRecord,
} from "@/lib/inspection-api";
import lenogLogo from "@/assets/lenog-logo.png";

/**
 * Printable site inspection form, in the same house style as the toolbox
 * attendance sheet and the PPE form: the same header band, detail table, grey
 * column headings and hairline borders.
 *
 * The audit findings print two across, as the paper form lays them out — two
 * different findings side by side, each a self-contained block.
 */

const INK = "#000000";
const HEAD_BG = "#f2f2f2";
const LINE = "#000000";
const ROW_H = 22;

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

const COMPLIANCE_LABEL: Record<string, string> = { yes: "Yes", no: "No", na: "N/A" };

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
  verticalAlign: "middle",
};
const label: React.CSSProperties = { ...cell, fontWeight: 700 };
const head: React.CSSProperties = {
  ...cell,
  fontWeight: 700,
  background: HEAD_BG,
  textAlign: "center",
};
const cellCentre: React.CSSProperties = { ...cell, textAlign: "center" };
const band: React.CSSProperties = { ...cell, fontWeight: 700, background: HEAD_BG };
/** Findings hold paragraphs, so their cells grow rather than sitting at ROW_H. */
const findingCell: React.CSSProperties = {
  ...cell,
  height: "auto",
  verticalAlign: "top",
};

function romanise(n: number): string {
  return ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"][n - 1] ?? String(n);
}

function FormHeader() {
  return (
    <table style={table}>
      <tbody>
        <tr>
          <td style={{ ...cell, width: "23%", height: 78, textAlign: "center", padding: 8 }}>
            <img src={lenogLogo} alt="Lenog" style={{ width: "92%", objectFit: "contain" }} />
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
            SITE INSPECTION FORM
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
            LENOG-ISO-HSE-F05 (rev.1)
          </td>
        </tr>
      </tbody>
    </table>
  );
}

/** One audit finding, sized to sit in half the page width. */
function FindingBlock({
  finding,
  index,
}: {
  finding: SiteInspectionFindingRecord;
  index: number;
}) {
  const photosOf = (kind: "finding" | "corrective") =>
    (finding.photos ?? []).filter((p) => p.kind === kind);

  const pictures = (kind: "finding" | "corrective") => {
    const list = photosOf(kind);
    if (list.length === 0) return null;
    return (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 4, marginTop: 4 }}>
        {list.map((p) => (
          <img
            key={p.id}
            src={siteFindingPhotoUrl(p.id)}
            alt={p.originalName ?? ""}
            style={{ width: "100%", height: 90, objectFit: "cover", border: `1px solid ${LINE}` }}
          />
        ))}
      </div>
    );
  };

  return (
    <table style={{ ...table, breakInside: "avoid", pageBreakInside: "avoid" }}>
      <tbody>
        <tr>
          <td style={band} colSpan={2}>
            Audit Finding {index + 1}
          </td>
        </tr>
        <tr>
          <td style={{ ...label, width: "38%" }}>Location</td>
          <td style={cell}>{finding.location ?? ""}</td>
        </tr>
        <tr>
          <td style={label}>Date</td>
          <td style={cell}>{longDate(finding.findingDate)}</td>
        </tr>
        <tr>
          <td style={label} colSpan={2}>
            Finding
          </td>
        </tr>
        <tr>
          <td style={findingCell} colSpan={2}>
            {finding.finding}
            {pictures("finding")}
          </td>
        </tr>
        <tr>
          <td style={label}>Issued By</td>
          <td style={cell}>{finding.issuedBy ?? ""}</td>
        </tr>
        <tr>
          <td style={label} colSpan={2}>
            Corrective Action
          </td>
        </tr>
        <tr>
          <td style={findingCell} colSpan={2}>
            {finding.correctiveAction ?? ""}
            {pictures("corrective")}
          </td>
        </tr>
        <tr>
          <td style={label}>Action Party</td>
          <td style={cell}>{finding.actionParty ?? ""}</td>
        </tr>
        <tr>
          <td style={label}>Status</td>
          <td style={{ ...cell, fontWeight: 700, textTransform: "capitalize" }}>
            {finding.status}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

export function SiteInspectionDocument({
  inspection,
  items,
  findings,
}: {
  inspection: InspectionRecord;
  items: SiteInspectionItemRecord[];
  findings: SiteInspectionFindingRecord[];
}) {
  const byKey = new Map(items.map((i) => [i.itemKey, i]));
  const orphans = items.filter((i) => !SITE_ITEM_LABELS[i.itemKey]);
  const nonCompliant = items.filter((i) => i.compliance === "no").length;

  // Two findings to a row, as the form lays them out. Paired here rather than
  // with a CSS grid so each pair stays on one printed row.
  const findingPairs: SiteInspectionFindingRecord[][] = [];
  for (let i = 0; i < findings.length; i += 2) {
    findingPairs.push(findings.slice(i, i + 2));
  }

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
            <td style={{ ...cell, width: "23%" }}>{longDate(inspection.inspectionDate)}</td>
            <td style={{ ...label, width: "10%" }}>Time:</td>
            <td style={{ ...cell, width: "10%" }}>{inspection.inspectionTime ?? ""}</td>
            <td style={{ ...label, width: "12%" }}>Location:</td>
            <td style={cell}>{inspection.location ?? ""}</td>
          </tr>
          <tr>
            <td style={{ ...label, verticalAlign: "top", height: "auto" }} colSpan={2}>Project Title:</td>
            <td style={{ ...cell, height: "auto", fontWeight: 700, whiteSpace: "pre-wrap", overflowWrap: "anywhere", verticalAlign: "top" }} colSpan={4}
              data-project-title>
              {inspection.projectTitle?.trim() || "—"}
            </td>
          </tr>
          <tr>
            <td style={label} colSpan={2}>
              Reference No:
            </td>
            <td style={{ ...cell, fontWeight: 700 }} colSpan={4}>
              {siteRefNo(inspection)}
            </td>
          </tr>
          <tr>
            <td style={label} colSpan={2}>
              Led By:
            </td>
            <td style={cell} colSpan={4}>
              {inspection.ledBy ?? inspection.inspectedBy ?? ""}
            </td>
          </tr>
          <tr>
            <td style={label} colSpan={2}>
              Result:
            </td>
            <td style={{ ...cell, fontWeight: 700 }} colSpan={4}>
              {inspection.result === "pass" ? "PASS" : "FAIL"} — {nonCompliant}{" "}
              non-compliance{nonCompliant === 1 ? "" : "s"} out of {items.length}{" "}
              item{items.length === 1 ? "" : "s"} checked; {findings.length} audit
              finding{findings.length === 1 ? "" : "s"}
            </td>
          </tr>
        </tbody>
      </table>

      <table style={{ ...table, marginTop: 14 }}>
        <thead>
          <tr>
            <th style={{ ...head, width: "6%" }}>No</th>
            <th style={head}>Item</th>
            <th style={{ ...head, width: "13%" }}>Compliance</th>
            <th style={{ ...head, width: "26%" }}>Remark</th>
          </tr>
        </thead>
        <tbody>
          {SITE_CHECKLIST.map((group, gIndex) => (
            <Fragment key={group.key}>
              <tr>
                <td style={{ ...band, textAlign: "center" }}>{gIndex + 1}</td>
                <td style={band} colSpan={3}>
                  {group.title}
                </td>
              </tr>
              {group.items.map((item, iIndex) => {
                const answer = byKey.get(item.key);
                return (
                  <tr key={item.key}>
                    <td style={cellCentre}>{romanise(iIndex + 1)}</td>
                    <td style={cell}>{item.label}</td>
                    <td
                      style={{
                        ...cellCentre,
                        fontWeight: answer?.compliance === "no" ? 700 : 400,
                      }}
                    >
                      {answer ? COMPLIANCE_LABEL[answer.compliance] ?? answer.compliance : ""}
                    </td>
                    <td style={cell}>{answer?.remark ?? ""}</td>
                  </tr>
                );
              })}
            </Fragment>
          ))}
          {orphans.map((answer) => (
            <tr key={answer.id}>
              <td style={cellCentre} />
              <td style={{ ...cell, fontStyle: "italic" }}>
                {answer.itemKey} (item no longer on the form)
              </td>
              <td style={cellCentre}>
                {COMPLIANCE_LABEL[answer.compliance] ?? answer.compliance}
              </td>
              <td style={cell}>{answer.remark ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {findings.length > 0 && (
        <>
          <table style={{ ...table, marginTop: 16 }}>
            <tbody>
              <tr>
                <td style={{ ...band, textAlign: "center", fontSize: 12 }}>
                  AUDIT FINDINGS
                </td>
              </tr>
            </tbody>
          </table>

          {findingPairs.map((pair, rowIndex) => (
            <div
              key={rowIndex}
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(2, 1fr)",
                gap: 8,
                marginTop: 8,
                breakInside: "avoid",
                pageBreakInside: "avoid",
              }}
            >
              {pair.map((finding, colIndex) => (
                <FindingBlock
                  key={finding.id}
                  finding={finding}
                  index={rowIndex * 2 + colIndex}
                />
              ))}
              {/* Keeps a lone finding at half width rather than letting it
                  stretch across the page and break the two-column rhythm. */}
              {pair.length === 1 && <div />}
            </div>
          ))}
        </>
      )}

      <table style={{ ...table, marginTop: 20 }}>
        <tbody>
          <tr>
            <td style={{ ...head, width: "50%" }}>Prepared By</td>
            <td style={head}>Acknowledged By</td>
          </tr>
          <tr>
            <td style={{ ...cell, height: 64, verticalAlign: "bottom" }}>
              Name: {inspection.preparedBy ?? inspection.ledBy ?? ""}
            </td>
            <td style={{ ...cell, height: 64, verticalAlign: "bottom" }}>Name:</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
