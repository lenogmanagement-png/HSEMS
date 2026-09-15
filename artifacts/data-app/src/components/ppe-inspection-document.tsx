import { Fragment } from "react";
import { PPE_CHECKLIST, PPE_ITEM_LABELS, ppeItemLabel, romanise } from "@/lib/ppe-checklist";
import {
  ppeItemPhotoUrl,
  ppeRefNo,
  type InspectionRecord,
  type PpeInspectionManpowerRecord,
} from "@/lib/inspection-api";
import lenogLogo from "@/assets/lenog-logo.png";

/**
 * Printable PPE inspection checklist — LENOG-ISO-HSE-F28 (rev.1), laid out to
 * match the controlled Word template it replaces, down to the grey spacer row
 * between sections and the three separate compliance columns.
 *
 * The template is **one sheet per worker**: its header block pairs the
 * inspection's Date/Time/Area/Location with that one person's Name/IC/
 * Position. So this renders a complete form per person rather than a shared
 * header and a stack of blocks, and page-breaks between them. An inspection
 * covering six people prints as six sheets, which is what gets signed.
 */

const INK = "#000000";
const HEAD_BG = "#d9d9d9";
const BAND_BG = "#bfbfbf";
const LINE = "#000000";

const DOC_CODE = "LENOG-ISO-HSE-F28";

/**
 * The record's running number, without repeating the form code printed
 * directly above it. An overridden ref that does not start with the code is
 * shown whole — it could be anything, and truncating it would lose it.
 */
function shortRef(refNo: string): string {
  return refNo.startsWith(`${DOC_CODE}-`) ? refNo.slice(DOC_CODE.length + 1) : refNo;
}

const COMPLIANCE_COLUMNS: { value: string; label: string }[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "na", label: "NA" },
];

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
  fontSize: 10.5,
  verticalAlign: "middle",
};
const label: React.CSSProperties = { ...cell, fontWeight: 700 };
const cellCentre: React.CSSProperties = { ...cell, textAlign: "center" };
const head: React.CSSProperties = {
  ...cell,
  fontWeight: 700,
  background: HEAD_BG,
  textAlign: "center",
};
/** The section heading row: number and title, white, spanning the tick columns. */
const sectionRow: React.CSSProperties = { ...cell, fontWeight: 700 };
/** The grey rule the template puts between sections. */
const spacer: React.CSSProperties = {
  border: `1px solid ${LINE}`,
  background: BAND_BG,
  height: 9,
  padding: 0,
};

/** The banner every sheet carries, page 1 and page 2 alike on the template. */
function FormHeader({ refNo }: { refNo: string }) {
  return (
    <table style={table}>
      <tbody>
        <tr>
          <td
            style={{
              ...cell,
              width: "22%",
              height: 72,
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
              fontSize: 14,
              fontWeight: 700,
              lineHeight: 1.7,
            }}
          >
            PERSONAL PROTECTIVE EQUIPMENT
            <br />
            INSPECTION CHECKLIST
          </td>
          <td
            style={{
              ...cell,
              width: "24%",
              textAlign: "center",
              fontSize: 9,
              lineHeight: 1.5,
            }}
          >
            Doc No:
            <br />
            {DOC_CODE}
            <br />
            (rev.1)
            {/* Not on the paper template, but this is the number the register
                files the record under — printing it is what makes a returned
                sheet traceable back to a row. */}
            <br />
            <span style={{ fontSize: 8 }}>Ref: {shortRef(refNo)}</span>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

/** Date/Time/Area/Location beside the one worker this sheet is about. */
function DetailsBlock({
  inspection,
  person,
}: {
  inspection: InspectionRecord;
  person: PpeInspectionManpowerRecord;
}) {
  const rows: [string, string, string, string][] = [
    ["Date", longDate(inspection.inspectionDate), "Employee details", ""],
    ["Time", inspection.inspectionTime ?? "", "Name:", person.name],
    ["Area", inspection.area ?? "", "IC:", person.nric],
    ["Location", inspection.location ?? "", "Position:", person.position ?? ""],
  ];

  return (
    <table style={{ ...table, marginTop: 12 }}>
      <tbody>
        <tr>
          <td style={{ ...head, height: 18 }} colSpan={4}>
            LENOG SDN BHD
          </td>
        </tr>
        {rows.map(([leftLabel, leftValue, rightLabel, rightValue], i) => (
          <tr key={leftLabel}>
            <td style={{ ...label, width: "12%", height: 18 }}>{leftLabel}</td>
            <td style={{ ...cell, width: "38%" }}>{leftValue}</td>
            {/* Row 0's right half is the "Employee details" heading, which the
                template spans across both right-hand columns. */}
            {i === 0 ? (
              <td style={label} colSpan={2}>
                {rightLabel}
              </td>
            ) : (
              <>
                <td style={{ ...label, width: "13%" }}>{rightLabel}</td>
                <td style={cell}>{rightValue}</td>
              </>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One item row: description, the three tick columns, and the remark. */
function ItemRow({
  numeral,
  description,
  compliance,
  remark,
  italic,
}: {
  numeral: string;
  description: string;
  compliance: string | null;
  remark: string;
  italic?: boolean;
}) {
  return (
    <tr>
      <td style={{ ...cellCentre, height: 18 }}>{numeral}</td>
      <td style={{ ...cell, ...(italic ? { fontStyle: "italic" } : null) }}>
        {description}
      </td>
      {COMPLIANCE_COLUMNS.map((c) => (
        <td key={c.value} style={{ ...cellCentre, fontWeight: 700 }}>
          {compliance === c.value ? "✓" : ""}
        </td>
      ))}
      <td style={cell}>{remark}</td>
    </tr>
  );
}

/** The reference-pictures box the template ends the checklist with. */
function PicturesBox({
  snapshots,
}: {
  snapshots: PpeInspectionManpowerRecord["items"];
}) {
  return (
    <table style={{ ...table, marginTop: -1 }}>
      <tbody>
        <tr>
          <td style={{ ...cell, height: snapshots.length ? undefined : 170, verticalAlign: "top" }}>
            Pictures for reference:
            {snapshots.length > 0 && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, 1fr)",
                  gap: 6,
                  marginTop: 6,
                }}
              >
                {snapshots.map((item) => (
                  <div key={item.id}>
                    <img
                      src={ppeItemPhotoUrl(item.id)}
                      alt={item.itemKey}
                      style={{
                        width: "100%",
                        height: 130,
                        objectFit: "cover",
                        border: `1px solid ${LINE}`,
                      }}
                    />
                    {/* A photo of a finding means nothing detached from the
                        item it evidences, so every one is captioned. */}
                    <p style={{ fontSize: 8, marginTop: 2, lineHeight: 1.3 }}>
                      {ppeItemLabel(item.itemKey)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

/** One complete F28 sheet, for one worker. */
function PersonSheet({
  inspection,
  person,
  isLast,
}: {
  inspection: InspectionRecord;
  person: PpeInspectionManpowerRecord;
  isLast: boolean;
}) {
  const byKey = new Map(person.items.map((i) => [i.itemKey, i]));
  // Answers whose question F28 dropped still print — the checklist keys are
  // append-only, and a form must read back as it was actually filled in.
  const retired = person.items.filter((i) => !PPE_ITEM_LABELS[i.itemKey]);
  const snapshots = person.items.filter((i) => i.photoFileName);

  return (
    <div
      style={{
        breakAfter: isLast ? "auto" : "page",
        pageBreakAfter: isLast ? "auto" : "always",
      }}
    >
      <FormHeader refNo={ppeRefNo(inspection)} />
      <DetailsBlock inspection={inspection} person={person} />

      <table style={{ ...table, marginTop: 12 }}>
        <colgroup>
          <col style={{ width: "6%" }} />
          <col style={{ width: "48%" }} />
          <col style={{ width: "6%" }} />
          <col style={{ width: "6%" }} />
          <col style={{ width: "6%" }} />
          <col style={{ width: "28%" }} />
        </colgroup>
        <thead>
          <tr>
            <th rowSpan={2} style={head}>
              No
            </th>
            <th rowSpan={2} style={head}>
              Descriptions
            </th>
            <th colSpan={3} style={head}>
              Compliance
            </th>
            <th rowSpan={2} style={head}>
              Remarks
            </th>
          </tr>
          <tr>
            {COMPLIANCE_COLUMNS.map((c) => (
              <th key={c.value} style={head}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {PPE_CHECKLIST.map((group, gIndex) => (
            <Fragment key={group.key}>
              {gIndex > 0 && (
                <tr>
                  <td style={spacer} colSpan={6} />
                </tr>
              )}
              <tr>
                <td style={{ ...sectionRow, textAlign: "center", height: 18 }}>
                  {gIndex + 1}
                </td>
                <td style={sectionRow} colSpan={5}>
                  {group.title}
                </td>
              </tr>
              {group.items.map((item, iIndex) => {
                const answer = byKey.get(item.key);
                return (
                  <ItemRow
                    key={item.key}
                    numeral={`${romanise(iIndex + 1)}.`}
                    description={item.label}
                    compliance={answer?.compliance ?? null}
                    remark={answer?.remark ?? ""}
                  />
                );
              })}
            </Fragment>
          ))}

          {retired.length > 0 && (
            <>
              <tr>
                <td style={spacer} colSpan={6} />
              </tr>
              <tr>
                <td style={{ ...sectionRow, textAlign: "center" }} />
                <td style={sectionRow} colSpan={5}>
                  Recorded against earlier revisions of this form
                </td>
              </tr>
              {retired.map((answer) => (
                <ItemRow
                  key={answer.id}
                  numeral=""
                  description={ppeItemLabel(answer.itemKey)}
                  compliance={answer.compliance}
                  remark={answer.remark ?? ""}
                  italic
                />
              ))}
            </>
          )}
        </tbody>
      </table>

      <PicturesBox snapshots={snapshots} />

      <table style={{ ...table, marginTop: 26 }}>
        <tbody>
          <tr>
            <td style={{ ...cell, width: "50%", height: 92, verticalAlign: "top" }}>
              Prepared by:
              <div style={{ marginTop: 46, fontSize: 9.5 }}>
                {inspection.preparedBy ?? inspection.ledBy ?? inspection.inspectedBy ?? ""}
              </div>
            </td>
            <td style={{ ...cell, height: 92, verticalAlign: "top" }}>Reviewed by:</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function PpeInspectionDocument({
  inspection,
  people,
}: {
  inspection: InspectionRecord;
  people: PpeInspectionManpowerRecord[];
}) {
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
      {people.map((person, index) => (
        <PersonSheet
          key={person.id}
          inspection={inspection}
          person={person}
          isLast={index === people.length - 1}
        />
      ))}
    </div>
  );
}
