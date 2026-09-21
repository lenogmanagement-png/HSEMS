import { useState } from "react";
import {
  Printer,
  Boxes,
  ClipboardCheck,
  Truck,
  GraduationCap,
  Droplets,
  ListChecks,
} from "lucide-react";
import { KpiRow, KpiTile } from "@/components/report-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  SwRegisterPage,
  ToneBadge,
  ReportPreviewDialog,
  type RegisterConfig,
} from "@/components/sw-register";
import {
  SwLogbookDocument,
  SwInspectionDocument,
  SwIncidentDocument,
  SwActionDocument,
  logbookRows,
  swInspectionRefNo,
  swIncidentRefNo,
  swActionRefNo,
  type LogbookOptions,
} from "@/components/sw-documents";
import {
  SW_CHECKLIST,
  INVENTORY_STATUS_LABEL,
  CONTRACTOR_ROLE_LABEL,
  PERSONNEL_ROLE_LABEL,
  INCIDENT_TYPE_LABEL,
  ACTION_SOURCE_LABEL,
  STORAGE_LIMIT_DAYS,
  STORAGE_LIMIT_KG,
  inspectionCompliance,
  isOnHand,
  storageAge,
  eswisStatus,
  cnStatus,
  validity,
  trainingStatus,
  actionStatus,
  isDoeSource,
  kg,
  fmtKg,
  fmtRm,
  fmtDate,
  daysSince,
  type SwInspection,
  type SwCheckResult,
  type SwInventory,
  type SwContractor,
} from "@/lib/sw-api";
import { cn } from "@/lib/utils";

/**
 * The Scheduled Waste registers. Each is a config for SwRegisterPage; the
 * rules behind every derived status live in lib/sw-api.ts, shared with the
 * SW dashboard.
 */

const opts = <T extends string>(labels: Record<T, string>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const pct = (n: number | null) => (n == null ? "—" : `${Math.round(n)}%`);

/* ── Inventory logbook ─────────────────────────────────────────────────── */

/**
 * The logbook prints as a list, not per batch: choose a period (by first
 * generation date) and whether to include batches already collected.
 */
function LogbookReportButton({
  rows,
  contractors,
}: {
  rows: SwInventory[];
  contractors: SwContractor[];
}) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<LogbookOptions>({ from: null, to: null, scope: "all" });
  const selected = logbookRows(rows, options);
  const set = (patch: Partial<LogbookOptions>) => setOptions((o) => ({ ...o, ...patch }));
  const title = `SW Inventory Logbook ${options.from ?? ""}${options.to ? ` to ${options.to}` : ""}`.trim();

  return (
    <>
      <Button size="sm" variant="outline" className="h-8 gap-1.5 text-[11px]" onClick={() => setOpen(true)}>
        <Printer className="w-3.5 h-3.5" /> Generate Logbook
      </Button>
      {open && (
        <ReportPreviewDialog
          kind="sw-logbook"
          title={title}
          wide
          onClose={() => setOpen(false)}
          controls={
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <Label className="text-xs">From (1st generation)</Label>
                <Input type="date" className="h-8 text-xs w-[150px]" value={options.from ?? ""} onChange={(e) => set({ from: e.target.value || null })} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">To</Label>
                <Input type="date" className="h-8 text-xs w-[150px]" value={options.to ?? ""} onChange={(e) => set({ to: e.target.value || null })} />
              </div>
              <div className="flex rounded-md border overflow-hidden h-8" role="radiogroup" aria-label="Scope">
                {(["all", "on_hand"] as const).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    role="radio"
                    aria-checked={options.scope === sc}
                    onClick={() => set({ scope: sc })}
                    className={cn(
                      "px-3 text-xs",
                      options.scope === sc ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                    )}
                  >
                    {sc === "all" ? "All batches" : "On hand only"}
                  </button>
                ))}
              </div>
              <span className="text-xs text-muted-foreground pb-1.5">{selected.length} batches</span>
            </div>
          }
        >
          <SwLogbookDocument rows={selected} options={options} contractors={contractors} />
        </ReportPreviewDialog>
      )}
    </>
  );
}

const inventoryConfig: RegisterConfig<"inventory"> = {
  register: "inventory",
  title: "SW Inventory Logbook",
  noun: "batch",
  icon: <Boxes className="w-5 h-5" />,
  description:
    "One row per container or batch of one SW code, from first generation to receipt by the facility. Quantity is always in kg.",
  defaults: () => ({ status: "in_storage", generationDate: todayIso() }),
  fields: [
    { key: "swCode", label: "SW code", type: "text", required: true, placeholder: "e.g. SW305" },
    { key: "wasteName", label: "Waste description", type: "text", required: true, placeholder: "e.g. Spent lubricating oil" },
    { key: "sourceProcess", label: "Source / process", type: "text" },
    { key: "storageLocation", label: "Storage location", type: "text" },
    { key: "containerRef", label: "Container / batch ref", type: "text" },
    { key: "containerType", label: "Container type", type: "text", placeholder: "e.g. 200 L steel drum" },
    { key: "containerCount", label: "No. of containers", type: "int" },
    { key: "quantityKg", label: "Quantity (kg)", type: "decimal", required: true },
    { key: "generationDate", label: "First generation date", type: "date", required: true, hint: `Starts the ${STORAGE_LIMIT_DAYS}-day storage clock.` },
    { key: "status", label: "Status", type: "select", required: true, options: opts(INVENTORY_STATUS_LABEL) },
    { key: "eswisNotifiedDate", label: "eSWIS notified on", type: "date", hint: "Leave blank until notified in eSWIS." },
    { key: "collectionDate", label: "Collection date", type: "date" },
    { key: "transporterId", label: "Transporter", type: "contractor" },
    { key: "receiverId", label: "Receiving facility", type: "contractor" },
    { key: "consignmentNoteNo", label: "Consignment note no.", type: "text" },
    { key: "cnClosedDate", label: "CN closed on", type: "date", hint: "Facility's copy returned." },
    { key: "disposalCostRm", label: "Disposal cost (RM)", type: "decimal", hint: "Collection + transport + recovery/disposal." },
    { key: "remark", label: "Remark", type: "textarea" },
  ],
  columns: [
    { header: "SW code", cell: (r) => <span className="font-semibold">{r.swCode}</span> },
    { header: "Waste", cell: (r) => <span>{r.wasteName}{r.containerRef && <span className="text-muted-foreground"> · {r.containerRef}</span>}</span> },
    { header: "Qty (kg)", className: "text-right tabular-nums", cell: (r) => fmtKg(kg(r.quantityKg)) },
    { header: "Generated", cell: (r) => fmtDate(r.generationDate) },
    {
      header: "Days stored",
      className: "text-right tabular-nums",
      cell: (r) => {
        const a = storageAge(r);
        return isOnHand(r) ? (
          <ToneBadge tone={a.tone} label={a.remaining < 0 ? `${a.days} (over by ${-a.remaining})` : `${a.days} · ${a.remaining} left`} />
        ) : (
          <span className="text-muted-foreground">{a.days}</span>
        );
      },
    },
    { header: "Status", cell: (r) => <ToneBadge label={INVENTORY_STATUS_LABEL[r.status]} /> },
    { header: "eSWIS", cell: (r) => <ToneBadge label={eswisStatus(r)} /> },
    { header: "CN", cell: (r) => (<div className="space-y-0.5"><ToneBadge label={cnStatus(r)} />{r.consignmentNoteNo && <div className="text-[10px] text-muted-foreground">{r.consignmentNoteNo}</div>}</div>) },
    { header: "Transporter → Facility", cell: (r, { contractors }) => {
      const name = (id: number | null) => contractors.find((c) => c.id === id)?.name ?? "—";
      return r.transporterId || r.receiverId ? `${name(r.transporterId)} → ${name(r.receiverId)}` : "—";
    } },
    { header: "Cost", className: "text-right tabular-nums", cell: (r) => (r.disposalCostRm ? fmtRm(kg(r.disposalCostRm)) : "—") },
  ],
  searchText: (r) => [r.swCode, r.wasteName, r.containerRef, r.consignmentNoteNo, r.storageLocation],
  headerActions: (rows, { contractors }) => (
    <LogbookReportButton rows={rows} contractors={contractors} />
  ),
  kpis: (rows) => {
    const onHand = rows.filter(isOnHand);
    const totalKg = onHand.reduce((s, r) => s + kg(r.quantityKg), 0);
    const over = onHand.filter((r) => storageAge(r).remaining < 0).length;
    const near = onHand.filter((r) => { const x = storageAge(r).remaining; return x >= 0 && x <= 30; }).length;
    const openCn = rows.filter((r) => cnStatus(r).startsWith("Open")).length;
    const eswisOverdue = rows.filter((r) => r.status !== "completed" && eswisStatus(r) === "Overdue").length;
    const share = (totalKg / STORAGE_LIMIT_KG) * 100;
    return (
      <KpiRow cols={5}>
        <KpiTile label="On hand" value={`${(totalKg / 1000).toFixed(2)} MT`} sub={`${Math.round(share)}% of 20 MT limit`} accent={share >= 90 ? "red" : share >= 70 ? "amber" : "teal"} />
        <KpiTile label="Batches on hand" value={onHand.length} sub="In storage or awaiting collection" accent="blue" />
        <KpiTile label="Over 180 days" value={over} sub={`${near} more within 30 days`} accent={over ? "red" : near ? "amber" : "green"} />
        <KpiTile label="Open CN" value={openCn} sub="Awaiting facility's copy" accent="purple" />
        <KpiTile label="eSWIS overdue" value={eswisOverdue} sub="Not notified within 30 days" accent={eswisOverdue ? "red" : "green"} />
      </KpiRow>
    );
  },
};

/* ── Storage inspection checklist ──────────────────────────────────────── */

const RESULT_LABEL: Record<SwCheckResult, string> = { yes: "Yes", no: "No", na: "N/A" };

function Checklist({
  value,
  onChange,
}: {
  value: SwInspection["items"];
  onChange: (v: SwInspection["items"]) => void;
}) {
  const byKey = new Map(value.map((i) => [i.key, i]));
  const set = (key: string, patch: Partial<SwInspection["items"][number]>) => {
    const current = byKey.get(key) ?? { key, result: "yes" as const };
    const next = { ...current, ...patch };
    onChange([...value.filter((i) => i.key !== key), next]);
  };
  let lastGroup = "";
  return (
    <div className="rounded-md border divide-y">
      {SW_CHECKLIST.map((c) => {
        const item = byKey.get(c.key);
        const header = c.group !== lastGroup ? c.group : null;
        lastGroup = c.group;
        return (
          <div key={c.key}>
            {header && (
              <div className="px-3 py-1.5 bg-muted/50 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {header}
              </div>
            )}
            <div className="px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-2">
              <span className="flex-1 text-xs">{c.question}</span>
              <div className="flex gap-1 shrink-0" role="radiogroup" aria-label={c.question}>
                {(["yes", "no", "na"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={item?.result === r}
                    onClick={() => set(c.key, { result: r })}
                    className={cn(
                      "h-7 px-2.5 rounded-md border text-[11px] font-medium transition-colors",
                      item?.result === r
                        ? r === "yes"
                          ? "bg-emerald-600 text-white border-emerald-600"
                          : r === "no"
                            ? "bg-red-600 text-white border-red-600"
                            : "bg-muted-foreground text-background border-muted-foreground"
                        : "hover:bg-muted",
                    )}
                  >
                    {RESULT_LABEL[r]}
                  </button>
                ))}
              </div>
            </div>
            {item?.result === "no" && (
              <div className="px-3 pb-2">
                <input
                  value={item.remark ?? ""}
                  onChange={(e) => set(c.key, { remark: e.target.value })}
                  placeholder="What was wrong?"
                  className="w-full h-8 rounded-md border bg-background px-2 text-xs"
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const inspectionConfig: RegisterConfig<"inspections"> = {
  register: "inspections",
  title: "SW Storage Inspection",
  noun: "inspection",
  icon: <ClipboardCheck className="w-5 h-5" />,
  description:
    "Checklist inspection of the scheduled waste store. Compliance is Yes ÷ (Yes + No); N/A is left out. Raise anything that needs fixing in the Corrective & DOE Action Tracker.",
  dialogWidth: "sm:max-w-3xl",
  defaults: () => ({ inspectionDate: todayIso(), items: [] }),
  fields: [
    { key: "inspectionDate", label: "Inspection date", type: "date", required: true },
    { key: "inspectorName", label: "Inspected by", type: "text", required: true },
    { key: "storageLocation", label: "Storage location", type: "text", wide: true },
    {
      key: "items",
      label: "Checklist",
      type: "custom",
      render: (v, set) => (
        <Checklist value={(v as SwInspection["items"]) ?? []} onChange={set} />
      ),
    },
    { key: "findings", label: "Findings", type: "textarea" },
    { key: "remark", label: "Remark", type: "textarea" },
  ],
  columns: [
    { header: "Date", cell: (r) => fmtDate(r.inspectionDate) },
    { header: "Location", cell: (r) => r.storageLocation || "—" },
    { header: "Inspector", cell: (r) => r.inspectorName },
    { header: "Answered", className: "text-right tabular-nums", cell: (r) => `${r.items.length}/${SW_CHECKLIST.length}` },
    { header: "Non-compliant", className: "text-right tabular-nums", cell: (r) => r.items.filter((i) => i.result === "no").length },
    { header: "Overall", className: "text-right", cell: (r) => { const p = inspectionCompliance(r); return <ToneBadge label={pct(p)} tone={p == null ? "muted" : p >= 90 ? "green" : p >= 75 ? "amber" : "red"} />; } },
    { header: "Container & label", className: "text-right", cell: (r) => { const p = inspectionCompliance(r, true); return <ToneBadge label={pct(p)} tone={p == null ? "muted" : p >= 90 ? "green" : p >= 75 ? "amber" : "red"} />; } },
    { header: "Findings", cell: (r) => <span className="line-clamp-2 max-w-[280px]">{r.findings || "—"}</span> },
  ],
  searchText: (r) => [r.storageLocation, r.inspectorName, r.findings, swInspectionRefNo(r)],
  rowReport: {
    kind: "sw-inspection",
    title: swInspectionRefNo,
    render: (r) => <SwInspectionDocument inspection={r} />,
  },
  kpis: (rows) => {
    const latest = rows[0];
    const days = latest ? daysSince(latest.inspectionDate) : null;
    return (
      <KpiRow cols={4}>
        <KpiTile label="Inspections" value={rows.length} accent="blue" />
        <KpiTile label="Last inspected" value={days == null ? "—" : `${days}d ago`} sub={latest ? fmtDate(latest.inspectionDate) : "No inspection yet"} accent={days == null || days > 31 ? "amber" : "green"} />
        <KpiTile label="Latest overall" value={latest ? pct(inspectionCompliance(latest)) : "—"} accent="teal" />
        <KpiTile label="Latest container & label" value={latest ? pct(inspectionCompliance(latest, true)) : "—"} accent="purple" />
      </KpiRow>
    );
  },
};

/* ── Contractors & facilities ──────────────────────────────────────────── */

const contractorConfig: RegisterConfig<"contractors"> = {
  register: "contractors",
  title: "SW Contractor & Facility",
  noun: "contractor",
  icon: <Truck className="w-5 h-5" />,
  description:
    "DOE-licensed transporters and receiving (recovery/disposal) facilities. Expiring = licence ends within 60 days.",
  defaults: () => ({ role: "transporter" }),
  fields: [
    { key: "name", label: "Company name", type: "text", required: true, wide: true },
    { key: "role", label: "Role", type: "select", required: true, options: opts(CONTRACTOR_ROLE_LABEL) },
    { key: "licenceNo", label: "DOE licence no.", type: "text" },
    { key: "licenceExpiry", label: "Licence expiry", type: "date" },
    { key: "swCodesCovered", label: "SW codes covered", type: "text", placeholder: "e.g. SW305, SW306, SW410" },
    { key: "contactPerson", label: "Contact person", type: "text" },
    { key: "phone", label: "Phone", type: "text" },
    { key: "remark", label: "Remark", type: "textarea" },
  ],
  columns: [
    { header: "Company", cell: (r) => <span className="font-medium">{r.name}</span> },
    { header: "Role", cell: (r) => CONTRACTOR_ROLE_LABEL[r.role] },
    { header: "Licence no.", cell: (r) => r.licenceNo || "—" },
    { header: "Expiry", cell: (r) => fmtDate(r.licenceExpiry) },
    { header: "Validity", cell: (r) => <ToneBadge label={validity(r.licenceExpiry)} /> },
    { header: "SW codes", cell: (r) => r.swCodesCovered || "—" },
    { header: "Contact", cell: (r) => [r.contactPerson, r.phone].filter(Boolean).join(" · ") || "—" },
  ],
  searchText: (r) => [r.name, r.licenceNo, r.swCodesCovered, r.contactPerson],
  kpis: (rows) => {
    const count = (s: string) => rows.filter((r) => validity(r.licenceExpiry) === s).length;
    return (
      <KpiRow cols={4}>
        <KpiTile label="Registered" value={rows.length} accent="blue" />
        <KpiTile label="Valid" value={count("Valid")} accent="green" />
        <KpiTile label="Expiring" value={count("Expiring")} sub="Within 60 days" accent="amber" />
        <KpiTile label="Expired / not recorded" value={count("Expired") + count("Not recorded")} accent="red" />
      </KpiRow>
    );
  },
};

/* ── Training & competent person ───────────────────────────────────────── */

const personnelConfig: RegisterConfig<"personnel"> = {
  register: "personnel",
  title: "SW Training & Competent Person",
  noun: "person",
  icon: <GraduationCap className="w-5 h-5" />,
  description:
    "Everyone who handles scheduled waste, and the site's competent person (CePSWaM). Refresher due / Expiring = within 60 days.",
  defaults: () => ({ role: "handler" }),
  fields: [
    { key: "name", label: "Name", type: "text", required: true },
    { key: "position", label: "Position", type: "text" },
    { key: "role", label: "Role", type: "select", required: true, options: opts(PERSONNEL_ROLE_LABEL), wide: true },
    { key: "trainingDate", label: "SW training date", type: "date" },
    { key: "refresherDue", label: "Refresher due", type: "date" },
    { key: "certificateNo", label: "Certificate no.", type: "text", hint: "Competent person certificate." },
    { key: "certificateExpiry", label: "Certificate expiry", type: "date" },
    { key: "remark", label: "Remark", type: "textarea" },
  ],
  columns: [
    { header: "Name", cell: (r) => <span className="font-medium">{r.name}</span> },
    { header: "Position", cell: (r) => r.position || "—" },
    { header: "Role", cell: (r) => PERSONNEL_ROLE_LABEL[r.role] },
    { header: "Trained", cell: (r) => fmtDate(r.trainingDate) },
    { header: "Refresher due", cell: (r) => fmtDate(r.refresherDue) },
    { header: "Training", cell: (r) => <ToneBadge label={trainingStatus(r)} /> },
    { header: "Certificate", cell: (r) => (r.role === "competent_person" ? <div className="space-y-0.5"><ToneBadge label={validity(r.certificateExpiry)} /><div className="text-[10px] text-muted-foreground">{r.certificateNo || "No cert no."} · {fmtDate(r.certificateExpiry)}</div></div> : "—") },
  ],
  searchText: (r) => [r.name, r.position, r.certificateNo],
  kpis: (rows) => {
    const trained = rows.filter((r) => ["Trained", "Refresher due"].includes(trainingStatus(r))).length;
    const overdue = rows.filter((r) => ["Overdue", "Not trained"].includes(trainingStatus(r))).length;
    const cps = rows.filter((r) => r.role === "competent_person");
    const activeCp = cps.filter((r) => ["Valid", "Expiring"].includes(validity(r.certificateExpiry))).length;
    return (
      <KpiRow cols={4}>
        <KpiTile label="% trained" value={rows.length ? `${Math.round((trained / rows.length) * 100)}%` : "—"} sub={`${trained} of ${rows.length}`} accent="teal" />
        <KpiTile label="Overdue / untrained" value={overdue} accent={overdue ? "red" : "green"} />
        <KpiTile label="Competent persons active" value={activeCp} sub={`${cps.length} registered`} accent={activeCp ? "green" : "red"} />
        <KpiTile label="Certificates expiring" value={cps.filter((r) => validity(r.certificateExpiry) === "Expiring").length} sub="Within 60 days" accent="amber" />
      </KpiRow>
    );
  },
};

/* ── Spill & incident log ──────────────────────────────────────────────── */

const incidentConfig: RegisterConfig<"incidents"> = {
  register: "incidents",
  title: "SW Spill & Incident Log",
  noun: "incident",
  icon: <Droplets className="w-5 h-5" />,
  description:
    "Spills, leakage, improper segregation and damaged drums. Only an HSE super admin can delete an entry; close it instead.",
  deleteNote: "HSE super admins only",
  defaults: () => ({ incidentDate: todayIso(), type: "spill", status: "open" }),
  fields: [
    { key: "incidentDate", label: "Date", type: "date", required: true },
    { key: "type", label: "Type", type: "select", required: true, options: opts(INCIDENT_TYPE_LABEL) },
    { key: "location", label: "Location", type: "text" },
    { key: "swCode", label: "SW code", type: "text" },
    { key: "quantityKg", label: "Quantity involved (kg)", type: "decimal" },
    { key: "reportedBy", label: "Reported by", type: "text" },
    { key: "description", label: "What happened", type: "textarea", required: true },
    { key: "actionTaken", label: "Action taken", type: "textarea" },
    { key: "status", label: "Status", type: "select", required: true, options: [{ value: "open", label: "Open" }, { value: "closed", label: "Closed" }] },
  ],
  columns: [
    { header: "Date", cell: (r) => fmtDate(r.incidentDate) },
    { header: "Type", cell: (r) => INCIDENT_TYPE_LABEL[r.type] },
    { header: "Location", cell: (r) => r.location || "—" },
    { header: "SW code", cell: (r) => r.swCode || "—" },
    { header: "Qty (kg)", className: "text-right tabular-nums", cell: (r) => (r.quantityKg ? fmtKg(kg(r.quantityKg)) : "—") },
    { header: "Description", cell: (r) => <span className="line-clamp-2 max-w-[300px]">{r.description}</span> },
    { header: "Status", cell: (r) => <ToneBadge label={r.status === "open" ? "Open" : "Closed"} tone={r.status === "open" ? "red" : "green"} /> },
  ],
  searchText: (r) => [r.location, r.swCode, r.description, r.reportedBy, INCIDENT_TYPE_LABEL[r.type], swIncidentRefNo(r)],
  rowReport: {
    kind: "sw-incident",
    title: swIncidentRefNo,
    render: (r) => <SwIncidentDocument incident={r} />,
  },
  kpis: (rows) => {
    const thisMonth = todayIso().slice(0, 7);
    const thisYear = thisMonth.slice(0, 4);
    const open = rows.filter((r) => r.status === "open").length;
    return (
      <KpiRow cols={4}>
        <KpiTile label="This month" value={rows.filter((r) => r.incidentDate.startsWith(thisMonth)).length} accent="amber" />
        <KpiTile label="This year" value={rows.filter((r) => r.incidentDate.startsWith(thisYear)).length} accent="blue" />
        <KpiTile label="Open" value={open} accent={open ? "red" : "green"} />
        <KpiTile label="Spills this year" value={rows.filter((r) => r.type === "spill" && r.incidentDate.startsWith(thisYear)).length} accent="purple" />
      </KpiRow>
    );
  },
};

/* ── Corrective & DOE actions ──────────────────────────────────────────── */

const actionConfig: RegisterConfig<"actions"> = {
  register: "actions",
  title: "SW Corrective & DOE Actions",
  noun: "action",
  icon: <ListChecks className="w-5 h-5" />,
  description:
    "Findings from storage inspections, audits and incidents, plus DOE inspection findings, letters, submissions and commitments. Due = within 14 days. Set a closed date when done.",
  deleteNote: "HSE super admins only",
  defaults: () => ({ raisedDate: todayIso(), source: "inspection" }),
  fields: [
    { key: "source", label: "Source", type: "select", required: true, options: opts(ACTION_SOURCE_LABEL) },
    { key: "reference", label: "Reference", type: "text", placeholder: "DOE letter ref, audit no.…" },
    { key: "raisedDate", label: "Date raised", type: "date", required: true },
    { key: "pic", label: "PIC", type: "text" },
    { key: "finding", label: "Finding / requirement", type: "textarea", required: true },
    { key: "action", label: "Action", type: "textarea" },
    { key: "dueDate", label: "Due date", type: "date" },
    { key: "closedDate", label: "Closed on", type: "date" },
    { key: "remark", label: "Remark", type: "textarea" },
  ],
  columns: [
    { header: "Raised", cell: (r) => fmtDate(r.raisedDate) },
    { header: "Source", cell: (r) => (<span className={cn(isDoeSource(r.source) && "font-semibold")}>{ACTION_SOURCE_LABEL[r.source]}</span>) },
    { header: "Ref", cell: (r) => r.reference || "—" },
    { header: "Finding", cell: (r) => <span className="line-clamp-2 max-w-[300px]">{r.finding}</span> },
    { header: "PIC", cell: (r) => r.pic || "—" },
    { header: "Due", cell: (r) => fmtDate(r.dueDate) },
    { header: "Status", cell: (r) => <ToneBadge label={actionStatus(r)} /> },
  ],
  searchText: (r) => [r.reference, r.finding, r.action, r.pic, ACTION_SOURCE_LABEL[r.source], swActionRefNo(r)],
  rowReport: {
    kind: "sw-action",
    title: swActionRefNo,
    render: (r) => <SwActionDocument action={r} />,
  },
  kpis: (rows) => {
    const internal = rows.filter((r) => !isDoeSource(r.source));
    const doe = rows.filter((r) => isDoeSource(r.source));
    const n = (list: typeof rows, s: string) => list.filter((r) => actionStatus(r) === s).length;
    return (
      <KpiRow cols={4}>
        <KpiTile label="Corrective: open" value={n(internal, "Open") + n(internal, "Due")} accent="blue" />
        <KpiTile label="Corrective: overdue" value={n(internal, "Overdue")} accent={n(internal, "Overdue") ? "red" : "green"} />
        <KpiTile label="DOE: open / due" value={n(doe, "Open") + n(doe, "Due")} sub={`${n(doe, "Due")} due within 14 days`} accent="amber" />
        <KpiTile label="DOE: overdue" value={n(doe, "Overdue")} accent={n(doe, "Overdue") ? "red" : "green"} />
      </KpiRow>
    );
  },
};

export const SwInventoryPage = () => <SwRegisterPage config={inventoryConfig} />;
export const SwInspectionPage = () => <SwRegisterPage config={inspectionConfig} />;
export const SwContractorPage = () => <SwRegisterPage config={contractorConfig} />;
export const SwPersonnelPage = () => <SwRegisterPage config={personnelConfig} />;
export const SwIncidentPage = () => <SwRegisterPage config={incidentConfig} />;
export const SwActionPage = () => <SwRegisterPage config={actionConfig} />;
