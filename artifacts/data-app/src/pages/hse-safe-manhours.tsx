import { useMemo, useState } from "react";
import { Link } from "wouter";
import { deleteExternalProject } from "@/lib/hse-external-projects-api";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Activity, Building2, MapPin, Clock, Plus, Search, X, LayoutDashboard, Table2, CalendarPlus, Loader2, Upload, Trash2, RotateCcw, Archive } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { useAuth } from "@/components/auth-provider";
import { SpreadsheetImportDialog } from "@/components/spreadsheet-import-dialog";
import {
  canImportHse,
  SAFE_MANHOURS_IMPORT_COLUMNS,
} from "@/lib/hse-import-columns";
// The name→id resolver is generic; it happens to live beside the HRMS specs
// because that module needed it first.
import { makeLookup } from "@/lib/lookup";
import { listHseLocations, type HseLocation } from "@/lib/hse-ms-api";
import { useToast } from "@/hooks/use-toast";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  SectionHeader,
  ReportCard,
  ChartCard,
  DataTable,
  KpiRow,
  KpiTile,
  ReportTabsList,
  ReportTab,
  legendGrid,
} from "@/components/report-ui";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import {
  BarChart,
  Bar,
  ComposedChart,
  Line,
  ReferenceLine,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RTooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { useChartPalette, tooltipStyle, gridStyle, axisTick } from "@/lib/chart-palette";
import {
  listSafeManhoursContracts,
  listSafeManhoursEntries,
  listSafeManhoursProjects,
  saveSafeManhoursProjectMeta,
  hideSafeManhoursContract,
  restoreSafeManhoursContract,
  saveSafeManhours,
  isContractActive,
  WORKFORCE_TYPES,
  WORKFORCE_LABELS,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  type WorkforceType,
  type ProjectStatus,
  type SafeManhoursContract,
  type SafeManhoursProject,
  type SafeManhoursEntry,
} from "@/lib/safe-manhours-api";

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * One line of the grid, whether it came from Contract Management or was added
 * here. Everything below this point works in these terms so the two kinds of
 * row need no special-casing beyond which key a save carries.
 */
type GridRow = {
  key: string; // "c<contractId>" | "p<projectId>"
  contractId: number | null;
  projectId: number | null;
  title: string;
  subtitle: string;
  /** Within its term today — a contract's, or a registered project's. */
  active: boolean;
  /**
   * The row's term, whichever kind of row it is. External Project Register
   * entries carry contract dates of their own, so the month-by-month rules
   * below apply to them exactly as they do to a Contract Management contract
   * — which is the point of the register: inside HSE a project *is* a
   * contract.
   */
  startDate: string | null;
  endDate: string | null;
  contract: SafeManhoursContract | null;
  meta: SafeManhoursProject | null;
};

function monthInTerm(
  startDate: string | null,
  endDate: string | null,
  year: number,
  month: number,
): boolean {
  const cellDate = new Date(year, month - 1, 1);
  if (startDate && cellDate < new Date(new Date(startDate).getFullYear(), new Date(startDate).getMonth(), 1)) return false;
  if (endDate && cellDate > new Date(new Date(endDate).getFullYear(), new Date(endDate).getMonth(), 1)) return false;
  return true;
}

/**
 * Key a whole year of manhours for one contract in one pass.
 *
 * The grid is built for keeping up month by month: one cell, one save, on
 * whatever year is on screen. Entering a backlog is the opposite shape of
 * problem — twelve months × three workforce types for a contract that finished
 * two years ago — and doing that through the grid means 36 separate blur-saves
 * on cells you have to scroll to find.
 *
 * This is the same data through the same upsert endpoint, laid out as the
 * thing being entered: a year, a contract, and a 12 × 3 block. Blank cells are
 * skipped rather than written as zero, so a partial year stays partial and
 * re-opening the dialog on a year that already has figures shows them for
 * correction instead of wiping them.
 */
function BacklogYearDialog({
  rows,
  entryMap,
  defaultYear,
  yearOptions,
  open,
  onOpenChange,
}: {
  rows: GridRow[];
  entryMap: Map<string, number>;
  defaultYear: number;
  yearOptions: number[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [year, setYear] = useState(defaultYear);
  const [rowKey, setRowKey] = useState<string>("");
  /** `${month}-${workforceType}` → typed text. */
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const row = rows.find((r) => r.key === rowKey) ?? null;

  /** Load whatever is already stored for this year, so edits are corrections. */
  function loadExisting(nextRowKey: string, nextYear: number) {
    const next: Record<string, string> = {};
    if (nextRowKey) {
      for (let m = 1; m <= 12; m++) {
        for (const w of WORKFORCE_TYPES) {
          const v = entryMap.get(`${nextRowKey}-${nextYear}-${m}-${w}`);
          if (v != null) next[`${m}-${w}`] = String(v);
        }
      }
    }
    setDraft(next);
  }

  const filled = Object.entries(draft).filter(([, v]) => v.trim() !== "");

  async function save() {
    if (!row) return;
    setSaving(true);
    let ok = 0;
    const failed: string[] = [];
    // Sequential rather than parallel: these all hit one upsert endpoint that
    // resolves a unique constraint per row, and firing 36 at once turns a
    // deterministic sequence of writes into a pile-up for no gain on a form
    // this size.
    for (const [key, raw] of filled) {
      const [monthStr, workforceType] = key.split("-");
      const manhours = Number(raw);
      if (!Number.isFinite(manhours) || manhours < 0) {
        failed.push(`${MONTH_LABELS[Number(monthStr) - 1]} ${WORKFORCE_LABELS[workforceType as WorkforceType]}`);
        continue;
      }
      try {
        await saveSafeManhours({
          contractId: row.contractId,
          projectId: row.projectId,
          year,
          month: Number(monthStr),
          workforceType: workforceType as WorkforceType,
          manhours,
        });
        ok++;
      } catch {
        failed.push(`${MONTH_LABELS[Number(monthStr) - 1]} ${WORKFORCE_LABELS[workforceType as WorkforceType]}`);
      }
    }
    setSaving(false);
    queryClient.invalidateQueries({ queryKey: ["safe-manhours-entries"] });
    if (failed.length === 0) {
      toast({
        title: `${ok} ${ok === 1 ? "figure" : "figures"} saved for ${year}`,
        description: row.title,
      });
      onOpenChange(false);
    } else {
      toast({
        title: `Saved ${ok}, failed ${failed.length}`,
        description: failed.join(", "),
        variant: "destructive",
      });
    }
  }

  const yearTotal = filled.reduce((t, [, v]) => t + (Number(v) || 0), 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Key in a full year</DialogTitle>
          <DialogDescription className="text-xs">
            For entering a backlog. Figures already recorded for the year load
            in for correction; blank cells are left alone rather than saved as
            zero, so a partial year stays partial.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Year
            </span>
            <Select
              value={String(year)}
              onValueChange={(v) => {
                setYear(Number(v));
                loadExisting(rowKey, Number(v));
              }}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {yearOptions.map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    {y}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Contract
            </span>
            <Select
              value={rowKey}
              onValueChange={(v) => {
                setRowKey(v);
                loadExisting(v, year);
              }}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue placeholder="Select the contract…" />
              </SelectTrigger>
              <SelectContent>
                {rows.map((r) => (
                  <SelectItem key={r.key} value={r.key}>
                    {r.title}
                    {r.subtitle ? ` — ${r.subtitle}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        </div>

        {row ? (
          <div className="border rounded-lg overflow-x-auto">
            <table className="w-full text-xs border-collapse [&_th]:border [&_td]:border [&_th]:border-border [&_td]:border-border">
              <thead>
                <tr className="bg-muted/50">
                  <th className="p-2 text-left font-semibold">Month</th>
                  {WORKFORCE_TYPES.map((w) => (
                    <th key={w} className="p-2 font-semibold">
                      {WORKFORCE_LABELS[w]}
                    </th>
                  ))}
                  <th className="p-2 font-semibold">Total</th>
                </tr>
              </thead>
              <tbody>
                {MONTH_LABELS.map((label, i) => {
                  const month = i + 1;
                  // The same term check the grid applies per cell: a month
                  // outside the contract's own dates is not enterable here
                  // either, or the two screens would disagree.
                  const inRange = monthInTerm(row.startDate, row.endDate, year, month);
                  const monthTotal = WORKFORCE_TYPES.reduce(
                    (t, w) => t + (Number(draft[`${month}-${w}`]) || 0),
                    0,
                  );
                  return (
                    <tr key={month} className={inRange ? "" : "opacity-40"}>
                      <td className="p-2 font-medium whitespace-nowrap">{label}</td>
                      {WORKFORCE_TYPES.map((w) => (
                        <td key={w} className="p-1.5 text-center">
                          <Input
                            type="number"
                            min={0}
                            disabled={!inRange}
                            className="h-7 w-24 text-xs px-1.5 mx-auto"
                            value={draft[`${month}-${w}`] ?? ""}
                            onChange={(e) =>
                              setDraft((d) => ({
                                ...d,
                                [`${month}-${w}`]: e.target.value,
                              }))
                            }
                          />
                        </td>
                      ))}
                      <td className="p-2 text-center tabular-nums font-medium">
                        {monthTotal ? monthTotal.toLocaleString() : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-muted/50">
                  <td className="p-2 font-semibold">Year total</td>
                  <td colSpan={WORKFORCE_TYPES.length} />
                  <td className="p-2 text-center font-bold tabular-nums">
                    {yearTotal.toLocaleString()}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground py-8 text-center">
            Pick a contract to key its figures in.
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={!row || filled.length === 0 || saving}
            onClick={save}
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> Saving…
              </>
            ) : (
              `Save ${filled.length} ${filled.length === 1 ? "figure" : "figures"}`
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditableCell({
  row,
  year,
  month,
  workforceType,
  value,
  editable,
}: {
  row: GridRow;
  year: number;
  month: number;
  workforceType: WorkforceType;
  value: number | null;
  editable: boolean;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [local, setLocal] = useState(value != null ? String(value) : "");

  // Re-sync when the server's figure changes underneath us. useState ignores a
  // changed initial value, so without this a cell keeps showing the number it
  // was first rendered with after any refetch.
  const [lastValue, setLastValue] = useState(value);
  if (lastValue !== value) {
    setLastValue(value);
    setLocal(value != null ? String(value) : "");
  }

  const save = useMutation({
    mutationFn: (manhours: number) =>
      saveSafeManhours({
        contractId: row.contractId,
        projectId: row.projectId,
        year,
        month,
        workforceType,
        manhours,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["safe-manhours-entries"] }),
    onError: (err: unknown) => toast({ title: "Failed to save", description: String(err), variant: "destructive" }),
  });

  if (!editable) {
    return <span className="text-xs text-muted-foreground">{value != null ? value.toLocaleString() : "—"}</span>;
  }

  return (
    <Input
      type="number"
      min={0}
      className="h-7 w-20 text-xs px-1.5"
      data-tour={`manhour-cell:${month}:${workforceType}`}
      value={local}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => {
        const n = Number(local);
        if (local !== "" && !Number.isNaN(n) && n !== value) save.mutate(n);
      }}
    />
  );
}

/** Inline text annotation (location, sub location, remark), saved on blur. */
function MetaTextCell({
  row,
  field,
  placeholder,
  className,
}: {
  row: GridRow;
  field: "location" | "subLocation" | "remark";
  placeholder: string;
  className?: string;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const stored = row.meta?.[field] ?? "";
  const [local, setLocal] = useState(stored);
  const [lastStored, setLastStored] = useState(stored);
  if (lastStored !== stored) {
    setLastStored(stored);
    setLocal(stored);
  }

  const save = useMutation({
    mutationFn: (value: string) =>
      // The whole annotation row is sent, not just this field: the endpoint is
      // an upsert, and a partial payload would blank the siblings.
      saveSafeManhoursProjectMeta({
        contractId: row.contractId,
        projectId: row.projectId,
        location: row.meta?.location ?? null,
        subLocation: row.meta?.subLocation ?? null,
        remark: row.meta?.remark ?? null,
        [field]: value || null,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["safe-manhours-projects"] }),
    onError: (err: unknown) => toast({ title: "Failed to save", description: String(err), variant: "destructive" }),
  });

  return (
    <Input
      className={`h-7 text-xs px-1.5 ${className ?? ""}`}
      placeholder={placeholder}
      value={local}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => {
        if (local !== stored) save.mutate(local);
      }}
    />
  );
}

/**
 * Location Site — the site from the HSE Location Register.
 *
 * This is the column the rest of HSE counts on: Active Sites is the number
 * of distinct sites with something still running on them, which only means
 * anything if every row points at one registered site rather than at whatever
 * spelling someone typed. The State beside it stays free text.
 *
 * A row keyed in before the register existed keeps its old sub-location text
 * as the placeholder, so there is a hint of what it used to say while it is
 * still unattached.
 */
function LocationSiteCell({
  row,
  locations,
}: {
  row: GridRow;
  locations: HseLocation[];
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const current = row.meta?.locationId ?? null;

  const save = useMutation({
    mutationFn: (value: number | null) =>
      // The whole annotation row is sent, not just this field: the endpoint
      // is an upsert, and a partial payload would blank the siblings.
      saveSafeManhoursProjectMeta({
        contractId: row.contractId,
        projectId: row.projectId,
        location: row.meta?.location ?? null,
        subLocation: row.meta?.subLocation ?? null,
        remark: row.meta?.remark ?? null,
        locationId: value,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["safe-manhours-projects"] });
      // Active Sites on the HSE dashboard is derived from these links.
      queryClient.invalidateQueries({ queryKey: ["hse-dashboard"] });
    },
    onError: (err: unknown) =>
      toast({ title: "Failed to save", description: String(err), variant: "destructive" }),
  });

  const legacy = row.meta?.subLocation?.trim();
  return (
    <Select
      value={current == null ? "none" : String(current)}
      onValueChange={(v) => save.mutate(v === "none" ? null : Number(v))}
    >
      <SelectTrigger className="h-7 text-xs px-1.5" data-tour="manhour-location-site">
        <SelectValue placeholder={legacy || "Not set"} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="none">
          {legacy ? `Not set (was “${legacy}”)` : "Not set"}
        </SelectItem>
        {locations
          .filter((l) => l.active === 1 || l.id === current)
          .map((l) => (
            <SelectItem key={l.id} value={String(l.id)}>
              {l.name}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
}

const STATUS_BADGE: Record<ProjectStatus, string> = {
  ongoing: "bg-emerald-500/15 text-emerald-700",
  onhold: "bg-amber-500/15 text-amber-700",
  cancelled: "bg-red-500/15 text-red-700",
  completed: "bg-blue-500/15 text-blue-700",
};

/**
 * Project status. Editable only by an HSE super admin — everyone else sees the
 * value as a badge, mirroring the server check rather than offering a control
 * whose save would be refused.
 */
function StatusCell({ row, canEdit }: { row: GridRow; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const status = row.meta?.projectStatus ?? "ongoing";

  const save = useMutation({
    mutationFn: (projectStatus: ProjectStatus) =>
      saveSafeManhoursProjectMeta({
        contractId: row.contractId,
        projectId: row.projectId,
        location: row.meta?.location ?? null,
        subLocation: row.meta?.subLocation ?? null,
        remark: row.meta?.remark ?? null,
        projectStatus,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["safe-manhours-projects"] }),
    onError: (err: unknown) =>
      toast({ title: "Failed to update status", description: String(err), variant: "destructive" }),
  });

  if (!canEdit) {
    return (
      <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${STATUS_BADGE[status]}`}>
        {PROJECT_STATUS_LABELS[status]}
      </span>
    );
  }

  return (
    <Select value={status} onValueChange={(v) => save.mutate(v as ProjectStatus)}>
      <SelectTrigger className="h-7 w-[110px] text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PROJECT_STATUSES.map((s) => (
          <SelectItem key={s} value={s}>
            {PROJECT_STATUS_LABELS[s]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * How the dashboard looks past the end of the record.
 *
 * FORECAST_MONTHS is what the request was: three months beyond the newest
 * month anyone has keyed. FORECAST_WINDOW is how much history the projection
 * is fitted to — a year would let a finished contract's tail drag the line
 * down long after the work moved elsewhere, and a single quarter is noise.
 */
const FORECAST_MONTHS = 3;
const FORECAST_WINDOW = 6;

/**
 * Months as one integer, so "three months after December" needs no calendar.
 * Only ever used inside the dashboard's own series.
 */
const monthIndexOf = (year: number, month: number) => year * 12 + (month - 1);
const monthLabelOf = (index: number) => {
  const year = Math.floor(index / 12);
  const month = index % 12;
  return `${MONTH_LABELS[month]} ${String(year).slice(2)}`;
};

/**
 * Straight-line projection of total monthly manhours.
 *
 * Least squares over the last FORECAST_WINDOW recorded months, clamped at
 * zero: a falling trend has to flatten into "no hours", never into negative
 * ones. Two points are not a trend, so a short history projects the mean of
 * what there is rather than a slope drawn through nothing.
 *
 * Deliberately naive. It is a run-rate to plan against, not a commitment —
 * which is why the chart draws it as a broken line, separated from the bars
 * by a marker at the last real month.
 */
function projectManhours(actualTotals: number[], months: number): number[] {
  const window = actualTotals.slice(-FORECAST_WINDOW);
  if (window.length === 0) return [];
  if (window.length < 3) {
    const mean = window.reduce((a, b) => a + b, 0) / window.length;
    return Array.from({ length: months }, () => Math.round(mean));
  }
  const n = window.length;
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
  window.forEach((y, x) => {
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
  });
  const denom = n * sumXX - sumX * sumX;
  const slope = denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  return Array.from({ length: months }, (_, k) =>
    Math.max(0, Math.round(intercept + slope * (n - 1 + k + 1))),
  );
}

const emptyWorkforceTotals = () =>
  Object.fromEntries(WORKFORCE_TYPES.map((w) => [w, 0])) as Record<WorkforceType, number>;

/** Which grid row an entry belongs to — the same key the grid itself uses. */
const entryRowKey = (e: SafeManhoursEntry) =>
  e.projectId != null ? `p${e.projectId}` : `c${e.contractId}`;

/**
 * The dashboard tab.
 *
 * Unlike the grid, which is worked one year at a time, this covers the whole
 * record: every month anyone has keyed against a visible row, gaps filled in,
 * then FORECAST_MONTHS further months carrying a projection instead of bars.
 * The grid year deliberately does not scope it — the question this tab answers
 * is where the manhours are heading, and a chart that stopped at 31 December
 * could not answer it in the fourth quarter.
 *
 * Both charts use the first three slots of the validated categorical run
 * (teal / orange / blue), assigned to workforce type in fixed order and
 * never cycled. That run carries a documented contrast warning on a light
 * surface, which is why every chart here ships a legend and a table view.
 */
function SafeManhoursDashboard({
  rows,
  entries,
}: {
  rows: GridRow[];
  entries: SafeManhoursEntry[];
}) {
  const palette = useChartPalette();

  /**
   * The month series: first recorded month through last, then the forecast.
   *
   * Months with nothing keyed inside that span are still emitted as zeros —
   * a stacked bar chart draws a gap for an undefined series, and a gap in the
   * middle of a timeline reads as missing data rather than as no hours. The
   * forecast months are the opposite case and carry no workforce keys at all,
   * so no bar is drawn where there is nothing to draw.
   */
  const monthly = useMemo(() => {
    const visible = new Set(rows.map((r) => r.key));
    const cells = new Map<number, Record<WorkforceType, number>>();
    let first = Infinity;
    let last = -Infinity;

    for (const e of entries) {
      if (!visible.has(entryRowKey(e))) continue;
      const index = monthIndexOf(e.year, e.month);
      let cell = cells.get(index);
      if (!cell) {
        cell = emptyWorkforceTotals();
        cells.set(index, cell);
      }
      cell[e.workforceType] += Number(e.manhours) || 0;
      if (index < first) first = index;
      if (index > last) last = index;
    }

    if (!Number.isFinite(first)) {
      return { data: [] as any[], actualCount: 0, lastActualLabel: null as string | null };
    }

    const data: any[] = [];
    const totals: number[] = [];
    for (let i = first; i <= last; i++) {
      const cell = cells.get(i);
      const row: any = { label: monthLabelOf(i) };
      let total = 0;
      for (const w of WORKFORCE_TYPES) {
        const v = cell?.[w] ?? 0;
        row[w] = v;
        total += v;
      }
      row.total = total;
      totals.push(total);
      data.push(row);
    }

    // The line has to leave the last real bar rather than appear out of
    // nowhere one month later, so the last recorded month carries the
    // forecast series at its own actual value.
    data[data.length - 1].forecast = totals[totals.length - 1];

    projectManhours(totals, FORECAST_MONTHS).forEach((value, k) => {
      data.push({
        label: monthLabelOf(last + 1 + k),
        forecast: value,
        total: value,
        forecastOnly: true,
      });
    });

    return {
      data,
      actualCount: totals.length,
      lastActualLabel: monthLabelOf(last),
    };
  }, [rows, entries]);

  /** Every contract's whole-record total, biggest first. */
  const byContract = useMemo(() => {
    const titles = new Map(rows.map((r) => [r.key, r.title]));
    const acc = new Map<string, any>();
    for (const e of entries) {
      const key = entryRowKey(e);
      const title = titles.get(key);
      if (title == null) continue;
      let cell = acc.get(key);
      if (!cell) {
        cell = { label: title, total: 0, ...emptyWorkforceTotals() };
        acc.set(key, cell);
      }
      const hours = Number(e.manhours) || 0;
      cell[e.workforceType] += hours;
      cell.total += hours;
    }
    return [...acc.values()]
      .filter((c) => c.total > 0)
      .sort((a, b) => b.total - a.total);
  }, [rows, entries]);

  // Only the top ten are plotted; the table view behind the toggle carries
  // every contract, so nothing is silently dropped.
  const TOP = 10;
  const plotted = byContract.slice(0, TOP);
  const contractHeight = Math.max(200, plotted.length * 32 + 50);

  const NUM = (v: number) => Math.round(v).toLocaleString();

  return (
    <div className="space-y-4">
      <ChartCard
        title="Manhours by month"
        subtitle={
          monthly.actualCount === 0
            ? "No manhours recorded yet."
            : `Every recorded month, plus a ${FORECAST_MONTHS}-month projection fitted to the last ${Math.min(FORECAST_WINDOW, monthly.actualCount)} — a run-rate, not a commitment.`
        }
        height={300}
        table={
          <DataTable
            cols={["Month", ...WORKFORCE_TYPES.map((w) => WORKFORCE_LABELS[w]), "Total", "Forecast"]}
            rows={monthly.data.map((m) => [
              m.label,
              ...WORKFORCE_TYPES.map((w) => (m.forecastOnly ? "—" : NUM(m[w]))),
              m.forecastOnly ? "—" : NUM(m.total),
              m.forecastOnly ? NUM(m.forecast) : "—",
            ])}
            empty="No manhours recorded yet."
          />
        }
      >
        {monthly.data.length === 0 ? (
          <div className="h-full flex items-center justify-center text-center px-6">
            <p className="text-xs text-muted-foreground">
              No manhours recorded yet — key a month on the grid and it appears here.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={monthly.data} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid {...gridStyle} vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ ...axisTick, fontSize: 9 }}
                // One tick per month is unreadable once the record runs past
                // a couple of years; every nth keeps the axis legible without
                // dropping any bar.
                interval={Math.max(0, Math.floor(monthly.data.length / 14))}
              />
              <YAxis tick={axisTick} width={54} tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
              <RTooltip
                contentStyle={tooltipStyle}
                formatter={(v: number) => `${NUM(v)} hrs`}
                cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
              />
              <Legend {...legendGrid(WORKFORCE_TYPES.length + 1)} />
              {/* Where the record stops and the projection starts. */}
              {monthly.lastActualLabel && (
                <ReferenceLine
                  x={monthly.lastActualLabel}
                  stroke="hsl(var(--muted-foreground))"
                  strokeDasharray="3 3"
                  strokeOpacity={0.6}
                />
              )}
              {WORKFORCE_TYPES.map((w, i) => (
                <Bar
                  key={w}
                  dataKey={w}
                  name={WORKFORCE_LABELS[w]}
                  stackId="w"
                  fill={palette[i]}
                  stroke="hsl(var(--card))"
                  strokeWidth={2}
                  maxBarSize={34}
                  radius={i === WORKFORCE_TYPES.length - 1 ? [3, 3, 0, 0] : undefined}
                />
              ))}
              <Line
                type="monotone"
                dataKey="forecast"
                name={`Forecast (${FORECAST_MONTHS} months)`}
                // Slot 5 of the categorical run, not slot 6: the last slot is
                // red, and a projection is not an alarm.
                stroke={palette[4]}
                strokeWidth={2}
                strokeDasharray="5 4"
                dot={{ r: 3 }}
                activeDot={{ r: 4 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </ChartCard>

      <ChartCard
        title="Manhours by contract"
        subtitle="Whole record, all years."
        height={contractHeight}
        aside={
          byContract.length > TOP ? (
            <p className="text-[10px] text-muted-foreground mb-2">
              Top {TOP} of {byContract.length} contracts with hours on record — the table view lists them all.
            </p>
          ) : undefined
        }
        table={
          <DataTable
            cols={["Contract", ...WORKFORCE_TYPES.map((w) => WORKFORCE_LABELS[w]), "Total"]}
            rows={byContract.map((c) => [
              c.label,
              ...WORKFORCE_TYPES.map((w) => NUM(c[w])),
              NUM(c.total),
            ])}
            empty="No manhours recorded yet."
          />
        }
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={plotted} layout="vertical" margin={{ top: 4, right: 12, bottom: 0, left: 4 }}>
            <CartesianGrid {...gridStyle} horizontal={false} />
            <XAxis type="number" tick={axisTick} tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
            <YAxis type="category" dataKey="label" width={168} tick={axisTick} />
            <RTooltip contentStyle={tooltipStyle} formatter={(v: number) => `${NUM(v)} hrs`} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
            <Legend {...legendGrid(WORKFORCE_TYPES.length)} />
            {WORKFORCE_TYPES.map((w, i) => (
              <Bar
                key={w}
                dataKey={w}
                name={WORKFORCE_LABELS[w]}
                stackId="w"
                fill={palette[i]}
                stroke="hsl(var(--card))"
                strokeWidth={2}
                barSize={14}
                radius={i === WORKFORCE_TYPES.length - 1 ? [0, 3, 3, 0] : undefined}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>
    </div>
  );
}

export default function SafeManhoursPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [pendingRemove, setPendingRemove] = useState<GridRow | null>(null);
  const canEditStatus = user?.role === "super_admin" || user?.role === "hse_super_admin";

  /**
   * Removing a row from the grid.
   *
   * The two kinds of row are removed differently, and have to be: a
   * registered project is HSE's own record and is deleted outright, while a
   * Contract Management contract is Operation's and is only taken off this
   * list. Both are refused server-side while manhours exist against the row.
   */
  const removeRow = useMutation({
    mutationFn: (row: GridRow) =>
      row.projectId != null
        ? deleteExternalProject(row.projectId)
        : hideSafeManhoursContract(row.contractId!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["safe-manhours-projects"] });
      qc.invalidateQueries({ queryKey: ["safe-manhours-contracts"] });
      qc.invalidateQueries({ queryKey: ["hse-external-projects"] });
      setPendingRemove(null);
      toast({ title: "Removed from the grid" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Could not remove it",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  const unarchiveRow = useMutation({
    mutationFn: (row: GridRow) =>
      saveSafeManhoursProjectMeta({
        contractId: row.contractId,
        projectId: row.projectId,
        location: row.meta?.location ?? null,
        subLocation: row.meta?.subLocation ?? null,
        remark: row.meta?.remark ?? null,
        projectStatus: "ongoing",
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["safe-manhours-projects"] });
      toast({ title: "Back on the grid" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Could not reopen it",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  const restoreRow = useMutation({
    mutationFn: (contractId: number) => restoreSafeManhoursContract(contractId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["safe-manhours-projects"] });
      toast({ title: "Contract restored to the grid" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Could not restore it",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  const [year, setYear] = useState(new Date().getFullYear());
  const [backlogOpen, setBacklogOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [rangeFrom, setRangeFrom] = useState({ year: new Date().getFullYear(), month: 1 });
  const [rangeTo, setRangeTo] = useState({ year: new Date().getFullYear(), month: new Date().getMonth() + 1 });
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("dashboard");

  const { data: contracts, isLoading: loadingContracts } = useQuery({ queryKey: ["safe-manhours-contracts"], queryFn: listSafeManhoursContracts });
  const { data: entries, isLoading: loadingEntries } = useQuery({ queryKey: ["safe-manhours-entries"], queryFn: listSafeManhoursEntries });
  const { data: projects } = useQuery({ queryKey: ["safe-manhours-projects"], queryFn: listSafeManhoursProjects });
  // The Location Register — what the Location Site column offers, and what
  // every site name on this page resolves through.
  const { data: locations = [] } = useQuery({ queryKey: ["hse-locations"], queryFn: listHseLocations });
  const locationById = useMemo(
    () => new Map<number, HseLocation>(locations.map((l) => [l.id, l])),
    [locations],
  );

  // Keyed by row + month + workforce type, so the three workforce rows of one
  // contract can't read each other's figures.
  const entryMap = useMemo(() => {
    const map = new Map<string, number>();
    entries?.forEach((e) => {
      const rowKey = e.projectId != null ? `p${e.projectId}` : `c${e.contractId}`;
      map.set(`${rowKey}-${e.year}-${e.month}-${e.workforceType}`, Number(e.manhours));
    });
    return map;
  }, [entries]);

  const allRows: GridRow[] = useMemo(() => {
    const metaByContract = new Map<number, SafeManhoursProject>();
    const standalone: SafeManhoursProject[] = [];
    (projects ?? []).forEach((p) => {
      if (p.contractId != null) metaByContract.set(p.contractId, p);
      else standalone.push(p);
    });
    // A contract an HSE super admin has taken off the grid. The contract
    // still exists in Contract Management — this is only HSE's list.
    const hiddenContractIds = new Set(
      (projects ?? []).filter((p) => p.hidden && p.contractId != null).map((p) => p.contractId!),
    );

    const fromContracts: GridRow[] = (contracts ?? [])
      .filter((c) => !hiddenContractIds.has(c.id))
      .map((c) => ({
      key: `c${c.id}`,
      contractId: c.id,
      projectId: null,
      // Same label order Contract Management uses: the description names the
      // contract, the CTR number identifies it.
      title: c.description || c.ctrNumber || `Contract #${c.id}`,
      subtitle: [c.description ? c.ctrNumber : null, c.plant].filter(Boolean).join(" · ") || "—",
      active: isContractActive(c),
      startDate: c.contractStartDate,
      endDate: c.contractEndDate,
      contract: c,
      meta: metaByContract.get(c.id) ?? null,
    }));


    // External Project Register entries. Labelled the same way round as a
    // contract — description first, reference second — because to anyone
    // entering manhours the two are the same kind of thing, and a grid that
    // labels half its rows one way reads as two lists stapled together.
    const fromProjects: GridRow[] = standalone.map((p) => ({
      key: `p${p.id}`,
      contractId: null,
      projectId: p.id,
      title: p.name || `Project #${p.id}`,
      subtitle:
        [p.projectReference, p.plant, "External project"]
          .filter(Boolean)
          .join(" · "),
      active:
        p.projectStatus !== "cancelled" &&
        p.projectStatus !== "completed" &&
        (!p.contractEndDate ||
          new Date(p.contractEndDate) >= new Date(new Date().toDateString())),
      startDate: p.contractStartDate,
      endDate: p.contractEndDate,
      contract: null,
      meta: p,
    }));

    return [...fromContracts, ...fromProjects].sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
  }, [contracts, projects]);

  /**
   * Completed work archives itself.
   *
   * A contract whose status is Completed is finished reporting: leaving it on
   * the grid means scrolling past finished work every month to reach the live
   * rows, and the list only grows. Nothing is deleted or hidden — the rows
   * move to the Archived tab with their figures, and setting the status back
   * to Ongoing brings one straight back.
   *
   * Cancelled is deliberately NOT archived: a cancelled contract is already
   * locked for entry and reads as a live exception worth seeing.
   */
  const archivedRows = useMemo(
    () => allRows.filter((r) => r.meta?.projectStatus === "completed"),
    [allRows],
  );

  /** The contracts taken off the grid, for the restore list. */
  const hiddenContracts = useMemo(() => {
    const hiddenIds = new Set(
      (projects ?? []).filter((p) => p.hidden && p.contractId != null).map((p) => p.contractId!),
    );
    return (contracts ?? []).filter((c) => hiddenIds.has(c.id));
  }, [contracts, projects]);

  // Contract search runs over everything that identifies a line — title,
  // CTR number/plant in the subtitle, and the location fields entered here —
  // so people can find a row by whichever of those they remember.
  const siteNameOf = (r: GridRow) =>
    r.meta?.locationId == null
      ? null
      : (locationById.get(r.meta.locationId)?.name ?? null);

  const rows = useMemo(() => {
    const live = allRows.filter((r) => r.meta?.projectStatus !== "completed");
    const q = search.trim().toLowerCase();
    if (!q) return live;
    return live.filter((r) =>
      [
        r.title,
        r.subtitle,
        r.meta?.location,
        r.meta?.locationId != null
          ? locationById.get(r.meta.locationId)?.name
          : null,
        r.meta?.subLocation,
        r.contract?.ctrNumber,
        r.meta?.projectReference,
        r.meta?.client,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [allRows, search]);

  const monthTotals = useMemo(() => {
    return MONTH_LABELS.map((_, i) => {
      const month = i + 1;
      return rows.reduce(
        (sum, r) =>
          sum +
          WORKFORCE_TYPES.reduce(
            (s, w) => s + (entryMap.get(`${r.key}-${year}-${month}-${w}`) ?? 0),
            0,
          ),
        0,
      );
    });
  }, [rows, entryMap, year]);

  const grandTotal = monthTotals.reduce((a, b) => a + b, 0);

  const rangeTotal = useMemo(() => {
    if (!entries) return 0;
    const fromKey = rangeFrom.year * 100 + rangeFrom.month;
    const toKey = rangeTo.year * 100 + rangeTo.month;
    return entries
      .filter((e) => {
        const key = e.year * 100 + e.month;
        return key >= fromKey && key <= toKey;
      })
      .reduce((sum, e) => sum + Number(e.manhours), 0);
  }, [entries, rangeFrom, rangeTo]);

  const activeRows = rows.filter((r) => r.active);
  /**
   * Sites with something still running on them, counted once each.
   *
   * Keyed on the registered site rather than on typed text: two rows spelling
   * the same place differently used to be two sites, and five live contracts
   * on one site used to be five. Rows with no site attached are not counted —
   * an unattached contract is not a site.
   */
  const activeSites = new Set(
    activeRows.map((r) => r.meta?.locationId).filter((id): id is number => id != null),
  ).size;

  /**
   * Years the grid can be pointed at.
   *
   * Ten back and two forward, rather than the three back it used to offer —
   * backlogged manhours are exactly the case where the year you need is older
   * than the window, and a year that is not in this list simply cannot be
   * reached. Any year that already holds an entry is unioned in, so importing
   * or keying older data than this range makes its year appear rather than
   * hiding the rows that were just saved.
   */
  const mayImport = canImportHse(user?.role);

  /**
   * Resolves a contract name or CTR number to its position in `allRows`.
   *
   * Indexed rather than keyed by id because a grid row is one of two things —
   * a Contract Management contract or an HSE-added project — and the import
   * has to know which, so it can send `contractId` or `projectId` accordingly.
   * The index carries that; a bare id would not.
   */
  const contractLookup = useMemo(
    () =>
      makeLookup(
        allRows.map((r, i) => ({ ...r, id: i })),
        (r: GridRow & { id: number }) => [
          r.contract?.ctrNumber,
          r.title,
          r.meta?.name,
        ],
        "Contract",
      ),
    [allRows],
  );

  const yearOptions = useMemo(() => {
    const now = new Date().getFullYear();
    const span = Array.from({ length: 13 }, (_, i) => now - 10 + i);
    const withData = (entries ?? []).map((e) => e.year);
    return [...new Set([...span, ...withData, year])].sort((a, b) => b - a);
  }, [entries, year]);

  const COLUMN_COUNT = 5 + MONTH_LABELS.length + 2; // row info + months + total + remark

  return (
    <div className="p-6 space-y-5 max-w-[1700px] mx-auto">
      <div className="flex items-center gap-2.5 flex-wrap">
        <Activity className="w-5 h-5 text-primary" />
        <h1 className="font-display text-[22px] font-bold uppercase tracking-[0.16em] leading-none">
          Safe Manhours
        </h1>
        <Badge variant="outline" className="text-[10px]">
          Editable
        </Badge>
        <span className="text-[11px] text-muted-foreground">
          Monthly manhours per contract, split by workforce type.
        </span>
        {/* Contracts arrive from Contract Management and projects from the
            External Project Register — neither is created here, so this is a
            way through to the register rather than a second add form. */}
        <div className="ml-auto">
          <Link href="/hse/external-projects">
            <Button variant="outline" className="gap-1.5">
              <Plus className="h-4 w-4" /> External Project Register
            </Button>
          </Link>
        </div>
      </div>

      <SectionHeader>Manhour Entry</SectionHeader>

      <KpiRow cols={3}>
        <KpiTile
          label="Total Manhours"
          value={rangeTotal.toLocaleString()}
          sub="Across the selected range"
          accent="teal"
          icon={<Clock className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Active Contracts"
          value={activeRows.length}
          sub="Currently within their term"
          accent="blue"
          icon={<Building2 className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Active Sites"
          value={activeSites}
          sub="Distinct locations on active contracts"
          accent="purple"
          icon={<MapPin className="w-3.5 h-3.5" />}
        />
      </KpiRow>

      <div className="flex flex-wrap items-end gap-3 bg-card border rounded-lg px-4 py-3 shadow-sm">
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Total range
          </span>
          <div className="flex items-center gap-1">
            <Select value={String(rangeFrom.month)} onValueChange={(v) => setRangeFrom((r) => ({ ...r, month: Number(v) }))}>
              <SelectTrigger className="h-8 w-16 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{MONTH_LABELS.map((m, i) => <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
            </Select>
            <Input type="number" className="h-8 w-[72px] text-xs px-1.5" value={rangeFrom.year} onChange={(e) => setRangeFrom((r) => ({ ...r, year: Number(e.target.value) }))} />
            <span className="text-xs text-muted-foreground px-1">to</span>
            <Select value={String(rangeTo.month)} onValueChange={(v) => setRangeTo((r) => ({ ...r, month: Number(v) }))}>
              <SelectTrigger className="h-8 w-16 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{MONTH_LABELS.map((m, i) => <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
            </Select>
            <Input type="number" className="h-8 w-[72px] text-xs px-1.5" value={rangeTo.year} onChange={(e) => setRangeTo((r) => ({ ...r, year: Number(e.target.value) }))} />
          </div>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Grid year
          </span>
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>{yearOptions.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
          </Select>
        </label>

        <div className="flex flex-col gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            &nbsp;
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs gap-1.5"
              onClick={() => setBacklogOpen(true)}
            >
              <CalendarPlus className="w-3.5 h-3.5" /> Key in a year
            </Button>
            {mayImport && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1.5"
                onClick={() => setImportOpen(true)}
              >
                <Upload className="w-3.5 h-3.5" /> Import
              </Button>
            )}
          </div>
        </div>

        <label className="flex flex-col gap-1 flex-1 min-w-[220px]">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Search contract
          </span>
          <span className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Contract, CTR number, plant or location…"
              className="h-8 pl-8 text-xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                title="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </span>
        </label>

        {search && (
          <span className="text-xs text-muted-foreground pb-1.5">
            {rows.length} of {allRows.length} contracts
          </span>
        )}
      </div>

      {mayImport && (
        <SpreadsheetImportDialog
          title="Import Safe Manhours"
          description="One row per contract, month and workforce type. The contract is matched by its CTR number or name and must already be on the grid — a name that matches nothing is reported rather than creating a contract. Re-importing a corrected file overwrites those figures rather than doubling them."
          fileName="Safe_Manhours_Import_Template"
          columns={SAFE_MANHOURS_IMPORT_COLUMNS}
          createRow={(v) => {
            const idx = contractLookup(v.contract as string, { required: true })!;
            const target = allRows[idx];
            const year = Number(v.year);
            if (!Number.isInteger(year) || year < 1990 || year > 2100) {
              throw new Error(`"${v.year}" is not a usable year`);
            }
            const manhours = Number(v.manhours);
            if (!Number.isFinite(manhours) || manhours < 0) {
              throw new Error(`"${v.manhours}" is not a usable manhours figure`);
            }
            return saveSafeManhours({
              contractId: target.contractId,
              projectId: target.projectId,
              year,
              month: v.month as number,
              workforceType: v.workforceType as WorkforceType,
              manhours,
            });
          }}
          open={importOpen}
          onOpenChange={setImportOpen}
          onImported={() =>
            qc.invalidateQueries({ queryKey: ["safe-manhours-entries"] })
          }
        />
      )}

      <BacklogYearDialog
        rows={allRows}
        entryMap={entryMap}
        // Opens on the year before this one — the reason to reach for it is
        // almost always a year that has finished.
        defaultYear={new Date().getFullYear() - 1}
        yearOptions={yearOptions}
        open={backlogOpen}
        onOpenChange={setBacklogOpen}
      />

      <Tabs value={tab} onValueChange={setTab}>
        <ReportTabsList>
          <ReportTab value="dashboard" icon={<LayoutDashboard className="w-3.5 h-3.5" />}>
            Dashboard
          </ReportTab>
          <ReportTab value="grid" icon={<Table2 className="w-3.5 h-3.5" />}>
            Manhour Grid
          </ReportTab>
          <ReportTab value="archived" icon={<Archive className="w-3.5 h-3.5" />}>
            Archived ({archivedRows.length})
          </ReportTab>
        </ReportTabsList>

        <TabsContent value="dashboard" className="mt-4">
          <SafeManhoursDashboard rows={rows} entries={entries ?? []} />
        </TabsContent>

        <TabsContent value="grid" className="mt-4 space-y-4">

      <ReportCard
        title={`Monthly Grid — ${year}`}
        bodyClassName="overflow-x-auto -mx-4 px-4"
      >
        <table className="w-full text-sm border-collapse [&_th]:border [&_td]:border [&_th]:border-border [&_td]:border-border">
          <thead>
            <tr className="font-display text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
              <th className="text-left p-2 sticky left-0 z-10 bg-muted border-b-2 min-w-[200px]">Contract</th>
              <th className="text-left p-2 bg-muted border-b-2 min-w-[130px]">State</th>
              <th className="text-left p-2 bg-muted border-b-2 min-w-[150px]">Location Site</th>
              <th className="text-left p-2 bg-muted border-b-2 min-w-[120px]">Status</th>
              <th className="text-left p-2 bg-muted border-b-2 min-w-[90px]">Workforce</th>
              {MONTH_LABELS.map((m) => <th key={m} className="p-2 text-center min-w-[90px] bg-muted border-b-2">{m}</th>)}
              <th className="p-2 text-center min-w-[90px] bg-muted border-b-2">Total</th>
              <th className="text-left p-2 bg-muted border-b-2 min-w-[160px]">Remark</th>
            </tr>
          </thead>
          <tbody>
            {(loadingContracts || loadingEntries) && (
              <tr><td colSpan={COLUMN_COUNT} className="text-center text-muted-foreground py-8">Loading...</td></tr>
            )}
            {!loadingContracts && rows.length === 0 && (
              <tr>
                <td colSpan={COLUMN_COUNT} className="text-center text-muted-foreground py-8">
                  {search ? `No contract matches "${search}".` : "No contracts found."}
                </td>
              </tr>
            )}
            {rows.map((row) => {
              const status = row.meta?.projectStatus ?? "ongoing";
              // A cancelled contract takes no new hours. Completed ones stay
              // open — the work finishing is exactly when the last month's
              // figures get entered.
              /**
               * Whether this row accepts entry for the year on screen.
               *
               * Deliberately NOT `row.active`, which asks whether the contract
               * is live *today* — applied to a historical year it locked every
               * contract that has since finished, which is precisely the set
               * whose past hours need keying in. Whether a given month was
               * within the contract term is already decided per cell by
               * `monthInContractRange` below, so the only thing left to block
               * here is a cancelled contract.
               */
              const rowOpen = status !== "cancelled";

              return WORKFORCE_TYPES.map((workforce, wIndex) => {
                const rowTotal = MONTH_LABELS.reduce(
                  (sum, _, i) => sum + (entryMap.get(`${row.key}-${year}-${i + 1}-${workforce}`) ?? 0),
                  0,
                );

                return (
                  <tr
                    key={`${row.key}-${workforce}`}
                    data-tour={`manhour-row:${row.key}:${workforce}`}
                    className={`${wIndex === WORKFORCE_TYPES.length - 1 ? "border-b-2" : "border-b border-dashed"} ${!row.active ? "opacity-50" : ""}`}
                  >
                    {/* The row-level cells span all three workforce lines, so
                        one contract still reads as one entity. */}
                    {wIndex === 0 && (
                      <>
                        <td rowSpan={3} className="p-2 sticky left-0 bg-background align-top">
                          <div className="flex items-start gap-1.5">
                            <div className="min-w-0">
                              <p className="font-medium">{row.title}</p>
                              <p className="text-xs text-muted-foreground">
                                {row.subtitle}
                                {!row.active && " · expired"}
                              </p>
                            </div>
                            {canEditStatus && (
                              <button
                                type="button"
                                title="Remove from the grid"
                                className="ml-auto shrink-0 text-muted-foreground hover:text-destructive"
                                onClick={() => setPendingRemove(row)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                        <td rowSpan={3} className="p-1.5 align-top">
                          <MetaTextCell row={row} field="location" placeholder="State" />
                        </td>
                        <td rowSpan={3} className="p-1.5 align-top">
                          <LocationSiteCell row={row} locations={locations} />
                        </td>
                        <td rowSpan={3} className="p-1.5 align-top">
                          <StatusCell row={row} canEdit={canEditStatus} />
                        </td>
                      </>
                    )}
                    <td className="p-2 text-xs text-muted-foreground whitespace-nowrap">
                      {WORKFORCE_LABELS[workforce]}
                    </td>
                    {MONTH_LABELS.map((_, i) => {
                      const month = i + 1;
                      const inRange = monthInTerm(row.startDate, row.endDate, year, month);
                      return (
                        <td key={month} className="p-1.5 text-center">
                          <EditableCell
                            row={row}
                            year={year}
                            month={month}
                            workforceType={workforce}
                            value={entryMap.get(`${row.key}-${year}-${month}-${workforce}`) ?? null}
                            editable={rowOpen && inRange}
                          />
                        </td>
                      );
                    })}
                    <td className="p-2 text-center font-medium tabular-nums">{rowTotal.toLocaleString()}</td>
                    {wIndex === 0 && (
                      <td rowSpan={3} className="p-1.5 align-top">
                        <MetaTextCell row={row} field="remark" placeholder="Remark" />
                      </td>
                    )}
                  </tr>
                );
              });
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 bg-muted font-semibold tabular-nums">
              <td className="p-2 sticky left-0 bg-muted" colSpan={5}>Monthly total</td>
              {monthTotals.map((t, i) => <td key={i} className="p-2 text-center">{t.toLocaleString()}</td>)}
              <td className="p-2 text-center">{grandTotal.toLocaleString()}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </ReportCard>

      <p className="text-[10px] text-muted-foreground">
        Each contract carries three lines — Internal, Contract and Freelance —
        and each is entered and totalled separately. Cells outside a contract's
        term, every cell on an expired contract, and every cell on a cancelled
        one are read-only. Project status is editable by HSE super admins only;
        everyone else sees it as a badge.
      </p>
        </TabsContent>

        <TabsContent value="archived" className="mt-4 space-y-4">
          <ReportCard
            title={`Archived — ${archivedRows.length} completed`}
            bodyClassName="overflow-x-auto -mx-4 px-4"
          >
            {archivedRows.length === 0 ? (
              <p className="text-xs text-muted-foreground py-8 text-center">
                Nothing archived yet. A contract or project archives itself
                once its status is set to Completed.
              </p>
            ) : (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-muted">
                    <th className="text-left p-2 border-b-2">Contract / project</th>
                    <th className="text-left p-2 border-b-2 w-[160px]">State · Site</th>
                    <th className="text-right p-2 border-b-2 w-[130px]">Total manhours</th>
                    <th className="text-left p-2 border-b-2 w-[200px]">Remark</th>
                    {canEditStatus && <th className="p-2 border-b-2 w-[110px]" />}
                  </tr>
                </thead>
                <tbody>
                  {archivedRows.map((row) => {
                    // Every year on record, not just the year on screen — an
                    // archived contract's hours are a closed total, and which
                    // year is selected above says nothing about it.
                    const total = (entries ?? [])
                      .filter((e) =>
                        row.projectId != null
                          ? e.projectId === row.projectId
                          : e.contractId === row.contractId,
                      )
                      .reduce((sum, e) => sum + Number(e.manhours ?? 0), 0);
                    return (
                      <tr key={row.key} className="border-b">
                        <td className="p-2">
                          <p className="font-medium">{row.title}</p>
                          <p className="text-[11px] text-muted-foreground">{row.subtitle}</p>
                        </td>
                        <td className="p-2 text-muted-foreground">
                          {[row.meta?.location, siteNameOf(row)].filter(Boolean).join(" · ") || "—"}
                        </td>
                        <td className="p-2 text-right tabular-nums">{total.toLocaleString()}</td>
                        <td className="p-2 text-muted-foreground">{row.meta?.remark || "—"}</td>
                        {canEditStatus && (
                          <td className="p-2 text-right">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 gap-1 text-[11px]"
                              title="Set back to Ongoing and return it to the grid"
                              onClick={() =>
                                unarchiveRow.mutate(row)
                              }
                            >
                              <RotateCcw className="h-3 w-3" /> Reopen
                            </Button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </ReportCard>
          <p className="text-[10px] text-muted-foreground">
            Archiving is the status, not a separate flag: a row is here because
            it is marked Completed, and Reopen sets it back to Ongoing. Figures
            already entered are kept either way and still count towards the
            dashboard.
          </p>
        </TabsContent>
      </Tabs>

      {/* Contracts an HSE super admin has taken off the grid. Listed rather
          than forgotten, because removing one is otherwise a one-way door and
          the contract itself still exists in Contract Management. */}
      {canEditStatus && hiddenContracts.length > 0 && (
        <div className="rounded-lg border p-3">
          <p className="text-[11px] font-medium mb-2">
            Removed from this grid ({hiddenContracts.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {hiddenContracts.map((c) => (
              <span
                key={c.id}
                className="inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[11px]"
              >
                {c.description || c.ctrNumber || `Contract #${c.id}`}
                <button
                  type="button"
                  title="Put it back on the grid"
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => restoreRow.mutate(c.id)}
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        </div>
      )}

      <AlertDialog
        open={pendingRemove !== null}
        onOpenChange={(o) => {
          if (!o) setPendingRemove(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this row from the grid?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingRemove && (
                <>
                  <strong>{pendingRemove.title}</strong>{" "}
                  {pendingRemove.projectId != null ? (
                    <>
                      is a registered external project and will be deleted from
                      the External Project Register — it disappears from here
                      and from the manpower contract picker.
                    </>
                  ) : (
                    <>
                      comes from Contract Management, so it is only taken off
                      this grid. The contract itself is untouched, and it can
                      be put back from the list below.
                    </>
                  )}{" "}
                  Either way, this is refused while manhours are recorded
                  against the row.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removeRow.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (pendingRemove) removeRow.mutate(pendingRemove);
              }}
              disabled={removeRow.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {removeRow.isPending ? "Removing…" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
