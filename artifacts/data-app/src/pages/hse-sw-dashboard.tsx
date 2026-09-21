import { useMemo, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RTooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { Recycle, ArrowUpRight, ArrowDownRight, Minus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  DashboardShell,
  DashboardHeader,
  SectionHeader,
  KpiRow,
  KpiTile,
  ChartCard,
  DataTable,
  CARD_SURFACE,
  legendGrid,
} from "@/components/report-ui";
import { ToneBadge } from "@/components/sw-register";
import {
  useChartPalette,
  tooltipStyle,
  gridStyle,
  axisTick,
} from "@/lib/chart-palette";
import {
  listSw,
  swQueryKey,
  INVENTORY_STATUS_LABEL,
  STORAGE_LIMIT_KG,
  STORAGE_LIMIT_DAYS,
  isOnHand,
  storageAge,
  eswisStatus,
  cnStatus,
  validity,
  trainingStatus,
  actionStatus,
  isDoeSource,
  inspectionCompliance,
  kg,
  fmtKg,
  fmtRm,
  fmtDate,
  monthKey,
  type SwInventoryStatus,
  type Tone,
} from "@/lib/sw-api";
import { cn } from "@/lib/utils";

/**
 * Scheduled Waste dashboard — the 15 tracked items, each computed from one
 * SW register (see lib/db/src/schema/hseSwRegisters.ts for which). Every card
 * links to the register it is computed from, which is where the figure is
 * fixed if it looks wrong.
 */

const CH = 240;

/** The last `n` months as "YYYY-MM", oldest first, ending this month. */
function lastMonths(n: number): string[] {
  const out: string[] = [];
  const d = new Date();
  d.setDate(1);
  for (let i = n - 1; i >= 0; i--) {
    const m = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push(`${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

const monthLabel = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-GB", {
    month: "short",
    year: "2-digit",
  });
};

type Segment = { label: string; count: number; tone?: Tone };

/** One numbered dashboard item: headline, status split, link to its register. */
function ItemCard({
  n,
  title,
  track,
  value,
  sub,
  segments,
  href,
  children,
}: {
  n: number;
  title: string;
  track: string;
  value: ReactNode;
  sub?: ReactNode;
  segments?: Segment[];
  href: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn(CARD_SURFACE, "p-4 flex flex-col gap-2 min-h-[150px]")}>
      <div className="flex items-start gap-2">
        <span className="shrink-0 w-5 h-5 rounded bg-muted text-[10px] font-bold grid place-items-center text-muted-foreground">
          {n}
        </span>
        <div className="flex-1 min-w-0">
          <h3 className="text-[12px] font-semibold leading-tight">{title}</h3>
          <p className="text-[10px] text-muted-foreground leading-tight mt-0.5">{track}</p>
        </div>
        <Link
          href={href}
          className="shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={`Open the register for ${title}`}
          title="Open register"
        >
          <ArrowUpRight className="w-3.5 h-3.5" />
        </Link>
      </div>
      <div className="font-display text-[24px] font-extrabold leading-none tabular-nums">
        {value}
      </div>
      {sub && <div className="text-[10px] text-muted-foreground leading-tight">{sub}</div>}
      {segments && (
        <div className="flex flex-wrap gap-1 mt-auto pt-1">
          {segments.map((s) => (
            <ToneBadge key={s.label} label={`${s.label} ${s.count}`} tone={s.tone ?? "muted"} />
          ))}
        </div>
      )}
      {children}
    </div>
  );
}

function EmptyPlot({ children }: { children: ReactNode }) {
  return (
    <div className="h-full grid place-items-center text-xs text-muted-foreground text-center px-6">
      {children}
    </div>
  );
}

const HREF = {
  inventory: "/hse/sw/inventory",
  inspections: "/hse/sw/inspections",
  contractors: "/hse/sw/contractors",
  personnel: "/hse/sw/personnel",
  incidents: "/hse/sw/incidents",
  actions: "/hse/sw/actions",
};

export default function SwDashboardPage() {
  const palette = useChartPalette();
  const q = <K extends Parameters<typeof listSw>[0]>(key: K) => ({
    queryKey: swQueryKey(key),
    queryFn: () => listSw(key),
  });
  const { data: inventory = [], isLoading } = useQuery(q("inventory"));
  const { data: inspections = [] } = useQuery(q("inspections"));
  const { data: contractors = [] } = useQuery(q("contractors"));
  const { data: personnel = [] } = useQuery(q("personnel"));
  const { data: incidents = [] } = useQuery(q("incidents"));
  const { data: actions = [] } = useQuery(q("actions"));

  const months = useMemo(() => lastMonths(12), []);

  const d = useMemo(() => {
    // 1 — on hand
    const onHand = inventory.filter(isOnHand);
    const onHandKg = onHand.reduce((s, r) => s + kg(r.quantityKg), 0);
    const byCode = new Map<string, number>();
    for (const r of onHand)
      byCode.set(r.swCode, (byCode.get(r.swCode) ?? 0) + kg(r.quantityKg));
    const onHandByCode = [...byCode.entries()].sort((a, b) => b[1] - a[1]);

    // 2 — storage age
    const aged = onHand
      .map((r) => ({ r, age: storageAge(r) }))
      .sort((a, b) => a.age.remaining - b.age.remaining);

    // 3 — generation trend, top codes + other
    const genByCode = new Map<string, number>();
    for (const r of inventory)
      genByCode.set(r.swCode, (genByCode.get(r.swCode) ?? 0) + kg(r.quantityKg));
    const topCodes = [...genByCode.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([c]) => c);
    const trend = months.map((m) => {
      const row: Record<string, string | number> = { month: monthLabel(m) };
      for (const c of [...topCodes, "Other"]) row[c] = 0;
      for (const r of inventory) {
        if (monthKey(r.generationDate) !== m) continue;
        const code = topCodes.includes(r.swCode) ? r.swCode : "Other";
        row[code] = (row[code] as number) + kg(r.quantityKg);
      }
      return row;
    });
    const hasOther = trend.some((r) => (r.Other as number) > 0);
    const series = hasOther ? [...topCodes, "Other"] : topCodes;
    const genIn = (m: string) =>
      inventory
        .filter((r) => monthKey(r.generationDate) === m)
        .reduce((s, r) => s + kg(r.quantityKg), 0);

    // 4 — disposal status
    const statusCount = (s: SwInventoryStatus) =>
      inventory.filter((r) => r.status === s).length;

    // 5 — eSWIS (only batches not yet closed out)
    const live = inventory.filter((r) => r.status !== "completed");
    const eswis = (s: string) => live.filter((r) => eswisStatus(r) === s).length;

    // 6 — CN
    const cn = (s: string) => inventory.filter((r) => cnStatus(r) === s).length;

    // 7 — container & label, latest inspection
    const latestInspection = inspections[0] ?? null;

    // 8 / 10 — validity
    const contractorValidity = (s: string) =>
      contractors.filter((c) => validity(c.licenceExpiry) === s).length;
    const cps = personnel.filter((p) => p.role === "competent_person");
    const cpValidity = (s: string) =>
      cps.filter((p) => validity(p.certificateExpiry) === s).length;

    // 9 — training
    const tStatus = (s: string) =>
      personnel.filter((p) => trainingStatus(p) === s).length;
    const trainedPct = personnel.length
      ? ((tStatus("Trained") + tStatus("Refresher due")) / personnel.length) * 100
      : null;

    // 11 — incidents by month
    const incidentTrend = months.map((m) => ({
      month: monthLabel(m),
      incidents: incidents.filter((i) => monthKey(i.incidentDate) === m).length,
    }));

    // 12 / 15 — actions
    const internal = actions.filter((a) => !isDoeSource(a.source));
    const doe = actions.filter((a) => isDoeSource(a.source));
    const aCount = (list: typeof actions, s: string) =>
      list.filter((a) => actionStatus(a) === s).length;

    // 13 — cost, by collection month
    const costTrend = months.map((m) => {
      const rows = inventory.filter(
        (r) => r.collectionDate && monthKey(r.collectionDate) === m && r.disposalCostRm,
      );
      return {
        month: monthLabel(m),
        cost: rows.reduce((s, r) => s + kg(r.disposalCostRm), 0),
        kg: rows.reduce((s, r) => s + kg(r.quantityKg), 0),
      };
    });
    const costed = inventory.filter((r) => r.disposalCostRm);
    const totalCost = costed.reduce((s, r) => s + kg(r.disposalCostRm), 0);
    const costedKg = costed.reduce((s, r) => s + kg(r.quantityKg), 0);

    // 14 — reduction: last complete month vs the month before it
    const lastFull = months[months.length - 2];
    const prior = months[months.length - 3];
    const lastKg = genIn(lastFull);
    const priorKg = genIn(prior);
    const change = priorKg > 0 ? ((lastKg - priorKg) / priorKg) * 100 : null;

    return {
      onHand, onHandKg, onHandByCode, aged, trend, series, statusCount,
      eswis, cn, latestInspection, contractorValidity, cps, cpValidity,
      tStatus, trainedPct, incidentTrend, internal, doe, aCount, costTrend,
      totalCost, costedKg, lastFull, prior, lastKg, priorKg, change,
      thisMonthCost: costTrend[costTrend.length - 1].cost,
      thisMonthIncidents: incidentTrend[incidentTrend.length - 1].incidents,
    };
  }, [inventory, inspections, contractors, personnel, incidents, actions, months]);

  const share = (d.onHandKg / STORAGE_LIMIT_KG) * 100;
  const over180 = d.aged.filter((a) => a.age.remaining < 0).length;
  const within30 = d.aged.filter((a) => a.age.remaining >= 0 && a.age.remaining <= 30).length;
  const labelPct = d.latestInspection ? inspectionCompliance(d.latestInspection, true) : null;
  const overallPct = d.latestInspection ? inspectionCompliance(d.latestInspection) : null;
  const overdueActions = d.aCount(d.internal, "Overdue") + d.aCount(d.doe, "Overdue");
  const pctStr = (n: number | null) => (n == null ? "—" : `${Math.round(n)}%`);

  const ChangeIcon = d.change == null || Math.abs(d.change) < 0.5 ? Minus : d.change > 0 ? ArrowUpRight : ArrowDownRight;

  return (
    <DashboardShell>
      <DashboardHeader
        icon={<Recycle className="w-5 h-5" />}
        title="Scheduled Waste Dashboard"
        badge={<Badge variant="outline" className="text-[10px]">EQ (SW) Regulations 2005</Badge>}
        status={isLoading ? "Loading…" : undefined}
      />

      <KpiRow cols={6}>
        <KpiTile label="On hand" value={`${(d.onHandKg / 1000).toFixed(2)} MT`} sub={`${Math.round(share)}% of 20 MT limit`} accent={share >= 90 ? "red" : share >= 70 ? "amber" : "teal"} />
        <KpiTile label={`Over ${STORAGE_LIMIT_DAYS} days`} value={over180} sub={`${within30} due within 30 days`} accent={over180 ? "red" : within30 ? "amber" : "green"} />
        <KpiTile label="eSWIS overdue" value={d.eswis("Overdue")} sub={`${d.eswis("Due")} due`} accent={d.eswis("Overdue") ? "red" : "green"} />
        <KpiTile label="CN open >30 days" value={d.cn("Open >30 days")} sub={`${d.cn("Open")} other open CN`} accent={d.cn("Open >30 days") ? "red" : "green"} />
        <KpiTile label="Container & label" value={pctStr(labelPct)} sub={d.latestInspection ? `Inspection ${fmtDate(d.latestInspection.inspectionDate)}` : "No inspection yet"} accent={labelPct == null ? "amber" : labelPct >= 90 ? "green" : labelPct >= 75 ? "amber" : "red"} />
        <KpiTile label="Actions overdue" value={overdueActions} sub="Corrective + DOE" accent={overdueActions ? "red" : "green"} />
      </KpiRow>

      <SectionHeader subtitle="Storage limits: Regulation 9 — no more than 180 days and 20 MT on site.">
        Storage & inventory
      </SectionHeader>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        <ItemCard
          n={1}
          title="Waste Quantity on Hand"
          track="Current kg / tonne for each SW code"
          value={`${(d.onHandKg / 1000).toFixed(2)} MT`}
          sub={`${pctStr(share)} of the 20 MT limit · ${fmtKg(d.onHandKg)} kg`}
          href={HREF.inventory}
        >
          <div className="h-1.5 rounded-full bg-muted overflow-hidden" aria-hidden>
            <div
              className={cn("h-full rounded-full", share >= 90 ? "bg-red-600" : share >= 70 ? "bg-amber-500" : "bg-teal-600")}
              style={{ width: `${Math.min(100, share)}%` }}
            />
          </div>
          <div className="space-y-0.5 text-[11px]">
            {d.onHandByCode.length === 0 ? (
              <p className="text-muted-foreground">Nothing in storage.</p>
            ) : (
              d.onHandByCode.slice(0, 6).map(([code, q]) => (
                <div key={code} className="flex justify-between gap-2">
                  <span className="font-medium">{code}</span>
                  <span className="tabular-nums text-muted-foreground">{fmtKg(q)} kg</span>
                </div>
              ))
            )}
          </div>
        </ItemCard>

        <ItemCard
          n={2}
          title="Storage Age / 180-Day Tracker"
          track="First generation date per container / batch"
          value={over180 ? `${over180} over` : d.aged.length ? `${d.aged[0].age.remaining} days left` : "—"}
          sub={d.aged.length ? "Oldest batch first" : "Nothing in storage."}
          href={HREF.inventory}
        >
          <div className="space-y-1 text-[11px]">
            {d.aged.slice(0, 5).map(({ r, age }) => (
              <div key={r.id} className="flex items-center justify-between gap-2">
                <span className="truncate">
                  <span className="font-medium">{r.swCode}</span>
                  {r.containerRef && <span className="text-muted-foreground"> · {r.containerRef}</span>}
                </span>
                <ToneBadge tone={age.tone} label={age.remaining < 0 ? `${age.days}d · over ${-age.remaining}` : `${age.days}d · ${age.remaining} left`} />
              </div>
            ))}
          </div>
        </ItemCard>

        <ItemCard
          n={4}
          title="Disposal / Collection Status"
          track="Awaiting collection, collected, received by facility"
          value={d.statusCount("awaiting_collection")}
          sub="Batches awaiting collection"
          href={HREF.inventory}
          segments={[
            { label: INVENTORY_STATUS_LABEL.in_storage, count: d.statusCount("in_storage"), tone: "blue" },
            { label: "Pending", count: d.statusCount("awaiting_collection"), tone: "amber" },
            { label: "In transit", count: d.statusCount("in_transit"), tone: "blue" },
            { label: "Completed", count: d.statusCount("completed"), tone: "green" },
          ]}
        />

        <ItemCard
          n={14}
          title="Waste Reduction Performance"
          track="Generation compared with previous month"
          value={
            <span className="inline-flex items-center gap-1">
              {d.change != null && (
                <ChangeIcon className={cn("w-5 h-5", d.change > 0 ? "text-red-600" : "text-emerald-600")} />
              )}
              {d.change == null ? "—" : `${Math.abs(d.change).toFixed(1)}%`}
            </span>
          }
          sub={
            d.change == null
              ? `No generation recorded in ${monthLabel(d.prior)} to compare against.`
              : `${monthLabel(d.lastFull)} ${fmtKg(d.lastKg)} kg vs ${monthLabel(d.prior)} ${fmtKg(d.priorKg)} kg — ${d.change > 0 ? "more" : "less"} waste generated`
          }
          href={HREF.inventory}
        />
      </div>

      <ChartCard
        title="3 · Waste Generation Trend"
        subtitle="kg generated per month by SW code (first generation date), top 5 codes."
        height={CH}
        table={
          <DataTable
            cols={["Month", ...d.series]}
            rows={d.trend.map((r) => [r.month, ...d.series.map((c) => fmtKg(r[c] as number))])}
          />
        }
      >
        {d.series.length === 0 ? (
          <EmptyPlot>No batches in the Inventory Logbook yet.</EmptyPlot>
        ) : (
          <ResponsiveContainer>
            <BarChart data={d.trend} margin={{ top: 14, right: 8, left: -6, bottom: 4 }}>
              <CartesianGrid {...gridStyle} vertical={false} />
              <XAxis dataKey="month" tick={{ ...axisTick, fontSize: 9 }} />
              <YAxis tick={axisTick} />
              <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} formatter={(v: number) => `${fmtKg(v)} kg`} />
              <Legend {...legendGrid(d.series.length, { center: true })} />
              {d.series.map((c, i) => (
                <Bar key={c} dataKey={c} stackId="g" fill={palette[i % palette.length]} maxBarSize={28} radius={i === d.series.length - 1 ? [4, 4, 0, 0] : 0} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        )}
      </ChartCard>

      <SectionHeader subtitle="eSWIS notification is due within 30 days of generation; a consignment note still open 30 days after collection is flagged.">
        eSWIS, consignment notes & contractors
      </SectionHeader>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        <ItemCard
          n={5}
          title="eSWIS Compliance"
          track="Inventory notification status per open batch"
          value={d.eswis("Overdue")}
          sub="Overdue notifications"
          href={HREF.inventory}
          segments={[
            { label: "Updated", count: d.eswis("Updated"), tone: "green" },
            { label: "Due", count: d.eswis("Due"), tone: "amber" },
            { label: "Overdue", count: d.eswis("Overdue"), tone: "red" },
          ]}
        />
        <ItemCard
          n={6}
          title="Consignment Note Tracker"
          track="CN no., pickup date, transporter, receiver, closure"
          value={d.cn("Open") + d.cn("Open >30 days")}
          sub="Open consignment notes"
          href={HREF.inventory}
          segments={[
            { label: "Open", count: d.cn("Open"), tone: "blue" },
            { label: ">30 days", count: d.cn("Open >30 days"), tone: "red" },
            { label: "Closed", count: d.cn("Closed"), tone: "green" },
          ]}
        />
        <ItemCard
          n={8}
          title="Licensed Contractor / Facility"
          track="Transporter, receiver, licence validity"
          value={contractors.length}
          sub="Registered contractors & facilities"
          href={HREF.contractors}
          segments={[
            { label: "Valid", count: d.contractorValidity("Valid"), tone: "green" },
            { label: "Expiring", count: d.contractorValidity("Expiring"), tone: "amber" },
            { label: "Expired", count: d.contractorValidity("Expired"), tone: "red" },
            ...(d.contractorValidity("Not recorded") ? [{ label: "No expiry", count: d.contractorValidity("Not recorded") }] : []),
          ]}
        />
        <ItemCard
          n={13}
          title="Waste Disposal Cost"
          track="Collection, transport, recovery / disposal"
          value={fmtRm(d.thisMonthCost)}
          sub={`This month · ${d.costedKg > 0 ? `${fmtRm(d.totalCost / d.costedKg)}/kg overall` : "no costed batches yet"}`}
          href={HREF.inventory}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <ChartCard
          title="13 · Disposal Cost by Month"
          subtitle="RM, by collection date."
          height={CH}
          table={
            <DataTable
              cols={["Month", "RM", "kg", "RM/kg"]}
              rows={d.costTrend.map((r) => [r.month, fmtRm(r.cost), fmtKg(r.kg), r.kg ? (r.cost / r.kg).toFixed(2) : "—"])}
            />
          }
        >
          {d.totalCost === 0 ? (
            <EmptyPlot>No disposal costs recorded yet.</EmptyPlot>
          ) : (
            <ResponsiveContainer>
              <BarChart data={d.costTrend} margin={{ top: 14, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid {...gridStyle} vertical={false} />
                <XAxis dataKey="month" tick={{ ...axisTick, fontSize: 9 }} />
                <YAxis tick={axisTick} />
                <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} formatter={(v: number) => fmtRm(v)} />
                <Bar dataKey="cost" name="Cost" fill={palette[1]} radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
        <ChartCard
          title="11 · Spill / Environmental Incidents"
          subtitle="Incidents per month."
          height={CH}
          table={<DataTable cols={["Month", "Incidents"]} rows={d.incidentTrend.map((r) => [r.month, r.incidents])} />}
        >
          {incidents.length === 0 ? (
            <EmptyPlot>No incidents logged.</EmptyPlot>
          ) : (
            <ResponsiveContainer>
              <BarChart data={d.incidentTrend} margin={{ top: 14, right: 8, left: -18, bottom: 4 }}>
                <CartesianGrid {...gridStyle} vertical={false} />
                <XAxis dataKey="month" tick={{ ...axisTick, fontSize: 9 }} />
                <YAxis tick={axisTick} allowDecimals={false} />
                <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                <Bar dataKey="incidents" name="Incidents" fill={palette[3]} radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
      </div>

      <SectionHeader subtitle="Expiring = within 60 days. Actions due within 14 days count as Due.">
        People, inspections & actions
      </SectionHeader>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        <ItemCard
          n={7}
          title="Container & Label Compliance"
          track="SW code, hazard label, generation date, generator info"
          value={pctStr(labelPct)}
          sub={d.latestInspection ? `Latest inspection ${fmtDate(d.latestInspection.inspectionDate)} · overall ${pctStr(overallPct)}` : "No storage inspection recorded yet."}
          href={HREF.inspections}
        />
        <ItemCard
          n={9}
          title="Scheduled Waste Training"
          track="Employees handling SW, training & refresher dates"
          value={pctStr(d.trainedPct)}
          sub={`${personnel.length} people registered`}
          href={HREF.personnel}
          segments={[
            { label: "Trained", count: d.tStatus("Trained"), tone: "green" },
            { label: "Refresher due", count: d.tStatus("Refresher due"), tone: "amber" },
            { label: "Overdue", count: d.tStatus("Overdue") + d.tStatus("Not trained"), tone: "red" },
          ]}
        />
        <ItemCard
          n={10}
          title="Competent Person Status"
          track="CePSWaM details & certificate validity"
          value={d.cps.length === 0 ? "None" : d.cpValidity("Valid") + d.cpValidity("Expiring") > 0 ? "Active" : "Lapsed"}
          sub={`${d.cps.length} competent person${d.cps.length === 1 ? "" : "s"} registered`}
          href={HREF.personnel}
          segments={[
            { label: "Active", count: d.cpValidity("Valid"), tone: "green" },
            { label: "Expiring", count: d.cpValidity("Expiring"), tone: "amber" },
            { label: "Expired", count: d.cpValidity("Expired") + d.cpValidity("Not recorded"), tone: "red" },
          ]}
        />
        <ItemCard
          n={11}
          title="Spill / Environmental Incident"
          track="Spill, leakage, improper segregation, damaged drum"
          value={d.thisMonthIncidents}
          sub="Incidents this month"
          href={HREF.incidents}
          segments={[
            { label: "Open", count: incidents.filter((i) => i.status === "open").length, tone: "red" },
            { label: "Closed", count: incidents.filter((i) => i.status === "closed").length, tone: "green" },
          ]}
        />
        <ItemCard
          n={12}
          title="Corrective Action Tracker"
          track="Findings from inspection / audit / incident"
          value={d.aCount(d.internal, "Open") + d.aCount(d.internal, "Due") + d.aCount(d.internal, "Overdue")}
          sub="Open corrective actions"
          href={HREF.actions}
          segments={[
            { label: "Open", count: d.aCount(d.internal, "Open") + d.aCount(d.internal, "Due"), tone: "blue" },
            { label: "Overdue", count: d.aCount(d.internal, "Overdue"), tone: "red" },
            { label: "Closed", count: d.aCount(d.internal, "Closed"), tone: "green" },
          ]}
        />
        <ItemCard
          n={15}
          title="DOE Compliance / Action Tracker"
          track="DOE findings, letters, submissions, commitments"
          value={d.aCount(d.doe, "Open") + d.aCount(d.doe, "Due") + d.aCount(d.doe, "Overdue")}
          sub="Open DOE items"
          href={HREF.actions}
          segments={[
            { label: "Open", count: d.aCount(d.doe, "Open"), tone: "blue" },
            { label: "Due", count: d.aCount(d.doe, "Due"), tone: "amber" },
            { label: "Overdue", count: d.aCount(d.doe, "Overdue"), tone: "red" },
            { label: "Closed", count: d.aCount(d.doe, "Closed"), tone: "green" },
          ]}
        />
      </div>
    </DashboardShell>
  );
}
