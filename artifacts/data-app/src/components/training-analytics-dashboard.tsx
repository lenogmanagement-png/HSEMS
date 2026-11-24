import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart,
  Bar,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  ResponsiveContainer,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import { Download, RefreshCw, GraduationCap } from "lucide-react";
import { Card } from "@/components/ui/card";
import { useAccents, type AccentKey } from "@/lib/chart-palette";
import { Button } from "@/components/ui/button";
import { TRAINING_CATEGORIES } from "@workspace/db/hse-training";
import {
  ANALYTICS_STATUSES,
  type AnalyticsFilters,
  type TrainingAnalytics,
} from "@workspace/db/hse-training-analytics";
const colors = [
  "#03715A",
  "#03B08C",
  "#6DC6B0",
  "#4785a4",
  "#b98c34",
  "#9a6eaa",
  "#a85b63",
];
const months = Array.from({ length: 12 }, (_, i) =>
  new Date(2000, i, 1).toLocaleString("en", { month: "long" }),
);
const labels = {
  total: "Total Training Sessions",
  completed: "Completed Training Sessions",
  upcoming: "Upcoming Training Sessions",
  cancelled: "Cancelled Training Sessions",
  totalAttendances: "Total Training Attendances",
};
const kpiAccents: Record<keyof typeof labels, AccentKey> = {
  total: "teal",
  completed: "green",
  upcoming: "blue",
  cancelled: "red",
  totalAttendances: "purple",
};
const display = (n: number | null) =>
  n === null
    ? "Not Available"
    : n.toLocaleString("en", { maximumFractionDigits: 2 });
const tooltip = {
  backgroundColor: "hsl(var(--card))",
  color: "hsl(var(--foreground))",
  borderColor: "hsl(var(--border))",
  borderRadius: 8,
};
function ChartCard({
  title,
  note,
  empty,
  children,
}: {
  title: string;
  note?: string;
  empty?: boolean;
  children: ReactNode;
}) {
  return (
    <Card className="p-5 min-w-0">
      <h3 className="font-semibold">{title}</h3>
      {note && <p className="text-sm text-muted-foreground mt-1">{note}</p>}
      <div className="h-72 mt-4" role="img" aria-label={title}>
        {empty ? (
          <div className="h-full grid place-items-center text-muted-foreground text-sm">
            No matching data
          </div>
        ) : (
          children
        )}
      </div>
    </Card>
  );
}
function Donut({ data }: { data: { name: string; sessions: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie
          isAnimationActive={false}
          data={data.filter((r) => r.sessions)}
          dataKey="sessions"
          nameKey="name"
          innerRadius="48%"
          outerRadius="70%"
          paddingAngle={2}
        >
          {data
            .filter((r) => r.sessions)
            .map((r) => (
              <Cell
                key={r.name}
                fill={colors[data.indexOf(r) % colors.length]}
              />
            ))}
        </Pie>
        <Tooltip contentStyle={tooltip} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
      </PieChart>
    </ResponsiveContainer>
  );
}
export default function TrainingAnalyticsDashboard() {
  const accents = useAccents();
  const [year, setYear] = useState(String(new Date().getUTCFullYear()));
  const [month, setMonth] = useState("");
  const [category, setCategory] = useState("");
  const [project, setProject] = useState("");
  const [status, setStatus] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const filters: AnalyticsFilters = {
    year: Number(year),
    ...(month ? { month: Number(month) } : {}),
    ...(category ? { category } : {}),
    ...(project ? { project: JSON.parse(project) as string } : {}),
    ...(status ? { status } : {}),
  };
  const queryString = new URLSearchParams(
    Object.entries(filters).map(([k, v]) => [k, String(v)]),
  ).toString();
  const validYear =
    /^\d{4}$/.test(year) && Number(year) >= 1900 && Number(year) <= 2199;
  const query = useQuery<TrainingAnalytics>({
    queryKey: ["hse-training", "analytics", filters],
    enabled: validYear,
    queryFn: async () => {
      const r = await fetch(`/api/hse/training/analytics?${queryString}`, {
        credentials: "include",
        cache: "no-store",
      });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || "Could not load analytics");
      return body;
    },
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
  });
  const data = query.data;
  const exportReport = async (format: "xlsx" | "pdf") => {
    setExporting(true);
    setExportError("");
    try {
      const response = await fetch(
        `/api/hse/training/analytics/export/${format}?${queryString}`,
        { credentials: "include", cache: "no-store" },
      );
      if (!response.ok)
        throw new Error(
          (await response.json()).error || "Report export failed",
        );
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `LENOG-training-${year}${month ? `-${month}` : ""}.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setExportError((error as Error).message);
    } finally {
      setExporting(false);
    }
  };
  const selectClass =
    "mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm";
  const empty = !data?.records.length;
  return (
    <section className="space-y-5" aria-label="Training Analytics Dashboard">
      <div className="flex flex-wrap justify-between items-start gap-3">
        <div>
          <h2 className="text-xl font-semibold">
            Training Analytics Dashboard
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            LENOG • Training delivery, attendance and calendar compliance
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!validYear || query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw className="w-4 h-4 mr-2" />
            Refresh
          </Button>
          {(["xlsx", "pdf"] as const).map((format) => (
            <Button
              key={format}
              variant="outline"
              disabled={!data || !validYear || exporting || query.isFetching}
              onClick={() => void exportReport(format)}
            >
              <Download className="w-4 h-4 mr-2" />
              Export {format === "xlsx" ? "Excel" : "PDF"}
            </Button>
          ))}
        </div>
      </div>
      <Card className="p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <label className="text-sm font-medium">
          Year
          <input
            aria-label="Analytics year"
            type="number"
            min={1900}
            max={2199}
            value={year}
            onChange={(e) => setYear(e.target.value)}
            className={selectClass}
          />
        </label>
        <label className="text-sm font-medium">
          Month
          <select
            aria-label="Analytics month"
            className={selectClass}
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          >
            <option value="">All months</option>
            {months.map((name, i) => (
              <option key={name} value={i + 1}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          Training category
          <select
            aria-label="Analytics category"
            className={selectClass}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">All categories</option>
            {TRAINING_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          Project / Department
          <select
            aria-label="Analytics project"
            className={selectClass}
            value={project}
            onChange={(e) => setProject(e.target.value)}
          >
            <option value="">All projects / departments</option>
            {(
              data?.projects || (project ? [JSON.parse(project) as string] : [])
            ).map((p) => (
              <option key={p} value={JSON.stringify(p)}>
                {p || "Unassigned"}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          Training status
          <select
            aria-label="Analytics status"
            className={selectClass}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All statuses</option>
            {ANALYTICS_STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      </Card>
      {!validYear ? (
        <p role="alert">Enter a year between 1900 and 2199.</p>
      ) : query.isError ? (
        <Card role="alert" className="p-6 text-destructive">
          {query.error.message}
          <Button
            className="ml-3"
            variant="outline"
            onClick={() => void query.refetch()}
          >
            Retry
          </Button>
        </Card>
      ) : query.isLoading ? (
        <Card role="status" className="p-12 text-center text-muted-foreground">
          Loading training analytics…
        </Card>
      ) : (
        data && (
          <>
            <p className="text-sm text-muted-foreground">
              Reporting period:{" "}
              {month ? `${months[Number(month) - 1]} ` : "January – December "}
              {year} · As of {data.asOf} (UTC) · Refreshes every 5 seconds
            </p>
            {empty && (
              <Card className="p-8 text-center">
                <GraduationCap className="w-8 h-8 text-[#03B08C] mx-auto mb-3" />
                <p>No training sessions match these filters.</p>
                <p className="text-sm text-muted-foreground mt-1">
                  Change the reporting period or clear filters to explore saved
                  records.
                </p>
              </Card>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
              {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => (
                <Card
                  key={key}
                  className="relative overflow-hidden p-5 flex flex-col last:sm:col-span-2 last:xl:col-span-1"
                >
                  <span
                    className="absolute inset-x-0 top-0 h-[3px]"
                    style={{ background: accents[kpiAccents[key]] }}
                    aria-hidden
                  />
                  <p className="text-sm text-muted-foreground flex-1">
                    {labels[key]}
                  </p>
                  <p
                    className="mt-3 text-3xl font-semibold tabular-nums text-[#03715A] dark:text-[#6DC6B0]"
                    data-testid={`analytics-${key}`}
                  >
                    {display(data.kpis[key])}
                  </p>
                  <p className="text-sm text-muted-foreground mt-2 min-h-10">
                    {key === "totalAttendances" ? (
                      <>
                        Confirmed records: {data.quality.qrAttendances} QR ·{" "}
                        {data.quality.manualAttendances} manual · {data.quality.importedAttendances} imported
                      </>
                    ) : (
                      "\u00a0"
                    )}
                  </p>
                </Card>
              ))}
            </div>
            <Card className="p-5 text-sm space-y-2">
              <h3 className="font-semibold">
                Reporting basis & data availability
              </h3>
              <p>
                All figures use every active filter and the current scheduled
                date. Completion rate is completed ÷ all selected sessions,
                including cancelled sessions. Planned bars show this same
                cohort.
              </p>
              <p>
                Attendance counts confirmed Present records only, deduplicated
                by identity per session. Planned participant numbers are
                estimates. A zero count means no confirmed records, rather than
                proof of zero participation.
              </p>
              <p>
                Training hours use recorded start/end times for completed
                sessions. Actual participant durations are not collected by the
                current attendance system; man-hours remain Not Available when
                those durations are missing.
              </p>
              <p data-testid="analytics-quality">
                Missing completed-session durations:{" "}
                {data.quality.missingSessionDurations} · Missing attendee
                durations: {data.quality.missingAttendedDurations} · Sessions
                without attendance records:{" "}
                {data.quality.sessionsWithoutAttendanceRecords} · Unreliable
                participant identities: {data.quality.unreliableIdentities}
              </p>
            </Card>
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
              <ChartCard
                title="Monthly Training Performance"
                note="Planned cohort sessions vs completed sessions · January–December"
                empty={empty}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.monthly}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis
                      dataKey="month"
                      tick={{ fill: "currentColor", fontSize: 12 }}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: "currentColor" }}
                    />
                    <Tooltip contentStyle={tooltip} />
                    <Legend />
                    <Bar
                      isAnimationActive={false}
                      dataKey="planned"
                      name="Planned sessions"
                      fill={colors[2]}
                      radius={[3, 3, 0, 0]}
                    />
                    <Bar
                      isAnimationActive={false}
                      dataKey="completed"
                      name="Completed sessions"
                      fill={colors[0]}
                      radius={[3, 3, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </ChartCard>
              <ChartCard
                title="Monthly Training Attendance"
                note="Confirmed attendances by current session date"
                empty={!data.kpis.totalAttendances}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.monthly}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis
                      dataKey="month"
                      tick={{ fill: "currentColor", fontSize: 12 }}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: "currentColor" }}
                    />
                    <Tooltip contentStyle={tooltip} />
                    <Line
                      isAnimationActive={false}
                      type="monotone"
                      dataKey="attendances"
                      name="Confirmed attendances"
                      stroke={colors[1]}
                      strokeWidth={3}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </ChartCard>
              <ChartCard title="Training by Category" empty={empty}>
                <Donut data={data.categories} />
              </ChartCard>
              <ChartCard
                title="Training Completion Status"
                note="Overdue is derived from the current scheduled date, using UTC"
                empty={empty}
              >
                <Donut data={data.statuses} />
              </ChartCard>
              <ChartCard title="Training by Project / Department" empty={empty}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.projectsBreakdown}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis
                      dataKey="name"
                      tick={{ fill: "currentColor", fontSize: 12 }}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: "currentColor" }}
                    />
                    <Tooltip contentStyle={tooltip} />
                    <Legend />
                    <Bar
                      isAnimationActive={false}
                      dataKey="sessions"
                      name="Sessions"
                      fill={colors[0]}
                    />
                    <Bar
                      isAnimationActive={false}
                      dataKey="attendances"
                      name="Attendances"
                      fill={colors[1]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </ChartCard>
              <ChartCard
                title="Top 10 Training Topics"
                note="Ranked by number of completed sessions"
                empty={!data.topics.length}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.topics}
                    layout="vertical"
                    margin={{ left: 10 }}
                  >
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tick={{ fill: "currentColor" }}
                    />
                    <YAxis
                      dataKey="name"
                      type="category"
                      width={130}
                      tick={{ fill: "currentColor", fontSize: 12 }}
                    />
                    <Tooltip contentStyle={tooltip} />
                    <Bar
                      isAnimationActive={false}
                      dataKey="sessions"
                      name="Completed sessions"
                      fill={colors[0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </ChartCard>
            </div>
            <Card className="p-5 space-y-4">
              <h3 className="font-semibold">Training Calendar Compliance</h3>
              <p className="text-sm text-muted-foreground">
                Planned activities include future/current Planned and Scheduled
                sessions. Overdue activities use the latest scheduled date and
                exclude completed or cancelled sessions.
              </p>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  [
                    "Planned activities",
                    data.statuses
                      .filter((s) => ["Planned", "Scheduled"].includes(s.name))
                      .reduce((n, s) => n + s.sessions, 0),
                  ],
                  ["Completed activities", data.kpis.completed],
                  [
                    "Overdue activities",
                    data.statuses.find((s) => s.name === "Overdue")?.sessions ||
                      0,
                  ],
                  ["Cancelled activities", data.kpis.cancelled],
                ].map(([label, n]) => (
                  <div key={label} className="rounded-lg bg-muted/50 p-4">
                    <p className="text-sm text-muted-foreground">{label}</p>
                    <p className="text-2xl font-semibold mt-1">{n}</p>
                  </div>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <caption className="text-left text-muted-foreground mb-3">
                    Filtered session details · No participant identifiers
                  </caption>
                  <thead>
                    <tr>
                      {[
                        "Reference / Topic",
                        "Current date",
                        "Category",
                        "Project / Department",
                        "Status",
                        "Estimated participants",
                        "Confirmed attendances",
                        "Training hours",
                        "Actual man-hours",
                      ].map((h) => (
                        <th key={h} className="p-3 border-b whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.records.map((r) => (
                      <tr key={r.id} className="border-b">
                        <td className="p-3 min-w-52">
                          <p className="font-medium">{r.title}</p>
                          <p className="text-muted-foreground">{r.reference}</p>
                        </td>
                        <td className="p-3 whitespace-nowrap">{r.date}</td>
                        <td className="p-3">{r.category}</td>
                        <td className="p-3">{r.project}</td>
                        <td
                          className={`p-3 font-medium ${r.status === "Overdue" ? "text-amber-700 dark:text-amber-300" : ""}`}
                        >
                          {r.status}
                        </td>
                        <td className="p-3">
                          {display(r.plannedParticipants)}
                        </td>
                        <td className="p-3">{r.confirmedAttendances}</td>
                        <td className="p-3">{display(r.trainingHours)}</td>
                        <td className="p-3">{display(r.manHours)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <details className="rounded-xl border p-5">
              <summary className="cursor-pointer font-medium">
                Monthly statistics & chart data
              </summary>
              <div className="overflow-x-auto mt-4">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr>
                      {[
                        "Month",
                        "Planned cohort",
                        "Completed",
                        "Confirmed attendance",
                        "Training hours",
                        "Actual man-hours",
                      ].map((h) => (
                        <th className="p-3 border-b" key={h}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.monthly.map((m) => (
                      <tr key={m.month}>
                        <td className="p-3">{m.month}</td>
                        <td className="p-3">{m.planned}</td>
                        <td className="p-3">{m.completed}</td>
                        <td className="p-3">{m.attendances}</td>
                        <td className="p-3">{display(m.trainingHours)}</td>
                        <td className="p-3">{display(m.manHours)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )
      )}
      {exportError && (
        <p role="alert" className="text-destructive">
          {exportError}
        </p>
      )}
    </section>
  );
}
