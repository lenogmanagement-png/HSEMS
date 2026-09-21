import lenogLogo from "@/assets/lenog-logo.png";
import { HSE_FORM_CODES, hseFormRefNo } from "@/lib/hse-form-ref";
import {
  SW_CHECKLIST,
  INVENTORY_STATUS_LABEL,
  INCIDENT_TYPE_LABEL,
  ACTION_SOURCE_LABEL,
  STORAGE_LIMIT_KG,
  inspectionCompliance,
  isOnHand,
  storageAge,
  eswisStatus,
  cnStatus,
  actionStatus,
  isDoeSource,
  kg,
  fmtKg,
  fmtRm,
  type SwInventory,
  type SwInspection,
  type SwIncident,
  type SwAction,
  type SwContractor,
} from "@/lib/sw-api";

/**
 * The Scheduled Waste controlled forms.
 *
 * Laid out to the same rules as the toolbox attendance form
 * (`toolbox-meeting-document.tsx`) and the disposal form
 * (`scheduled-waste-document.tsx`): the same 760px sheet, three-cell masthead
 * with the logo, title and document number, black hairline tables with grey
 * column headings, and bold white label cells. The logbook is the exception
 * in width only — it is a register with a dozen columns, so it prints on a
 * landscape sheet.
 *
 * Every form but the logbook ends in blank sign-off boxes: these are signed
 * by hand on the printed copy, the same way the toolbox sheet is.
 */

const INK = "#000000";
const HEAD_BG = "#f2f2f2";
const LINE = "#000000";
const ROW_H = 24;

const FONT = "Calibri, Carlito, Arial, sans-serif";
const SHEET: React.CSSProperties = {
  width: "760px",
  padding: "26px 30px",
  fontFamily: FONT,
  color: INK,
};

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
const label: React.CSSProperties = { ...cell, fontWeight: 700 };
const head: React.CSSProperties = {
  ...cell,
  fontWeight: 700,
  background: HEAD_BG,
  textAlign: "center",
};
const band: React.CSSProperties = { ...cell, fontWeight: 700, background: HEAD_BG };
const centre: React.CSSProperties = { ...cell, textAlign: "center" };
const blockCell: React.CSSProperties = {
  ...cell,
  height: 64,
  verticalAlign: "top",
  whiteSpace: "pre-wrap",
};

function longDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso.slice(0, 10) + "T00:00:00");
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-MY", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso.slice(0, 10) + "T00:00:00");
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" });
}

function FormHeader({ title, docNo }: { title: string; docNo: string }) {
  return (
    <table style={table}>
      <tbody>
        <tr>
          <td style={{ ...cell, width: "23%", height: 78, textAlign: "center", padding: 8 }}>
            <img src={lenogLogo} alt="Lenog" style={{ width: "92%", objectFit: "contain" }} />
          </td>
          <td style={{ ...cell, textAlign: "center", fontSize: 18, fontWeight: 700, letterSpacing: 0.3 }}>
            {title}
          </td>
          <td style={{ ...cell, width: "24%", textAlign: "center", fontSize: 9.5, lineHeight: 1.5 }}>
            Doc No:
            <br />
            {docNo} (rev.0)
          </td>
        </tr>
      </tbody>
    </table>
  );
}

/** Blank boxes signed by hand on the printed copy. */
function SignOff({ roles, compact }: { roles: string[]; compact?: boolean }) {
  return (
    <table style={{ ...table, marginTop: 16, breakInside: "avoid", pageBreakInside: "avoid" }}>
      <thead>
        <tr>
          {roles.map((r) => (
            <th key={r} style={head}>{r}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          {roles.map((r) => (
            <td key={r} style={{ ...cell, height: compact ? 46 : 60 }} />
          ))}
        </tr>
        {["Name:", "Date:"].map((l) => (
          <tr key={l}>
            {roles.map((r) => (
              <td key={r} style={{ ...cell, fontSize: 11 }}>{l}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ── Reference numbers ─────────────────────────────────────────────────── */

export const swInspectionRefNo = (r: SwInspection) =>
  hseFormRefNo(HSE_FORM_CODES.swInspection, r.inspectionDate, r.id);
export const swIncidentRefNo = (r: SwIncident) =>
  hseFormRefNo(HSE_FORM_CODES.swIncident, r.incidentDate, r.id);
export const swActionRefNo = (r: SwAction) =>
  hseFormRefNo(HSE_FORM_CODES.swAction, r.raisedDate, r.id);

/* ── Inventory logbook (list) ──────────────────────────────────────────── */

export type LogbookOptions = {
  from: string | null;
  to: string | null;
  /** "all" or only what is still physically on site. */
  scope: "all" | "on_hand";
};

/** The rows a logbook print covers, oldest first as a logbook reads. */
export function logbookRows(rows: SwInventory[], o: LogbookOptions): SwInventory[] {
  return rows
    .filter((r) => (o.scope === "on_hand" ? isOnHand(r) : true))
    .filter((r) => !o.from || r.generationDate >= o.from)
    .filter((r) => !o.to || r.generationDate <= o.to)
    .sort((a, b) => a.generationDate.localeCompare(b.generationDate) || a.id - b.id);
}

export function SwLogbookDocument({
  rows,
  options,
  contractors,
}: {
  rows: SwInventory[];
  options: LogbookOptions;
  contractors: SwContractor[];
}) {
  const name = (id: number | null) => contractors.find((c) => c.id === id)?.name ?? "";
  const onHandKg = rows.filter(isOnHand).reduce((s, r) => s + kg(r.quantityKg), 0);
  const totalKg = rows.reduce((s, r) => s + kg(r.quantityKg), 0);
  const totalCost = rows.reduce((s, r) => s + kg(r.disposalCostRm), 0);
  const period =
    options.from || options.to
      ? `${options.from ? longDate(options.from) : "Start"} – ${options.to ? longDate(options.to) : "Today"}`
      : "All records";
  const small: React.CSSProperties = { ...cell, fontSize: 10, height: 22, padding: "2px 4px" };
  const smallC: React.CSSProperties = { ...small, textAlign: "center" };
  const smallHead: React.CSSProperties = { ...head, fontSize: 10, padding: "2px 4px" };

  return (
    <div className="bg-white" style={{ ...SHEET, width: "1060px", padding: "20px 24px" }}>
      <FormHeader
        title="SCHEDULED WASTE INVENTORY LOGBOOK"
        docNo={HSE_FORM_CODES.swLogbook}
      />

      <table style={{ ...table, marginTop: 12 }}>
        <tbody>
          <tr>
            <td style={{ ...label, width: "12%" }}>Period:</td>
            <td style={{ ...cell, width: "30%" }}>{period} (by first generation date)</td>
            <td style={{ ...label, width: "12%" }}>Scope:</td>
            <td style={{ ...cell, width: "18%" }}>
              {options.scope === "on_hand" ? "On hand only" : "All batches"}
            </td>
            <td style={{ ...label, width: "12%" }}>Printed:</td>
            <td style={cell}>{longDate(new Date().toISOString())}</td>
          </tr>
          <tr>
            <td style={label}>Batches:</td>
            <td style={cell}>
              {rows.length} · {fmtKg(totalKg)} kg total
            </td>
            <td style={label}>On hand:</td>
            <td style={cell}>
              {(onHandKg / 1000).toFixed(2)} MT ({Math.round((onHandKg / STORAGE_LIMIT_KG) * 100)}% of 20 MT)
            </td>
            <td style={label}>Cost:</td>
            <td style={cell}>{totalCost ? fmtRm(totalCost) : "—"}</td>
          </tr>
        </tbody>
      </table>

      <table style={{ ...table, marginTop: 12 }}>
        <thead>
          <tr>
            <th style={{ ...smallHead, width: "3.5%" }}>No</th>
            <th style={{ ...smallHead, width: "6%" }}>SW Code</th>
            <th style={smallHead}>Waste / Container Ref</th>
            <th style={{ ...smallHead, width: "6.5%" }}>Qty (kg)</th>
            <th style={{ ...smallHead, width: "5%" }}>Cont.</th>
            <th style={{ ...smallHead, width: "7%" }}>1st Gen. Date</th>
            <th style={{ ...smallHead, width: "5.5%" }}>Days</th>
            <th style={{ ...smallHead, width: "9%" }}>Status</th>
            <th style={{ ...smallHead, width: "7%" }}>eSWIS</th>
            <th style={{ ...smallHead, width: "7%" }}>Collected</th>
            <th style={{ ...smallHead, width: "13%" }}>Transporter / Facility</th>
            <th style={{ ...smallHead, width: "9%" }}>CN No.</th>
            <th style={{ ...smallHead, width: "7%" }}>CN Closed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const age = storageAge(r);
            return (
              <tr key={r.id} style={{ breakInside: "avoid", pageBreakInside: "avoid" }}>
                <td style={smallC}>{i + 1}</td>
                <td style={{ ...smallC, fontWeight: 700 }}>{r.swCode}</td>
                <td style={small}>
                  {r.wasteName}
                  {r.containerRef ? ` / ${r.containerRef}` : ""}
                </td>
                <td style={{ ...small, textAlign: "right" }}>{fmtKg(kg(r.quantityKg))}</td>
                <td style={smallC}>{r.containerCount ?? ""}</td>
                <td style={smallC}>{shortDate(r.generationDate)}</td>
                <td style={{ ...smallC, fontWeight: isOnHand(r) && age.remaining < 0 ? 700 : 400 }}>
                  {age.days}
                </td>
                <td style={smallC}>{INVENTORY_STATUS_LABEL[r.status]}</td>
                <td style={smallC}>
                  {r.eswisNotifiedDate ? shortDate(r.eswisNotifiedDate) : eswisStatus(r)}
                </td>
                <td style={smallC}>{shortDate(r.collectionDate)}</td>
                <td style={small}>
                  {[name(r.transporterId), name(r.receiverId)].filter(Boolean).join(" / ")}
                </td>
                <td style={smallC}>{r.consignmentNoteNo ?? ""}</td>
                <td style={smallC}>
                  {r.cnClosedDate ? shortDate(r.cnClosedDate) : cnStatus(r) === "Open >30 days" ? "Open >30d" : ""}
                </td>
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr>
              <td style={{ ...centre, fontSize: 11 }} colSpan={13}>
                No batches in this period.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <p style={{ fontSize: 9.5, marginTop: 6 }}>
        Days = days stored since first generation (to collection, once collected). Limit 180 days / 20 MT
        on site — Environmental Quality (Scheduled Wastes) Regulations 2005, Reg. 9. Bold days = over 180.
      </p>

      <SignOff roles={["Prepared by", "Verified by (Competent Person)"]} />
    </div>
  );
}

/* ── Storage inspection checklist (report) ─────────────────────────────── */

const TICK = "✓";

export function SwInspectionDocument({ inspection: r }: { inspection: SwInspection }) {
  const byKey = new Map((r.items ?? []).map((i) => [i.key, i]));
  const overall = inspectionCompliance(r);
  const labelPct = inspectionCompliance(r, true);
  const pct = (n: number | null) => (n == null ? "—" : `${Math.round(n)}%`);
  let lastGroup = "";
  let n = 0;
  // Sixteen questions plus five section bands: at the standard 24px row the
  // sign-off block was pushed onto a second sheet on its own.
  const row: React.CSSProperties = { height: 21, padding: "2px 6px" };

  return (
    <div className="bg-white" style={SHEET}>
      <FormHeader
        title="SCHEDULED WASTE STORAGE INSPECTION CHECKLIST"
        docNo={HSE_FORM_CODES.swInspection}
      />

      <table style={{ ...table, marginTop: 14 }}>
        <tbody>
          <tr>
            <td style={{ ...label, width: "18%" }}>Date:</td>
            <td style={{ ...cell, width: "32%" }}>{longDate(r.inspectionDate)}</td>
            <td style={{ ...label, width: "18%" }}>Inspected by:</td>
            <td style={cell}>{r.inspectorName}</td>
          </tr>
          <tr>
            <td style={label}>Location:</td>
            <td style={cell}>{r.storageLocation ?? ""}</td>
            <td style={label}>Reference No:</td>
            <td style={{ ...cell, fontWeight: 700 }}>{swInspectionRefNo(r)}</td>
          </tr>
        </tbody>
      </table>

      <table style={{ ...table, marginTop: 14 }}>
        <thead>
          <tr>
            <th style={{ ...head, width: "6%" }}>No</th>
            <th style={head}>Item</th>
            <th style={{ ...head, width: "7%" }}>Yes</th>
            <th style={{ ...head, width: "7%" }}>No</th>
            <th style={{ ...head, width: "7%" }}>N/A</th>
            <th style={{ ...head, width: "24%" }}>Remark</th>
          </tr>
        </thead>
        <tbody>
          {SW_CHECKLIST.flatMap((c) => {
            const item = byKey.get(c.key);
            const out = [];
            if (c.group !== lastGroup) {
              lastGroup = c.group;
              out.push(
                <tr key={`g-${c.group}`}>
                  <td style={{ ...band, ...row }} colSpan={6}>{c.group}</td>
                </tr>,
              );
            }
            n += 1;
            out.push(
              <tr key={c.key} style={{ breakInside: "avoid", pageBreakInside: "avoid" }}>
                <td style={{ ...centre, ...row }}>{n}</td>
                <td style={{ ...cell, ...row, fontSize: 11.5 }}>{c.question}</td>
                <td style={{ ...centre, ...row, fontWeight: 700 }}>{item?.result === "yes" ? TICK : ""}</td>
                <td style={{ ...centre, ...row, fontWeight: 700 }}>{item?.result === "no" ? TICK : ""}</td>
                <td style={{ ...centre, ...row, fontWeight: 700 }}>{item?.result === "na" ? TICK : ""}</td>
                <td style={{ ...cell, ...row, fontSize: 11 }}>{item?.remark ?? ""}</td>
              </tr>,
            );
            return out;
          })}
        </tbody>
      </table>

      <table style={{ ...table, marginTop: 14 }}>
        <tbody>
          <tr>
            <td style={{ ...label, width: "34%" }}>Overall compliance:</td>
            <td style={{ ...cell, width: "16%", fontWeight: 700 }}>{pct(overall)}</td>
            <td style={{ ...label, width: "34%" }}>Container & label compliance:</td>
            <td style={{ ...cell, fontWeight: 700 }}>{pct(labelPct)}</td>
          </tr>
          <tr>
            <td style={band} colSpan={4}>Findings</td>
          </tr>
          <tr>
            <td style={{ ...blockCell, height: 48 }} colSpan={4}>{r.findings ?? ""}</td>
          </tr>
          <tr>
            <td style={band} colSpan={4}>Remark</td>
          </tr>
          <tr>
            <td style={{ ...blockCell, height: 32 }} colSpan={4}>{r.remark ?? ""}</td>
          </tr>
        </tbody>
      </table>
      <p style={{ fontSize: 9.5, marginTop: 6 }}>
        Compliance = Yes ÷ (Yes + No); N/A excluded. Container & label = items marked in the Containers
        and Labelling sections.
      </p>

      <SignOff roles={["Inspected by", "Verified by (Competent Person)"]} compact />
    </div>
  );
}

/* ── Spill / incident report ───────────────────────────────────────────── */

export function SwIncidentDocument({ incident: r }: { incident: SwIncident }) {
  return (
    <div className="bg-white" style={SHEET}>
      <FormHeader
        title="SCHEDULED WASTE SPILL / INCIDENT REPORT"
        docNo={HSE_FORM_CODES.swIncident}
      />

      <table style={{ ...table, marginTop: 14 }}>
        <tbody>
          <tr>
            <td style={{ ...label, width: "20%" }}>Reference No:</td>
            <td style={{ ...cell, fontWeight: 700 }} colSpan={3}>{swIncidentRefNo(r)}</td>
          </tr>
          <tr>
            <td style={label}>Date:</td>
            <td style={{ ...cell, width: "30%" }}>{longDate(r.incidentDate)}</td>
            <td style={{ ...label, width: "20%" }}>Type:</td>
            <td style={cell}>{INCIDENT_TYPE_LABEL[r.type]}</td>
          </tr>
          <tr>
            <td style={label}>Location:</td>
            <td style={cell}>{r.location ?? ""}</td>
            <td style={label}>SW Code:</td>
            <td style={cell}>{r.swCode ?? ""}</td>
          </tr>
          <tr>
            <td style={label}>Quantity (kg):</td>
            <td style={cell}>{r.quantityKg ? fmtKg(kg(r.quantityKg)) : ""}</td>
            <td style={label}>Reported by:</td>
            <td style={cell}>{r.reportedBy ?? ""}</td>
          </tr>
          <tr>
            <td style={label}>Status:</td>
            <td style={{ ...cell, fontWeight: 700 }} colSpan={3}>
              {r.status === "open" ? "Open" : "Closed"}
            </td>
          </tr>
        </tbody>
      </table>

      <table style={{ ...table, marginTop: 14 }}>
        <tbody>
          <tr>
            <td style={band}>Description of Incident</td>
          </tr>
          <tr>
            <td style={{ ...blockCell, height: 130 }}>{r.description}</td>
          </tr>
          <tr>
            <td style={band}>Immediate / Corrective Action Taken</td>
          </tr>
          <tr>
            <td style={{ ...blockCell, height: 130 }}>{r.actionTaken ?? ""}</td>
          </tr>
        </tbody>
      </table>

      <SignOff roles={["Reported by", "Reviewed by (HSE)", "Verified by (Competent Person)"]} />
    </div>
  );
}

/* ── Corrective / DOE action report ────────────────────────────────────── */

export function SwActionDocument({ action: r }: { action: SwAction }) {
  const doe = isDoeSource(r.source);
  return (
    <div className="bg-white" style={SHEET}>
      <FormHeader
        title={doe ? "SCHEDULED WASTE DOE COMPLIANCE ACTION REPORT" : "SCHEDULED WASTE CORRECTIVE ACTION REPORT"}
        docNo={HSE_FORM_CODES.swAction}
      />

      <table style={{ ...table, marginTop: 14 }}>
        <tbody>
          <tr>
            <td style={{ ...label, width: "20%" }}>Reference No:</td>
            <td style={{ ...cell, fontWeight: 700, width: "30%" }}>{swActionRefNo(r)}</td>
            <td style={{ ...label, width: "20%" }}>Source Ref:</td>
            <td style={cell}>{r.reference ?? ""}</td>
          </tr>
          <tr>
            <td style={label}>Source:</td>
            <td style={cell}>{ACTION_SOURCE_LABEL[r.source]}</td>
            <td style={label}>Date Raised:</td>
            <td style={cell}>{longDate(r.raisedDate)}</td>
          </tr>
          <tr>
            <td style={label}>PIC:</td>
            <td style={cell}>{r.pic ?? ""}</td>
            <td style={label}>Due Date:</td>
            <td style={cell}>{longDate(r.dueDate)}</td>
          </tr>
          <tr>
            <td style={label}>Status:</td>
            <td style={{ ...cell, fontWeight: 700 }}>{actionStatus(r)}</td>
            <td style={label}>Date Closed:</td>
            <td style={cell}>{longDate(r.closedDate)}</td>
          </tr>
        </tbody>
      </table>

      <table style={{ ...table, marginTop: 14 }}>
        <tbody>
          <tr>
            <td style={band}>{doe ? "DOE Finding / Requirement" : "Finding / Non-conformance"}</td>
          </tr>
          <tr>
            <td style={{ ...blockCell, height: 110 }}>{r.finding}</td>
          </tr>
          <tr>
            <td style={band}>Corrective Action</td>
          </tr>
          <tr>
            <td style={{ ...blockCell, height: 110 }}>{r.action ?? ""}</td>
          </tr>
          <tr>
            <td style={band}>Verification / Remark</td>
          </tr>
          <tr>
            <td style={{ ...blockCell, height: 70 }}>{r.remark ?? ""}</td>
          </tr>
        </tbody>
      </table>

      <SignOff roles={["Raised by", "Action by (PIC)", "Verified & Closed by"]} />
    </div>
  );
}
