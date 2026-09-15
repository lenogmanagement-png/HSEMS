import { useState, useMemo, type ReactNode } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Archive, ArchiveRestore, ShieldAlert, Users, UserCheck, Timer, AlertTriangle, FileText, Upload, Search, X, LayoutDashboard, Table2, CalendarClock, Trash2, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/auth-provider";
import { HseImportDialog } from "@/components/hse-import-dialog";
import { HSE_MANPOWER_IMPORT_COLUMNS, canImportHse } from "@/lib/hse-import-columns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { SearchableSelect } from "@/components/searchable-select";
import {
  useHseContractOptions,
  useHseContractLabels as useContractLabels,
} from "@/lib/hse-contract-options";
import {
  SectionHeader,
  ReportCard,
  ChartCard,
  KpiRow,
  KpiTile,
  StatusBadge,
  ReportTabsList,
  ReportTab,
  DataTable,
  legendGrid,
} from "@/components/report-ui";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import {
  PieChart,
  Pie,
  Cell,
  Tooltip as RTooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { STATUS_COLORS, useIsDark, tooltipStyle } from "@/lib/chart-palette";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  listHseManpower,
  createHseManpower,
  updateHseManpower,
  archiveHseManpower,
  unarchiveHseManpower,
  deleteHseManpower,
  getExpiryStatus,
  SPECIFICATION_LABEL,
  type HseManpower,
  type HseSpecification,
  type ExpiryStatus,
} from "@/lib/hse-api";

/**
 * What separates one manpower module from another. The page itself — form,
 * register, dashboard tab, import — is identical for all of them; only the
 * records behind it differ.
 *
 * Manpower Plant Entry Monitoring is the default. Manpower Database
 * (pages/hse-manpower-database.tsx) passes its own config over its own
 * table, and is deliberately read by no dashboard.
 */
export interface ManpowerModuleConfig {
  /** Page heading. */
  title: string;
  /** react-query cache root — keeps each module's records to itself. */
  queryKey: string;
  /** Import template file name. */
  importFileName: string;
  api: {
    list: (archived: boolean) => Promise<HseManpower[]>;
    create: (input: unknown) => Promise<HseManpower>;
    update: (id: number, input: unknown) => Promise<HseManpower>;
    archive: (id: number) => Promise<HseManpower>;
    unarchive: (id: number) => Promise<HseManpower>;
    remove: (id: number) => Promise<void>;
  };
}

const ENTRY_MONITORING_CONFIG: ManpowerModuleConfig = {
  title: "Manpower Plant Entry Monitoring",
  queryKey: "hse-manpower",
  importFileName: "HSE_Manpower_Import_Template",
  api: {
    list: listHseManpower,
    create: (input) => createHseManpower(input as any),
    update: (id, input) => updateHseManpower(id, input as any),
    archive: archiveHseManpower,
    unarchive: unarchiveHseManpower,
    remove: deleteHseManpower,
  },
};

const SPECIFICATIONS: HseSpecification[] = ["plant_entry", "wah", "confined_space", "all"];

const formSchema = z
  .object({
    name: z.string().min(1, "Required"),
    nric: z.string().min(1, "Required"),
    phone: z.string().min(1, "Required"),
    contractAttachedTo: z.string().optional().nullable(),
    position: z.string().min(1, "Required"),
    specification: z.enum(["plant_entry", "wah", "confined_space", "all"]),
    ogspValidity: z.string().optional().nullable(),
    cidbValidity: z.string().optional().nullable(),
    medicalValidity: z.string().optional().nullable(),
    eVettingValidity: z.string().optional().nullable(),
    safetyBriefingValidity: z.string().optional().nullable(),
    workLeaderValidity: z.string().optional().nullable(),
    receivingAuthorityValidity: z.string().optional().nullable(),
    confinedSpaceValidity: z.string().optional().nullable(),
    wahValidity: z.string().optional().nullable(),
    shocValidity: z.string().optional().nullable(),
  })
  .superRefine((val, ctx) => {
    const need = (field: keyof typeof val, label: string) => {
      if (!val[field]) ctx.addIssue({ code: "custom", path: [field], message: `${label} is required for this specification` });
    };
    if (val.specification === "wah" || val.specification === "all") need("wahValidity", "WAH validity");
    if (val.specification === "confined_space" || val.specification === "all") need("confinedSpaceValidity", "Confined Space validity");
    if (val.specification === "all") {
      need("workLeaderValidity", "Work Leader validity");
      need("receivingAuthorityValidity", "Receiving Authority validity");
      need("shocValidity", "SHOC validity");
    }
  });

type FormValues = z.infer<typeof formSchema>;

const EMPTY_FORM: FormValues = {
  name: "", nric: "", phone: "", contractAttachedTo: "", position: "",
  specification: "plant_entry",
  ogspValidity: "", cidbValidity: "", medicalValidity: "", eVettingValidity: "", safetyBriefingValidity: "",
  workLeaderValidity: "", receivingAuthorityValidity: "", confinedSpaceValidity: "", wahValidity: "", shocValidity: "",
};

/**
 * Validity date with its own state beneath it. The date alone doesn't say
 * whether it still counts, and "no PIMS validity at all" is a third state that
 * must not read as valid.
 */
function ValidityCell({ date }: { date: string | null }) {
  const status: ExpiryStatus = getExpiryStatus(date);
  return (
    <div className="flex flex-col gap-1 items-center">
      <span className="text-[11px] tabular-nums">{date ?? "—"}</span>
      <StatusBadge
        status={
          date == null
            ? "Incomplete"
            : status === "expired"
              ? "Expired"
              : status === "expiring_soon"
                ? "Expiring"
                : "Valid"
        }
      />
    </div>
  );
}

type RosterStatus = "valid" | "expiring_soon" | "expired" | "incomplete";

/**
 * Status colours for the dashboard's stacked bars, taken from the reserved
 * status run in chart-palette — never the categorical hues.
 *
 * The stack order is worst-first (expired, incomplete, expiring, valid) and
 * that order is load-bearing: with expired and expiring adjacent the pair
 * scores ΔE 6.1 under deuteranopia, inside the band that needs secondary
 * encoding. Separating them with the neutral lifts the worst adjacent pair
 * to ΔE 11.8 light / 9.8 dark. The neutral is deliberately low-chroma —
 * "incomplete" is an absence of data and should read grey. Light steps sit
 * below 3:1 on the card surface, so every chart here ships a legend and a
 * table view rather than relying on the fill alone.
 */
const STATUS_STACK = [
  { key: "expired", label: "Expired", status: "critical" },
  { key: "incomplete", label: "Incomplete", status: "neutral" },
  { key: "expiring_soon", label: "Expiring soon", status: "warning" },
  { key: "valid", label: "Valid", status: "good" },
] as const satisfies readonly { key: RosterStatus; label: string; status: keyof typeof STATUS_COLORS }[];

function useStatusStackColors(): Record<RosterStatus, string> {
  const dark = useIsDark();
  const out = {} as Record<RosterStatus, string>;
  for (const s of STATUS_STACK) out[s.key] = STATUS_COLORS[s.status][dark ? "dark" : "light"];
  return out;
}

/**
 * Cell and row washes for the register. The same reserved status colours as
 * the charts, dropped to a low alpha so a fill sits behind text without
 * fighting it — and always alongside the date or word that says the same
 * thing, never colour on its own.
 */
type CellState = RosterStatus | "missing" | "not_required";

function useStatusTints() {
  const dark = useIsDark();
  const pick = (k: keyof typeof STATUS_COLORS) => STATUS_COLORS[k][dark ? "dark" : "light"];
  const cellAlpha = dark ? "33" : "2b";
  const rowAlpha = dark ? "1f" : "17";
  return {
    cell(state: CellState): string | undefined {
      switch (state) {
        case "expired":
        case "missing":
          return `${pick("critical")}${cellAlpha}`;
        case "expiring_soon":
          return `${pick("warning")}${cellAlpha}`;
        case "valid":
          return `${pick("good")}${cellAlpha}`;
        case "incomplete":
          return `${pick("neutral")}${cellAlpha}`;
        default:
          return undefined;
      }
    },
    /** Only the two states that demand attention wash the whole row. */
    row(state: RosterStatus): string | undefined {
      if (state === "expired") return `${pick("critical")}${rowAlpha}`;
      if (state === "expiring_soon") return `${pick("warning")}${rowAlpha}`;
      return undefined;
    },
  };
}

/** What a single certificate cell is saying, fill included. */
function certState(date: string | null, applicable: boolean): CellState {
  if (!date) return applicable ? "missing" : "not_required";
  const st = getExpiryStatus(date);
  return st === "not_applicable" ? "incomplete" : st;
}

const emptyTally = (): Record<RosterStatus, number> =>
  ({ valid: 0, expiring_soon: 0, expired: 0, incomplete: 0 });

/**
 * The one reading of a record's readiness — used by the KPI counts, by the
 * tiles-as-filters, and by the table filter, so a tile's number can never
 * disagree with the rows it shows. No PIMS validity at all counts as
 * incomplete, same as a date the expiry check can't classify.
 */
function rosterStatus(r: HseManpower): RosterStatus {
  if (r.pimsValidity == null) return "incomplete";
  const s = getExpiryStatus(r.pimsValidity);
  return s === "not_applicable" ? "incomplete" : s;
}

type CertKey = Extract<keyof HseManpower, `${string}Validity`>;

/**
 * Every validity date the register holds, in the order HSE reads them: the
 * five PIMS inputs first, then the five independent certificates.
 *
 * `requiredFor` marks which specifications actually oblige a certificate —
 * it mirrors the superRefine in `insertHseManpowerSchema`. The five PIMS
 * inputs have none because they are expected of everyone; a gap in any of
 * them is what makes PIMS validity "Incomplete".
 */
const CERT_COLUMNS: { key: CertKey; label: string; requiredFor?: HseSpecification[] }[] = [
  { key: "ogspValidity", label: "OGSP" },
  { key: "cidbValidity", label: "CIDB" },
  { key: "medicalValidity", label: "Medical" },
  { key: "eVettingValidity", label: "E-Vetting" },
  { key: "safetyBriefingValidity", label: "Safety Briefing" },
  { key: "wahValidity", label: "WAH", requiredFor: ["wah", "all"] },
  { key: "confinedSpaceValidity", label: "Confined Space", requiredFor: ["confined_space", "all"] },
  { key: "shocValidity", label: "SHOC", requiredFor: ["all"] },
  { key: "workLeaderValidity", label: "Work Leader", requiredFor: ["all"] },
  { key: "receivingAuthorityValidity", label: "Receiving Authority", requiredFor: ["all"] },
];

/**
 * One certificate date. Compact by necessity — sixteen columns share the
 * width — so the state rides on the colour of the date itself rather than a
 * badge, and a blank is only called out in red where that specification
 * actually requires the certificate.
 */
function CertCell({ date, applicable }: { date: string | null; applicable: boolean }) {
  if (!date) {
    return applicable
      ? <span className="text-[10px] text-destructive">Missing</span>
      : <span className="text-[10px] text-muted-foreground/40">—</span>;
  }
  const status = getExpiryStatus(date);
  return (
    <span
      className={cn(
        "text-[10px] tabular-nums whitespace-nowrap",
        status === "expired" && "text-destructive font-medium",
        status === "expiring_soon" && "text-amber-600 font-medium",
      )}
    >
      {date}
    </span>
  );
}

/**
 * Contract picker for "attached to". The column is still free text (see the
 * schema comment on `contractAttachedTo`) — this only stops people typing the
 * CTR number differently every time by picking it from Contract Management
 * instead. Historic hand-typed values are kept as an option of their own so
 * editing an old record doesn't silently blank the field.
 */
function ContractAttachedToField({ control }: { control: ReturnType<typeof useForm<FormValues>>["control"] }) {
  const options = useHseContractOptions();

  return (
    <div className="space-y-1.5">
      <Label>Contract attached to</Label>
      <Controller
        control={control}
        name="contractAttachedTo"
        render={({ field }) => {
          const current = field.value ?? "";
          const list = options.map(({ value, label }) => ({ value, label }));
          if (current && !list.some((o) => o.value === current)) {
            list.unshift({
              value: current,
              label: `${current} (not in contract list)`,
            });
          }
          return (
            <SearchableSelect
              value={current}
              onChange={field.onChange}
              options={list}
              placeholder="Select a contract…"
              searchPlaceholder="Search by CTR number, reference or description…"
              emptyText="No matching contract."
            />
          );
        }}
      />
    </div>
  );
}

function ManpowerFormFields({ register, watch, control, errors }: { register: ReturnType<typeof useForm<FormValues>>["register"]; watch: ReturnType<typeof useForm<FormValues>>["watch"]; control: ReturnType<typeof useForm<FormValues>>["control"]; errors: ReturnType<typeof useForm<FormValues>>["formState"]["errors"] }) {
  const specification = watch("specification");
  const showWah = specification === "wah" || specification === "all";
  const showConfinedSpace = specification === "confined_space" || specification === "all";
  const showAllExtras = specification === "all";

  const field = (label: string, name: keyof FormValues, type: "text" | "date" = "text") => (
    <div className="space-y-1.5">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} type={type} {...register(name as any)} />
      {errors[name] && <p className="text-xs text-destructive">{errors[name]?.message as string}</p>}
    </div>
  );

  return (
    <div className="grid grid-cols-2 gap-4 py-2">
      {field("Full name", "name")}
      {field("NRIC", "nric")}
      {field("Phone number", "phone")}
      <ContractAttachedToField control={control} />
      {field("Position", "position")}

      <div className="space-y-1.5">
        <Label>Specification</Label>
        <Controller
          control={control}
          name="specification"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {SPECIFICATIONS.map((s) => <SelectItem key={s} value={s}>{SPECIFICATION_LABEL[s]}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        />
      </div>

      <div className="col-span-2 border-t pt-3 mt-1">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">PIMS inputs (earliest of these five becomes the PIMS validity)</p>
      </div>
      {field("OGSP validity", "ogspValidity", "date")}
      {field("CIDB validity", "cidbValidity", "date")}
      {field("Medical validity", "medicalValidity", "date")}
      {field("E-Vetting validity", "eVettingValidity", "date")}
      {field("Safety Briefing validity", "safetyBriefingValidity", "date")}

      <div className="col-span-2 border-t pt-3 mt-1">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">Independent certificates (not part of PIMS)</p>
      </div>
      {showAllExtras && field("Work Leader validity", "workLeaderValidity", "date")}
      {showAllExtras && field("Receiving Authority validity", "receivingAuthorityValidity", "date")}
      {showConfinedSpace && field("Confined Space validity", "confinedSpaceValidity", "date")}
      {showWah && field("WAH validity", "wahValidity", "date")}
      {showAllExtras && field("SHOC validity", "shocValidity", "date")}
    </div>
  );
}

/** Both headline pies share one height so the row lines up. */
const PIE_HEIGHT = 230;

/** Whole days from today to `date`; negative once it has passed. */
function daysUntil(date: string): number {
  const d = new Date(date + "T00:00:00");
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((d.getTime() - today.getTime()) / 86_400_000);
}

/**
 * Both dashboard charts read the same four roster states, so they share one
 * shape: a single pie for the overall picture, and — behind an expander — the
 * same pie repeated once per contract or per certificate.
 *
 * Splitting it that way is what the stacked bars could not do. A bar per
 * contract answers "how do contracts compare", but the question asked of this
 * page first is "where does the roster stand", and that was only ever legible
 * by summing the bars by eye.
 */

/**
 * Zero-count states are dropped rather than drawn as nothing: an empty slice
 * still claims a legend entry and a colour, which reads as a state that
 * exists and happens to be at zero.
 */
function statusSlices(
  tally: Record<RosterStatus, number>,
  colors: Record<RosterStatus, string>,
) {
  return STATUS_STACK.map((s) => ({
    name: s.label,
    value: tally[s.key],
    fill: colors[s.key],
  })).filter((d) => d.value > 0);
}

const emptyPlot = (message: string) => (
  <div className="h-full flex items-center justify-center px-6">
    <p className="text-xs text-muted-foreground text-center">{message}</p>
  </div>
);

/** Slice geometry shared by both sizes — the 2px surface gap is the secondary
 *  encoding the expired/expiring pair needs under colour-vision deficiency,
 *  the same job the gap did between the old stacked segments. */
const SLICE_PROPS = {
  dataKey: "value",
  paddingAngle: 2,
  stroke: "hsl(var(--card))",
  strokeWidth: 2,
} as const;

/** The overall pie: one card-sized reading of a whole tally, legend below. */
function StatusPie({
  tally,
  colors,
  empty,
}: {
  tally: Record<RosterStatus, number>;
  colors: Record<RosterStatus, string>;
  empty: string;
}) {
  const data = statusSlices(tally, colors);
  if (data.length === 0) return emptyPlot(empty);
  return (
    <ResponsiveContainer>
      <PieChart>
        <Pie {...SLICE_PROPS} data={data} cx="50%" cy="45%" outerRadius="82%">
          {data.map((d, i) => (
            <Cell key={i} fill={d.fill} />
          ))}
        </Pie>
        <RTooltip contentStyle={tooltipStyle} />
        <Legend {...legendGrid(data.length, { round: true })} />
      </PieChart>
    </ResponsiveContainer>
  );
}

/**
 * One row of a breakdown. No legend of its own — a dozen identical legends
 * would be most of the panel; the strip above the grid names the colours once
 * for all of them.
 */
function MiniStatusPie({
  label,
  sub,
  tally,
  colors,
}: {
  label: string;
  sub: string;
  tally: Record<RosterStatus, number>;
  colors: Record<RosterStatus, string>;
}) {
  const data = statusSlices(tally, colors);
  return (
    <div className="flex flex-col items-center gap-1 min-w-0">
      <div className="h-[96px] w-full">
        {data.length === 0 ? (
          <div className="h-full flex items-center justify-center">
            <span className="text-[10px] text-muted-foreground">No data</span>
          </div>
        ) : (
          <ResponsiveContainer>
            <PieChart>
              <Pie {...SLICE_PROPS} data={data} cx="50%" cy="50%" outerRadius="92%">
                {data.map((d, i) => (
                  <Cell key={i} fill={d.fill} />
                ))}
              </Pie>
              <RTooltip contentStyle={tooltipStyle} />
            </PieChart>
          </ResponsiveContainer>
        )}
      </div>
      <p
        className="text-[10.5px] font-medium text-center leading-tight line-clamp-2 w-full"
        title={label}
      >
        {label}
      </p>
      <p className="text-[9.5px] text-muted-foreground tabular-nums">{sub}</p>
    </div>
  );
}

/** Names the four colours once for a whole grid of legend-less mini pies. */
function StatusKey({ colors }: { colors: Record<RosterStatus, string> }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {STATUS_STACK.map((s) => (
        <span key={s.key} className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: colors[s.key] }}
          />
          {s.label}
        </span>
      ))}
    </div>
  );
}

/** The arrow under a chart that opens its breakdown. */
function ExpandToggle({
  open,
  onToggle,
  label,
}: {
  open: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={onToggle}
      aria-expanded={open}
      className="w-full h-7 gap-1 text-[10.5px] text-muted-foreground hover:text-foreground"
    >
      {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
      {label}
    </Button>
  );
}

/**
 * The panel an expander opens: the same states again, one pie per row, with
 * the numbers underneath so the breakdown is readable without the colours.
 */
function BreakdownPanel({
  title,
  items,
  colors,
  table,
}: {
  title: string;
  items: { label: string; sub: string; tally: Record<RosterStatus, number> }[];
  colors: Record<RosterStatus, string>;
  table: ReactNode;
}) {
  return (
    <ReportCard title={title}>
      <StatusKey colors={colors} />
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground text-center py-8">
          No manpower in this scope.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-4 mt-3">
            {items.map((it) => (
              <MiniStatusPie
                key={it.label}
                label={it.label}
                sub={it.sub}
                tally={it.tally}
                colors={colors}
              />
            ))}
          </div>
          <div className="mt-4 border-t border-card-border pt-1">{table}</div>
        </>
      )}
    </ReportCard>
  );
}

/**
 * The dashboard tab: where the roster stands, and what falls over next.
 * It reads the same filtered set the register does, so switching tabs never
 * changes which people are being described.
 */
function ManpowerDashboard({ records }: { records: HseManpower[] }) {
  const colors = useStatusStackColors();
  const contractLabels = useContractLabels();

  // Both breakdowns start closed. The overall pie is the answer to the
  // question this tab is opened with; the per-contract and per-certificate
  // splits are the follow-up, and putting them behind an arrow keeps the two
  // headline charts side by side at a readable size.
  const [contractOpen, setContractOpen] = useState(false);
  const [certOpen, setCertOpen] = useState(false);

  // Readiness per contract. Unassigned people are their own row rather than
  // dropped — an unattached person is exactly the kind of gap this is for.
  const byContract = (() => {
    const map = new Map<string, Record<RosterStatus, number>>();
    for (const r of records) {
      // Grouped by the description, not the CTR number — the axis is read by
      // people, and two rows of the same contract still land together because
      // the label is derived from one stored value.
      const key = contractLabels.label(r.contractAttachedTo) || "Unassigned";
      if (!map.has(key)) map.set(key, emptyTally());
      map.get(key)![rosterStatus(r)]++;
    }
    return Array.from(map, ([label, t]) => ({ label, ...t, total: t.valid + t.expiring_soon + t.expired + t.incomplete }))
      .sort((a, b) => b.total - a.total);
  })();

  // Coverage per certificate, counted only over the people that
  // specification actually obliges — a certificate nobody needs would
  // otherwise read as a wall of "missing".
  const byCert = CERT_COLUMNS.map((c) => {
    const t = emptyTally();
    let required = 0;
    for (const r of records) {
      if (c.requiredFor && !c.requiredFor.includes(r.specification)) continue;
      required++;
      const d = r[c.key];
      if (!d) t.incomplete++;
      else {
        const st = getExpiryStatus(d);
        t[st === "not_applicable" ? "incomplete" : st]++;
      }
    }
    return { label: c.label, ...t, required };
  });

  /** The whole roster in one tally — the same reading, not split by contract. */
  const overall = records.reduce((acc, r) => {
    acc[rosterStatus(r)]++;
    return acc;
  }, emptyTally());

  /**
   * Coverage across every certificate at once. One check per person per
   * certificate their specification obliges, which is what the per-certificate
   * rows already count — summing them is the same population, not a second
   * one, so the overall pie and the breakdown always agree.
   */
  const certOverall = byCert.reduce((acc, c) => {
    for (const s of STATUS_STACK) acc[s.key] += c[s.key];
    return acc;
  }, emptyTally());

  // Every certificate date coming due, soonest first — the actionable list.
  const upcoming = records
    .flatMap((r) =>
      CERT_COLUMNS.filter((c) => !c.requiredFor || c.requiredFor.includes(r.specification))
        .map((c) => ({ r, c, date: r[c.key] }))
        .filter((x): x is { r: HseManpower; c: (typeof CERT_COLUMNS)[number]; date: string } => !!x.date)
        .map((x) => ({ ...x, days: daysUntil(x.date) })),
    )
    .filter((x) => x.days <= 90)
    .sort((a, b) => a.days - b.days);

  return (
    <div className="space-y-4">
      {/* Two overall pies side by side, each with its own breakdown folded
          underneath. `items-start` so opening one does not stretch the other
          column's card to match. */}
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <div className="space-y-2">
          <ChartCard
            title="Roster readiness"
            subtitle="Everyone in scope, by PIMS validity."
            height={PIE_HEIGHT}
            table={
              <DataTable
                cols={["Status", "Personnel"]}
                rows={STATUS_STACK.map((s) => [s.label, overall[s.key]])}
                empty="No manpower in this scope."
              />
            }
          >
            <StatusPie tally={overall} colors={colors} empty="No manpower in this scope." />
          </ChartCard>

          <ExpandToggle
            open={contractOpen}
            onToggle={() => setContractOpen((v) => !v)}
            label={
              contractOpen
                ? "Hide the contract breakdown"
                : `Break down by contract (${byContract.length})`
            }
          />
          {contractOpen && (
            <BreakdownPanel
              title="Readiness by contract"
              colors={colors}
              items={byContract.map((c) => ({
                label: c.label,
                sub: `${c.total} ${c.total === 1 ? "person" : "people"}`,
                tally: c,
              }))}
              table={
                <DataTable
                  cols={["Contract", "Valid", "Expiring", "Expired", "Incomplete"]}
                  rows={byContract.map((c) => [c.label, c.valid, c.expiring_soon, c.expired, c.incomplete])}
                  empty="No manpower in this scope."
                />
              }
            />
          )}
        </div>

        <div className="space-y-2">
          <ChartCard
            title="Certificate coverage"
            subtitle="Every certificate a person's specification requires, counted as one check."
            height={PIE_HEIGHT}
            table={
              <DataTable
                cols={["Status", "Checks"]}
                rows={STATUS_STACK.map((s) => [s.label, certOverall[s.key]])}
                empty="No manpower in this scope."
              />
            }
          >
            <StatusPie tally={certOverall} colors={colors} empty="No manpower in this scope." />
          </ChartCard>

          <ExpandToggle
            open={certOpen}
            onToggle={() => setCertOpen((v) => !v)}
            label={
              certOpen
                ? "Hide the certificate breakdown"
                : `Break down by certificate (${byCert.length})`
            }
          />
          {certOpen && (
            <BreakdownPanel
              title="Coverage by certificate"
              colors={colors}
              items={byCert.map((c) => ({
                label: c.label,
                sub: `${c.required} required`,
                tally: c,
              }))}
              table={
                <DataTable
                  cols={["Certificate", "Required of", "Valid", "Expiring", "Expired", "Missing"]}
                  rows={byCert.map((c) => [c.label, c.required, c.valid, c.expiring_soon, c.expired, c.incomplete])}
                  empty="No manpower in this scope."
                />
              }
            />
          )}
        </div>
      </div>

      <ReportCard
        title={
          <span className="flex items-center gap-1.5">
            <CalendarClock className="w-3.5 h-3.5" /> Due within 90 days
          </span>
        }
        bodyClassName="max-h-[420px] overflow-auto"
      >
        <DataTable
          cols={["Person", "Contract", "Certificate", "Expires", "Days", "State"]}
          rows={upcoming.map((x) => [
            x.r.name,
            contractLabels.label(x.r.contractAttachedTo) || "—",
            x.c.label,
            x.date,
            x.days,
            <StatusBadge status={x.days < 0 ? "Expired" : "Expiring"} />,
          ])}
          empty="Nothing expires in the next 90 days."
        />
      </ReportCard>
    </div>
  );
}

export default function HseManpowerPage({
  config = ENTRY_MONITORING_CONFIG,
}: { config?: ManpowerModuleConfig } = {}) {
  const queryClient = useQueryClient();
  const contractLabels = useContractLabels();
  const { toast } = useToast();
  const { user } = useAuth();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<HseManpower | null>(null);
  const [search, setSearch] = useState("");
  const [contractFilter, setContractFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<RosterStatus | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [tab, setTab] = useState("dashboard");
  // Mirrors requireHseSuperAdmin on DELETE /hse/manpower/:id — the same two
  // roles that may import, and that canDeleteHseRecord names on the server.
  const canDeleteManpower = canImportHse(user?.role);
  const tints = useStatusTints();

  const { data: records, isLoading } = useQuery({
    queryKey: [config.queryKey, showArchived ? "archived" : "active"],
    queryFn: () => config.api.list(showArchived),
  });

  const { register, control, handleSubmit, watch, reset, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: EMPTY_FORM,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: [config.queryKey] });

  const createMutation = useMutation({
    mutationFn: (values: FormValues) => config.api.create(values),
    onSuccess: () => { invalidate(); setDialogOpen(false); toast({ title: "Manpower registered" }); },
    onError: (err: unknown) => toast({ title: "Failed to save", description: String(err), variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: (values: FormValues) => config.api.update(editing!.id, values),
    onSuccess: () => { invalidate(); setDialogOpen(false); toast({ title: "Record updated" }); },
    onError: (err: unknown) => toast({ title: "Failed to update", description: String(err), variant: "destructive" }),
  });

  // Archiving is a reversible hide, not a delete: the record keeps its
  // certificate history and comes back untouched from the archived view.
  const archiveMutation = useMutation({
    mutationFn: (id: number) => config.api.archive(id),
    onSuccess: () => { invalidate(); toast({ title: "Manpower archived", description: "Find them under Archived to restore." }); },
    onError: (err: unknown) => toast({ title: "Failed to archive", description: String(err), variant: "destructive" }),
  });

  const unarchiveMutation = useMutation({
    mutationFn: (id: number) => config.api.unarchive(id),
    onSuccess: () => { invalidate(); toast({ title: "Manpower restored to the roster" }); },
    onError: (err: unknown) => toast({ title: "Failed to restore", description: String(err), variant: "destructive" }),
  });

  // Deleting is the end of the line, and only from the archived view: the
  // server refuses it for anyone still on the roster and for anyone who is
  // not an HSE super admin, so the button is offered on exactly those terms.
  const deleteMutation = useMutation({
    mutationFn: (id: number) => config.api.remove(id),
    onSuccess: () => { invalidate(); toast({ title: "Record deleted", description: "The person and their certificate history are gone for good." }); },
    onError: (err: unknown) => toast({ title: "Failed to delete", description: err instanceof Error ? err.message : String(err), variant: "destructive" }),
  });

  function openCreate() {
    setEditing(null);
    reset(EMPTY_FORM);
    setDialogOpen(true);
  }

  function openEdit(record: HseManpower) {
    setEditing(record);
    reset({ ...EMPTY_FORM, ...record });
    setDialogOpen(true);
  }

  function onSubmit(raw: FormValues) {
    // Strip empty strings so optional date fields become null/undefined
    // (PostgreSQL date columns reject "", only accept null or a valid date)
    const values = Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k, v === "" ? null : v])
    ) as FormValues;

    if (editing) updateMutation.mutate(values);
    else createMutation.mutate(values);
  }

  /**
   * Every contract on the roster, so the filter can only offer real choices.
   *
   * The value stays the stored CTR number — that is what the filter compares
   * against — while the label is the description, sorted by what is shown
   * rather than by the code behind it.
   */
  const contractOptions = Array.from(
    new Set(
      (records ?? [])
        .map((r) => r.contractAttachedTo)
        .filter((c): c is string => !!c),
    ),
  )
    .map((value) => ({ value, label: contractLabels.label(value) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  // Name search and contract narrow the roster first; the KPI tiles count
  // what's left, so their numbers describe the scope on screen rather than
  // the whole table. The status filter is applied after counting — a tile
  // must keep showing its own total once you've clicked it.
  const scoped = (records ?? []).filter((r) => {
    const q = search.trim().toLowerCase();
    if (q && !r.name.toLowerCase().includes(q)) return false;
    if (contractFilter !== "all" && r.contractAttachedTo !== contractFilter) return false;
    return true;
  });

  /** Roster readiness, counted from the PIMS validity the server computes. */
  const counts = scoped.reduce(
    (acc, r) => {
      acc[rosterStatus(r)]++;
      return acc;
    },
    { valid: 0, expiring_soon: 0, expired: 0, incomplete: 0 } as Record<RosterStatus, number>,
  );

  // Whatever needs attention floats: expired first, then expiring soon, then
  // everyone else. Within a rank the nearest date leads, so the row at the
  // top is always the most overdue one.
  const RANK: Record<RosterStatus, number> = { expired: 0, expiring_soon: 1, incomplete: 2, valid: 2 };
  const visible = (statusFilter ? scoped.filter((r) => rosterStatus(r) === statusFilter) : scoped)
    .slice()
    .sort((a, b) => {
      const d = RANK[rosterStatus(a)] - RANK[rosterStatus(b)];
      if (d !== 0) return d;
      if (a.pimsValidity !== b.pimsValidity) {
        if (a.pimsValidity == null) return 1;
        if (b.pimsValidity == null) return -1;
        return a.pimsValidity < b.pimsValidity ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
  const filtersActive = search.trim() !== "" || contractFilter !== "all" || statusFilter !== null;

  function clearFilters() {
    setSearch("");
    setContractFilter("all");
    setStatusFilter(null);
  }

  /**
   * A tile is a filter on the register, so clicking one on the dashboard
   * takes you to the rows it counted rather than silently filtering a table
   * you can't see.
   */
  function pickStatus(next: RosterStatus | null) {
    setStatusFilter((cur) => (next !== null && cur === next ? null : next));
    if (next !== null) setTab("register");
  }

  return (
    <div className="p-6 space-y-5 max-w-[1700px] mx-auto">
      <div className="flex items-center gap-2.5 flex-wrap">
        <ShieldAlert className="w-5 h-5 text-primary" />
        <h1 className="font-display text-[22px] font-bold uppercase tracking-[0.16em] leading-none">
          {config.title}
        </h1>
        {/* The import button lives outside the Dialog: inside a DialogTrigger
            asChild it would be a second child and blow up React.Children.only. */}
        <div className="ml-auto flex items-center gap-2">
        {canImportHse(user?.role) && (
          <Button variant="outline" onClick={() => setImportOpen(true)} className="gap-1.5">
            <Upload className="h-4 w-4" /> Import
          </Button>
        )}
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button onClick={openCreate}><Plus className="h-4 w-4 mr-1" /> Register manpower</Button>
          </DialogTrigger>
          <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editing ? "Edit manpower record" : "Register manpower"}</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSubmit(onSubmit)}>
              <ManpowerFormFields register={register} watch={watch} control={control} errors={errors} />
              <DialogFooter>
                <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending}>
                  {editing ? "Save changes" : "Register"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        </div>
      </div>

      <SectionHeader>Roster Readiness</SectionHeader>

      <KpiRow cols={5}>
        <KpiTile
          label="Total Personnel"
          value={scoped.length}
          sub={statusFilter ? "Show all statuses" : "On the HSE roster"}
          accent="teal"
          icon={<Users className="w-3.5 h-3.5" />}
          onClick={() => pickStatus(null)}
          active={statusFilter === null}
        />
        <KpiTile
          label="Valid"
          value={counts.valid}
          sub="Beyond 30 days"
          accent="green"
          icon={<UserCheck className="w-3.5 h-3.5" />}
          onClick={() => pickStatus("valid")}
          active={statusFilter === "valid"}
        />
        <KpiTile
          label="Expiring Soon"
          value={counts.expiring_soon}
          sub="Within 30 days"
          accent="amber"
          icon={<Timer className="w-3.5 h-3.5" />}
          onClick={() => pickStatus("expiring_soon")}
          active={statusFilter === "expiring_soon"}
        />
        <KpiTile
          label="Expired"
          value={counts.expired}
          sub="Immediate renewal"
          accent="red"
          icon={<AlertTriangle className="w-3.5 h-3.5" />}
          onClick={() => pickStatus("expired")}
          active={statusFilter === "expired"}
        />
        <KpiTile
          label="Incomplete"
          value={counts.incomplete}
          sub="Missing a certificate"
          accent="orange"
          icon={<FileText className="w-3.5 h-3.5" />}
          onClick={() => pickStatus("incomplete")}
          active={statusFilter === "incomplete"}
        />
      </KpiRow>

      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search manpower name…"
            className="h-9 pl-8"
          />
        </div>
        <Select value={contractFilter} onValueChange={setContractFilter}>
          <SelectTrigger className="h-9 w-full sm:w-64">
            <SelectValue placeholder="All contracts" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All contracts</SelectItem>
            {contractOptions.map((c) => (
              <SelectItem key={c.value} value={c.value}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant={showArchived ? "default" : "outline"}
          size="sm"
          className="h-9 gap-1.5 text-xs"
          onClick={() => setShowArchived((v) => !v)}
          title="Archived people are off the roster until restored"
        >
          <Archive className="w-3.5 h-3.5" /> {showArchived ? "Viewing archived" : "Archived"}
        </Button>
        {filtersActive && (
          <>
            <span className="text-xs text-muted-foreground">
              {visible.length} of {records?.length ?? 0} shown
            </span>
            <Button variant="ghost" size="sm" onClick={clearFilters} className="h-9 gap-1 text-xs">
              <X className="w-3.5 h-3.5" /> Clear filters
            </Button>
          </>
        )}
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <ReportTabsList>
          <ReportTab value="dashboard" icon={<LayoutDashboard className="w-3.5 h-3.5" />}>
            Dashboard
          </ReportTab>
          <ReportTab value="register" icon={<Table2 className="w-3.5 h-3.5" />}>
            Manpower Register
          </ReportTab>
        </ReportTabsList>

        <TabsContent value="dashboard" className="mt-4">
          <ManpowerDashboard records={visible} />
        </TabsContent>

        <TabsContent value="register" className="mt-4">

      <ReportCard
        title="Manpower Register"
        bodyClassName="-mx-4 px-4 [&>div]:max-h-[62vh] [&>div]:overflow-auto"
      >
        <Table className="text-[13px] [&_th]:border [&_td]:border [&_th]:border-border [&_td]:border-border">
          <TableHeader>
            {/* Two header rows: at sixteen columns the certificate dates need
                telling apart, and which five feed PIMS is the distinction
                that actually matters when reading a row. */}
            <TableRow>
              <TableHead rowSpan={2} className="sticky left-0 top-0 bg-card z-30 shadow-[inset_0_-1px_0_hsl(var(--border))] min-w-[150px]">Name</TableHead>
              <TableHead rowSpan={2} className="sticky top-0 bg-card z-20 shadow-[inset_0_-1px_0_hsl(var(--border))] text-center">NRIC</TableHead>
              <TableHead rowSpan={2} className="sticky top-0 bg-card z-20 shadow-[inset_0_-1px_0_hsl(var(--border))] text-center">Position</TableHead>
              <TableHead rowSpan={2} className="sticky top-0 bg-card z-20 shadow-[inset_0_-1px_0_hsl(var(--border))] text-center">Contract</TableHead>
              <TableHead rowSpan={2} className="sticky top-0 bg-card z-20 shadow-[inset_0_-1px_0_hsl(var(--border))] text-center">Specification</TableHead>
              <TableHead rowSpan={2} className="sticky top-0 bg-card z-20 shadow-[inset_0_-1px_0_hsl(var(--border))] text-center">PIMS validity</TableHead>
              <TableHead colSpan={5} className="sticky top-0 bg-card z-20 shadow-[inset_0_-1px_0_hsl(var(--border))] text-center border-l text-[9px] uppercase tracking-wide">
                PIMS inputs
              </TableHead>
              <TableHead colSpan={5} className="sticky top-0 bg-card z-20 shadow-[inset_0_-1px_0_hsl(var(--border))] text-center border-l text-[9px] uppercase tracking-wide">
                Independent certificates
              </TableHead>
              <TableHead rowSpan={2} className="sticky top-0 bg-card z-20 shadow-[inset_0_-1px_0_hsl(var(--border))] w-20 border-l"></TableHead>
            </TableRow>
            <TableRow>
              {CERT_COLUMNS.map((c, i) => (
                <TableHead
                  key={c.key}
                  className={cn(
                    "sticky top-10 bg-card z-20 shadow-[inset_0_-1px_0_hsl(var(--border))] text-[9px] text-center whitespace-nowrap",
                    (i === 0 || i === 5) && "border-l",
                  )}
                >
                  {c.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && <TableRow><TableCell colSpan={17} className="text-center text-muted-foreground py-8">Loading...</TableCell></TableRow>}
            {!isLoading && visible.length === 0 && (
              <TableRow>
                <TableCell colSpan={17} className="text-center text-muted-foreground py-8">
                  {filtersActive ? "No manpower matches these filters." : "No manpower registered yet."}
                </TableCell>
              </TableRow>
            )}
            {visible.map((r) => {
              const rs = rosterStatus(r);
              const rowBg = tints.row(rs);
              // The sticky Name column paints its own background or the rows
              // would scroll through it, so it needs the row wash explicitly
              // rather than inheriting it from the <tr>.
              const stickyBg = rowBg
                ? `linear-gradient(${rowBg}, ${rowBg}), hsl(var(--card))`
                : "hsl(var(--card))";
              return (
                <TableRow key={r.id} className="group" style={rowBg ? { background: rowBg } : undefined}>
                  <TableCell
                    className="font-medium sticky left-0 z-10 shadow-[inset_-1px_0_0_hsl(var(--border))]"
                    style={{ background: stickyBg }}
                  >
                    {r.name}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-center">{r.nric}</TableCell>
                  <TableCell className="text-center">{r.position}</TableCell>
                  <TableCell
                    className="text-center"
                    // The CTR number stays reachable on hover: it is what is
                    // stored, and what anyone cross-checking against Contract
                    // Management will be looking for.
                    title={r.contractAttachedTo ?? ""}
                  >
                    {contractLabels.label(r.contractAttachedTo) || "—"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-center">{SPECIFICATION_LABEL[r.specification]}</TableCell>
                  <TableCell className="text-center" style={{ background: tints.cell(rs) }}>
                    <ValidityCell date={r.pimsValidity} />
                  </TableCell>
                  {CERT_COLUMNS.map((c, i) => {
                    const applicable = !c.requiredFor || c.requiredFor.includes(r.specification);
                    return (
                      <TableCell
                        key={c.key}
                        className={cn("text-center", (i === 0 || i === 5) && "border-l")}
                        style={{ background: tints.cell(certState(r[c.key], applicable)) }}
                      >
                        <CertCell date={r[c.key]} applicable={applicable} />
                      </TableCell>
                    );
                  })}
                  <TableCell className="border-l">
                    <div className="flex gap-1 justify-center">
                      <Button size="icon" variant="ghost" title="Edit" onClick={() => openEdit(r)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      {showArchived ? (
                        <>
                          <Button
                            size="icon"
                            variant="ghost"
                            title="Restore to the roster"
                            onClick={() => unarchiveMutation.mutate(r.id)}
                          >
                            <ArchiveRestore className="h-3.5 w-3.5" />
                          </Button>
                          {canDeleteManpower && (
                            <Button
                              size="icon"
                              variant="ghost"
                              className="text-muted-foreground hover:text-destructive"
                              title="Delete permanently — this cannot be undone"
                              disabled={deleteMutation.isPending}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `Delete ${r.name || "this record"} permanently?\n\nTheir certificate dates and PIMS history go with them. Restoring from the archive is no longer possible.`,
                                  )
                                ) {
                                  deleteMutation.mutate(r.id);
                                }
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </>
                      ) : (
                        <Button
                          size="icon"
                          variant="ghost"
                          title="Archive — hides them from the roster, reversibly"
                          onClick={() => archiveMutation.mutate(r.id)}
                        >
                          <Archive className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </ReportCard>
        </TabsContent>
      </Tabs>

      {canImportHse(user?.role) && (
        <HseImportDialog
          title="Import Manpower Records"
          description="Download the template, fill in one row per person, then upload it here. Rows are created one by one, so a bad row is skipped and reported rather than failing the file."
          fileName={config.importFileName}
          columns={HSE_MANPOWER_IMPORT_COLUMNS}
          createRow={(v) => config.api.create(v)}
          open={importOpen}
          onOpenChange={setImportOpen}
          onImported={invalidate}
        />
      )}
    </div>
  );
}
