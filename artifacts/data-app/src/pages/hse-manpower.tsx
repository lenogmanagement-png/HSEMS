import { useState, useMemo, useEffect, type ReactNode } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Archive, ArchiveRestore, ShieldAlert, Users, UserCheck, Timer, AlertTriangle, FileText, Upload, Search, X, LayoutDashboard, Table2, CalendarClock, Trash2, ChevronDown, ChevronUp } from "lucide-react";
import { displayDate, getOgspExpiryStatus, getPimsExpiryStatus, malaysiaDateISO, parsePimsDate } from "@/lib/manpower-validity";
import { READINESS_CARDS, readinessStatus, nextCertificateSort, sortCertificates, type CertificateSort, type ReadinessStatus } from "@/lib/manpower-register";
import { PimsRemindersDialog } from "@/components/pims-reminders-dialog";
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
import { ACCENTS, STATUS_COLORS, useAccents, useIsDark, tooltipStyle } from "@/lib/chart-palette";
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
  EXPIRY_STATUS_LABEL,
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
  plantEntryRegister?: boolean;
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
  plantEntryRegister: true,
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

const optionalCertificateDate = z.string().date().or(z.literal("")).optional().nullable();

const formSchema = z
  .object({
    name: z.string().min(1, "Required"),
    nric: z.string().min(1, "Required"),
    phone: z.string().min(1, "Required"),
    contractAttachedTo: z.string().optional().nullable(),
    position: z.string().min(1, "Required"),
    specification: z.enum(["plant_entry", "wah", "confined_space", "all"]),
    pimsExpiryInput: z.string().trim().refine(
      value => !value || parsePimsDate(value) !== null, "Enter a valid date in DD/MM/YYYY format.",
    ).optional(),
    ogspValidity: z.string().optional().nullable(),
    cidbValidity: z.string().optional().nullable(),
    medicalValidity: z.string().optional().nullable(),
    eVettingValidity: z.string().optional().nullable(),
    safetyBriefingValidity: z.string().optional().nullable(),
    workLeaderValidity: optionalCertificateDate,
    receivingAuthorityValidity: optionalCertificateDate,
    confinedSpaceValidity: optionalCertificateDate,
    wahValidity: optionalCertificateDate,
    shocValidity: optionalCertificateDate,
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
function ValidityCell({ date, today }: { date: string | null; today?: string }) {
  const status = today ? getPimsExpiryStatus(date, today) : getExpiryStatus(date);
  return (
    <div className="flex flex-col gap-1 items-center">
      <span className="text-[11px] tabular-nums">{date && today ? displayDate(date) : date ?? "—"}</span>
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
type CellState = RosterStatus | "missing" | "not_required" | "ogsp_warning";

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
        case "ogsp_warning":
          return `${ACCENTS.orange[dark ? "dark" : "light"]}${cellAlpha}`;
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
 * Existing row-warning and default-order status. Entry Monitoring uses
 * readinessStatus separately for its six dashboard buckets; certificate
 * and row warning thresholds stay unchanged.
 */
function rosterStatus(r: HseManpower, today?: string): RosterStatus {
  if (r.pimsValidity == null) return "incomplete";
  const s = today ? getPimsExpiryStatus(r.pimsValidity, today) : getExpiryStatus(r.pimsValidity);
  return s === "not_applicable" ? "incomplete" : s;
}

type CertKey = Extract<keyof HseManpower, `${string}Validity`>;

/**
 * Every validity date the register holds, in the order HSE reads them: the
 * five PIMS inputs first, then the five independent certificates.
 *
 * Independent certificate dates are optional for all specifications. The five
 * PIMS inputs keep their existing completeness rules.
 */
const CERT_COLUMNS: { key: CertKey; label: string; independent?: boolean }[] = [
  { key: "ogspValidity", label: "OGSP" },
  { key: "cidbValidity", label: "CIDB" },
  { key: "medicalValidity", label: "Medical" },
  { key: "eVettingValidity", label: "E-Vetting" },
  { key: "safetyBriefingValidity", label: "Safety Briefing" },
  { key: "wahValidity", label: "WAH", independent: true },
  { key: "confinedSpaceValidity", label: "Confined Space", independent: true },
  { key: "shocValidity", label: "SHOC", independent: true },
  { key: "workLeaderValidity", label: "Work Leader", independent: true },
  { key: "receivingAuthorityValidity", label: "Receiving Authority", independent: true },
];

/**
 * One certificate date. Compact by necessity — sixteen columns share the
 * width — so the state rides on the colour of the date itself rather than a
 * badge. Blank independent certificates stay neutral; missing PIMS inputs
 * retain their existing warning.
 */
function CertCell({ date, applicable, optional = false, ogspStatus }: {
  date: string | null;
  applicable: boolean;
  optional?: boolean;
  ogspStatus?: ExpiryStatus;
}) {
  if (ogspStatus === "not_applicable") return <span className="text-[10px] text-muted-foreground">Not Provided</span>;
  if (!date && optional) return <span className="text-[10px] text-muted-foreground">Not Provided</span>;
  if (!date) {
    return applicable
      ? <span className="text-[10px] text-destructive">Missing</span>
      : <span className="text-[10px] text-muted-foreground/40">—</span>;
  }
  const status = ogspStatus ?? getExpiryStatus(date);
  return (
    <span
      title={ogspStatus ? EXPIRY_STATUS_LABEL[ogspStatus] : undefined}
      className={cn(
        "text-[10px] tabular-nums whitespace-nowrap",
        status === "expired" && "text-destructive font-medium",
        status === "expiring_soon" && (ogspStatus ? "text-orange-700 dark:text-orange-300 font-medium" : "text-amber-600 font-medium"),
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

function ManpowerFormFields({ register, control, errors }: { register: ReturnType<typeof useForm<FormValues>>["register"]; control: ReturnType<typeof useForm<FormValues>>["control"]; errors: ReturnType<typeof useForm<FormValues>>["formState"]["errors"] }) {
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
        <p className="text-xs text-muted-foreground">All certificate dates are optional. You can add or update them later.</p>
      </div>
      {field("Work Leader validity", "workLeaderValidity", "date")}
      {field("Receiving Authority validity", "receivingAuthorityValidity", "date")}
      {field("Confined Space validity", "confinedSpaceValidity", "date")}
      {field("WAH validity", "wahValidity", "date")}
      {field("SHOC validity", "shocValidity", "date")}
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
  tally: Record<string, number>,
  colors: Record<string, string>,
  stack: readonly { key: string; label: string }[] = STATUS_STACK,
) {
  return stack.map((s) => ({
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
  stack = STATUS_STACK,
}: {
  tally: Record<string, number>;
  colors: Record<string, string>;
  empty: string;
  stack?: readonly { key: string; label: string }[];
}) {
  const data = statusSlices(tally, colors, stack);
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
  stack = STATUS_STACK,
}: {
  label: string;
  sub: string;
  tally: Record<string, number>;
  colors: Record<string, string>;
  stack?: readonly { key: string; label: string }[];
}) {
  const data = statusSlices(tally, colors, stack);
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

/** Names the status colours once for a whole grid of mini pies. */
function StatusKey({ colors, stack = STATUS_STACK }: { colors: Record<string, string>; stack?: readonly { key: string; label: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {stack.map((s) => (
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
  stack = STATUS_STACK,
}: {
  title: string;
  items: { label: string; sub: string; tally: Record<string, number> }[];
  colors: Record<string, string>;
  table: ReactNode;
  stack?: readonly { key: string; label: string }[];
}) {
  return (
    <ReportCard title={title}>
      <StatusKey colors={colors} stack={stack} />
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
                stack={stack}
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
function ManpowerDashboard({ records, today }: { records: HseManpower[]; today?: string }) {
  const colors = useStatusStackColors();
  const accents = useAccents();
  const rosterStack = today ? READINESS_CARDS : STATUS_STACK;
  const rosterColors: Record<string, string> = today
    ? Object.fromEntries(READINESS_CARDS.map(card => [card.key, accents[card.accent]])) : colors;
  const emptyRosterTally = (): Record<string, number> => Object.fromEntries(rosterStack.map(s => [s.key, 0]));
  const classifyRoster = (r: HseManpower) => today ? readinessStatus(r.pimsValidity, today) : rosterStatus(r);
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
    const map = new Map<string, Record<string, number>>();
    for (const r of records) {
      // Grouped by the description, not the CTR number — the axis is read by
      // people, and two rows of the same contract still land together because
      // the label is derived from one stored value.
      const key = contractLabels.label(r.contractAttachedTo) || "Unassigned";
      if (!map.has(key)) map.set(key, emptyRosterTally());
      map.get(key)![classifyRoster(r)]++;
    }
    return Array.from(map, ([label, t]) => ({ label, tally: t, total: Object.values(t).reduce((sum, count) => sum + count, 0) }))
      .sort((a, b) => b.total - a.total);
  })();

  // Report supplied and missing dates independently of specification.
  const byCert = CERT_COLUMNS.map((c) => {
    const t = emptyTally();
    let required = 0;
    for (const r of records) {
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
    acc[classifyRoster(r)]++;
    return acc;
  }, emptyRosterTally());

  /**
   * Coverage across every certificate at once. Sum the same population as
   * the per-certificate rows so the overall pie and breakdown agree.
   */
  const certOverall = byCert.reduce((acc, c) => {
    for (const s of STATUS_STACK) acc[s.key] += c[s.key];
    return acc;
  }, emptyTally());

  // Every certificate date coming due, soonest first — the actionable list.
  const upcoming = records
    .flatMap((r) =>
      CERT_COLUMNS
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
                rows={rosterStack.map((s) => [s.label, overall[s.key]])}
                empty="No manpower in this scope."
              />
            }
          >
            <StatusPie tally={overall} colors={rosterColors} stack={rosterStack} empty="No manpower in this scope." />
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
              colors={rosterColors}
              stack={rosterStack}
              items={byContract.map((c) => ({
                label: c.label,
                sub: `${c.total} ${c.total === 1 ? "person" : "people"}`,
                tally: c.tally,
              }))}
              table={
                <DataTable
                  cols={["Contract", ...rosterStack.map(s => s.label)]}
                  rows={byContract.map((c) => [c.label, ...rosterStack.map(s => c.tally[s.key])])}
                  empty="No manpower in this scope."
                />
              }
            />
          )}
        </div>

        <div className="space-y-2">
          <ChartCard
            title="Certificate coverage"
            subtitle="Certificate dates across the roster. Blank dates are incomplete, never expired or valid."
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
                sub: `${c.required} people`,
                tally: Object.fromEntries(STATUS_STACK.map(s => [s.key, c[s.key]])),
              }))}
              table={
                <DataTable
                  cols={["Certificate", "People", "Valid", "Expiring", "Expired", "Not Provided"]}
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
  const [statusFilter, setStatusFilter] = useState<RosterStatus | ReadinessStatus | null>(null);
  const [certificateSort, setCertificateSort] = useState<CertificateSort<CertKey>>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [tab, setTab] = useState("dashboard");
  const [malaysiaDay, setMalaysiaDay] = useState(malaysiaDateISO);
  useEffect(() => {
    if (!config.plantEntryRegister) return;
    const refresh = () => setMalaysiaDay(malaysiaDateISO());
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [config.plantEntryRegister]);
  const today = config.plantEntryRegister ? malaysiaDay : undefined;
  const canManagePims = config.plantEntryRegister && !!user && user.id > 0 &&
    user.status === "approved" && canImportHse(user.role);
  // Mirrors requireHseSuperAdmin on DELETE /hse/manpower/:id — the same two
  // roles that may import, and that canDeleteHseRecord names on the server.
  const canDeleteManpower = canImportHse(user?.role);
  const tints = useStatusTints();

  const { data: records, isLoading } = useQuery({
    queryKey: [config.queryKey, showArchived ? "archived" : "active"],
    queryFn: () => config.api.list(showArchived),
  });

  const { register, control, handleSubmit, reset, formState: { errors } } = useForm<FormValues>({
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
    mutationFn: ({ id, archived, values }: {
      id: number; archived: boolean; values: Omit<FormValues, "pimsExpiryInput"> & { pimsExpiryDate?: string | null };
    }) => config.api.update(id, values),
    onSuccess: (saved, { archived }) => {
      queryClient.setQueryData<HseManpower[]>([config.queryKey, archived ? "archived" : "active"],
        rows => rows?.map(row => row.id === saved.id ? saved : row));
      invalidate();
      if (config.plantEntryRegister) queryClient.invalidateQueries({ queryKey: ["pims-reminders", "history"] });
      setDialogOpen(false);
      toast({ title: "Record updated" });
    },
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
    reset({
      ...EMPTY_FORM, ...record,
      pimsExpiryInput: record.pimsExpiryDate ? displayDate(record.pimsExpiryDate) : "",
    });
    setDialogOpen(true);
  }

  function onSubmit({ pimsExpiryInput, ...raw }: FormValues) {
    // Strip empty strings so optional date fields become null/undefined
    // (PostgreSQL date columns reject "", only accept null or a valid date)
    const values = Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k, v === "" ? null : v])
    ) as FormValues;

    if (!editing) {
      createMutation.mutate(values);
      return;
    }
    const manualExpiry = parsePimsDate(pimsExpiryInput ?? "");
    const pimsChange = canManagePims && manualExpiry !== (editing.pimsExpiryDate ?? null)
      ? { pimsExpiryDate: manualExpiry } : {};
    updateMutation.mutate({ id: editing.id, archived: !!editing.archivedAt, values: { ...values, ...pimsChange } });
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
      acc[rosterStatus(r, today)]++;
      return acc;
    },
    { valid: 0, expiring_soon: 0, expired: 0, incomplete: 0 } as Record<RosterStatus, number>,
  );

  const readinessCounts = scoped.reduce((acc, r) => {
    acc[readinessStatus(r.pimsValidity, malaysiaDay)]++;
    return acc;
  }, { valid: 0, expiring_30: 0, expiring_60: 0, expiring_90: 0, expired: 0, incomplete: 0 });

  // Whatever needs attention floats: expired first, then expiring soon, then
  // everyone else. Within a rank the nearest date leads, so the row at the
  // top is always the most overdue one.
  const RANK: Record<RosterStatus, number> = { expired: 0, expiring_soon: 1, incomplete: 2, valid: 2 };
  const defaultVisible = (statusFilter ? scoped.filter((r) =>
    (config.plantEntryRegister ? readinessStatus(r.pimsValidity, malaysiaDay) : rosterStatus(r, today)) === statusFilter) : scoped)
    .slice()
    .sort((a, b) => {
      const d = RANK[rosterStatus(a, today)] - RANK[rosterStatus(b, today)];
      if (d !== 0) return d;
      if (a.pimsValidity !== b.pimsValidity) {
        if (a.pimsValidity == null) return 1;
        if (b.pimsValidity == null) return -1;
        return a.pimsValidity < b.pimsValidity ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
  const visible = sortCertificates(defaultVisible, config.plantEntryRegister ? certificateSort : null);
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
  function pickStatus(next: RosterStatus | ReadinessStatus | null) {
    setStatusFilter((cur) => (next !== null && cur === next ? null : next));
    if (next !== null) setTab("register");
  }

  function sortHeader(key: CertKey, label: string) {
    if (!config.plantEntryRegister) return label;
    const direction = certificateSort?.key === key ? certificateSort.direction : null;
    return (
      <button type="button" className="inline-flex items-center justify-center gap-1 w-full rounded px-1 py-2 hover:bg-muted/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setCertificateSort(current => nextCertificateSort(current, key))}
        title={direction === "descending" ? "Restore default order" : direction === "ascending" ? "Sort latest to earliest" : "Sort earliest to latest"}>
        {label}
        {direction === "ascending" && <ChevronUp className="w-3 h-3 shrink-0" aria-hidden="true" />}
        {direction === "descending" && <ChevronDown className="w-3 h-3 shrink-0" aria-hidden="true" />}
      </button>
    );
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
        <div className="ml-auto flex flex-wrap items-center gap-2">
        {canManagePims && <PimsRemindersDialog />}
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
              <ManpowerFormFields register={register} control={control} errors={errors} />
              {editing && canManagePims && (
                <div className="mb-4 space-y-1.5">
                  <Label htmlFor="pimsExpiryInput">PIMS Expiry Date</Label>
                  <Controller
                    name="pimsExpiryInput"
                    control={control}
                    render={({ field }) => (
                      <div className="flex flex-wrap gap-2">
                        <Input {...field} id="pimsExpiryInput" value={field.value ?? ""} placeholder="DD/MM/YYYY"
                          aria-invalid={!!errors.pimsExpiryInput} aria-describedby="pims-expiry-help" className="w-40" />
                        <Input type="date" aria-label="Pick PIMS expiry date" className="w-auto" min="0001-01-01" max="9999-12-31"
                          value={parsePimsDate(field.value ?? "") ?? ""}
                          onChange={event => field.onChange(event.target.value ? displayDate(event.target.value) : "")} />
                      </div>
                    )}
                  />
                  <p id="pims-expiry-help" className="text-xs text-muted-foreground">
                    {errors.pimsExpiryInput?.message ?? (
                      <>Leave blank to use the certificate dates.{!editing.pimsExpiryDate && editing.pimsValidity
                        ? ` Current PIMS expiry: ${displayDate(editing.pimsValidity)}.` : ""}</>
                    )}
                  </p>
                </div>
              )}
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

      <KpiRow cols={config.plantEntryRegister ? 7 : 5}>
        <KpiTile
          label="Total Personnel"
          value={scoped.length}
          sub={statusFilter ? "Show all statuses" : "On the HSE roster"}
          accent="teal"
          icon={<Users className="w-3.5 h-3.5" />}
          onClick={() => pickStatus(null)}
          active={statusFilter === null}
        />
        {config.plantEntryRegister ? READINESS_CARDS.map(card => (
          <KpiTile key={card.key} label={card.label} value={readinessCounts[card.key]}
            sub={card.sub} accent={card.accent}
            icon={card.key === "valid" ? <UserCheck className="w-3.5 h-3.5" /> : card.key === "expired" ? <AlertTriangle className="w-3.5 h-3.5" /> : card.key === "incomplete" ? <FileText className="w-3.5 h-3.5" /> : <Timer className="w-3.5 h-3.5" />}
            onClick={() => pickStatus(card.key)} active={statusFilter === card.key} />
        )) : <>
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
          sub={today ? "No PIMS expiry date" : "Missing a certificate"}
          accent="orange"
          icon={<FileText className="w-3.5 h-3.5" />}
          onClick={() => pickStatus("incomplete")}
          active={statusFilter === "incomplete"}
        />
        </>}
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
          <ManpowerDashboard records={visible} today={today} />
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
              <TableHead rowSpan={2} aria-sort={config.plantEntryRegister && certificateSort?.key === "pimsValidity" ? certificateSort.direction : undefined} className="sticky top-0 bg-card z-20 shadow-[inset_0_-1px_0_hsl(var(--border))] text-center">{sortHeader("pimsValidity", "PIMS validity")}</TableHead>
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
                  aria-sort={config.plantEntryRegister && certificateSort?.key === c.key ? certificateSort.direction : undefined}
                  className={cn(
                    "sticky top-10 bg-card z-20 shadow-[inset_0_-1px_0_hsl(var(--border))] text-[9px] text-center whitespace-nowrap",
                    (i === 0 || i === 5) && "border-l",
                  )}
                >
                  {sortHeader(c.key, c.label)}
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
              const rs = rosterStatus(r, today);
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
                    <ValidityCell date={r.pimsValidity} today={today} />
                  </TableCell>
                  {CERT_COLUMNS.map((c, i) => {
                    const optional = !!c.independent;
                    const applicable = !optional;
                    const ogspStatus = today && c.key === "ogspValidity" ? getOgspExpiryStatus(r[c.key], today) : undefined;
                    const state = ogspStatus === "not_applicable" ? "incomplete"
                      : ogspStatus === "expiring_soon" ? "ogsp_warning"
                      : ogspStatus ?? certState(r[c.key], applicable);
                    return (
                      <TableCell
                        key={c.key}
                        className={cn("text-center", (i === 0 || i === 5) && "border-l")}
                        style={{ background: tints.cell(state) }}
                      >
                        <CertCell date={r[c.key]} applicable={applicable} optional={optional} ogspStatus={ogspStatus} />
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
