import { Link } from "wouter";
import { CalendarDays, CheckCircle, Clock, Users } from "lucide-react";
import {
  BarChart,
  Bar,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
} from "recharts";
import {
  KpiTile,
  KpiRow,
  SectionHeader,
  ChartCard,
  ReportCard,
  DataTable,
  StatusBadge,
  CARD_SURFACE,
} from "@/components/report-ui";
import { Button } from "@/components/ui/button";
import {
  useAccents,
  useChartPalette,
  tooltipStyle,
  gridStyle,
  axisTick,
} from "@/lib/chart-palette";
import { useTrainingPerformance } from "@/lib/use-training-performance";

export default function HseTrainingPerformance() {
  const { year, query } = useTrainingPerformance();
  const accents = useAccents(),
    palette = useChartPalette();
  const data = query.data;
  const emptyPlot = (
    <div className="h-full flex items-center justify-center text-sm text-muted-foreground">
      No completed training in this period.
    </div>
  );
  return (
    <section
      aria-label="HSE Training Performance"
      className="mt-6 space-y-3.5 min-w-0 text-foreground dashboard-export-hide"
    >
      <SectionHeader
        right={
          <Link
            href="/hse/training/overview"
            className="text-sm text-primary hover:underline dashboard-export-hide"
          >
            View HSE Training
          </Link>
        }
      >
        HSE Training Performance
      </SectionHeader>
      {query.isError ? (
        <div role="alert" className={`${CARD_SURFACE} p-5 text-sm`}>
          <p>{query.error.message}</p>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => void query.refetch()}
          >
            Retry training statistics
          </Button>
        </div>
      ) : query.isLoading ? (
        <div
          role="status"
          className={`${CARD_SURFACE} p-8 text-center text-sm text-muted-foreground`}
        >
          Loading training performance…
        </div>
      ) : (
        data && (
          <>
            <p className="text-xs text-muted-foreground">
              January–December {year} · As of {data.asOf} (UTC)
            </p>
            <KpiRow cols={4}>
              <KpiTile
                label="Training Planned"
                value={
                  <span data-testid="training-performance-planned">
                    {data.kpis.planned.toLocaleString()}
                  </span>
                }
                sub="Active planned cohort; cancelled excluded"
                accent="teal"
                icon={<CalendarDays className="w-3.5 h-3.5" />}
              />
              <KpiTile
                label="Training Conducted"
                value={
                  <span data-testid="training-performance-conducted">
                    {data.kpis.conducted.toLocaleString()}
                  </span>
                }
                sub="Completed sessions in this period"
                accent="green"
                icon={<CheckCircle className="w-3.5 h-3.5" />}
              />
              <KpiTile
                label="Training Hours"
                value={
                  <span
                    data-testid="training-performance-hours"
                    className={
                      data.kpis.trainingHours === null
                        ? "text-base whitespace-nowrap"
                        : undefined
                    }
                  >
                    {data.kpis.trainingHours === null
                      ? "Not Available"
                      : data.kpis.trainingHours.toLocaleString("en", {
                          maximumFractionDigits: 1,
                        })}
                  </span>
                }
                sub="Completed-session duration, not man-hours"
                accent="blue"
                icon={<Clock className="w-3.5 h-3.5" />}
              />
              <KpiTile
                label="Total Training Attendances"
                value={
                  <span data-testid="training-performance-attendances">
                    {data.kpis.totalAttendances.toLocaleString()}
                  </span>
                }
                sub="Confirmed QR + manual; completed sessions"
                accent="purple"
                icon={<Users className="w-3.5 h-3.5" />}
              />
            </KpiRow>
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5 min-w-0">
              <ChartCard
                title="Types of Training Conducted"
                subtitle="Completed sessions by saved category"
                height={250}
                className="min-w-0"
                table={
                  <DataTable
                    cols={["Training category", "Completed sessions"]}
                    rows={data.categories.map((c) => [c.name, c.sessions])}
                    empty="No completed training in this period."
                  />
                }
              >
                {!data.categories.length ? (
                  emptyPlot
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={data.categories}
                        dataKey="sessions"
                        nameKey="name"
                        innerRadius="45%"
                        outerRadius="65%"
                        isAnimationActive={false}
                      >
                        {data.categories.map((c, i) => (
                          <Cell
                            key={c.name}
                            fill={palette[i % palette.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </ChartCard>
              <ChartCard
                title="Monthly Training Performance"
                subtitle={`Planned vs Conducted · January–December ${year}`}
                height={250}
                className="min-w-0"
                table={
                  <DataTable
                    cols={["Month", "Planned", "Conducted"]}
                    rows={data.monthly.map((m) => [
                      m.month,
                      m.planned,
                      m.conducted,
                    ])}
                  />
                }
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.monthly}
                    margin={{ top: 12, right: 8, left: -20, bottom: 4 }}
                  >
                    <CartesianGrid {...gridStyle} vertical={false} />
                    <XAxis dataKey="month" tick={axisTick} interval={0} />
                    <YAxis allowDecimals={false} tick={axisTick} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar
                      dataKey="planned"
                      name="Planned"
                      fill={accents.teal}
                      radius={[3, 3, 0, 0]}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="conducted"
                      name="Conducted"
                      fill={accents.blue}
                      radius={[3, 3, 0, 0]}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </ChartCard>
              <ChartCard
                title="Monthly Attendance Trend"
                subtitle={`Confirmed attendances in completed sessions · ${year}`}
                height={250}
                className="min-w-0 xl:col-span-2"
                table={
                  <DataTable
                    cols={["Month", "Confirmed attendances"]}
                    rows={data.monthly.map((m) => [m.month, m.attendances])}
                  />
                }
              >
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={data.monthly}
                    margin={{ top: 12, right: 12, left: -20, bottom: 4 }}
                  >
                    <CartesianGrid {...gridStyle} vertical={false} />
                    <XAxis dataKey="month" tick={axisTick} interval={0} />
                    <YAxis allowDecimals={false} tick={axisTick} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line
                      type="linear"
                      dataKey="attendances"
                      name="Confirmed attendances"
                      stroke={accents.green}
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </ChartCard>
            </div>
            <ReportCard
              title={
                <span className="flex items-center justify-between gap-3">
                  <span>Upcoming Training Schedule</span>
                  <Link
                    href="/hse/training/planner"
                    className="text-primary normal-case tracking-normal font-sans text-sm hover:underline dashboard-export-hide"
                  >
                    View Training Planner
                  </Link>
                </span>
              }
              bodyClassName="overflow-x-auto"
            >
              <p className="text-xs text-muted-foreground mb-3">
                Next five planned or scheduled sessions in {year}.
              </p>
              <DataTable
                cols={[
                  "Training Title",
                  "Training Category",
                  "Date",
                  "Venue",
                  "Status",
                ]}
                rows={data.upcoming.map((s) => [
                  s.title,
                  s.category,
                  s.scheduledDate,
                  s.venue,
                  <StatusBadge key={s.id} status={s.status} />,
                ])}
                empty="No upcoming training scheduled for this year."
              />
            </ReportCard>
            <details
              className={`${CARD_SURFACE} p-4 text-xs text-muted-foreground`}
            >
              <summary className="cursor-pointer font-medium text-foreground">
                Training reporting basis & data quality
              </summary>
              <div className="mt-3 space-y-2">
                <p>
                  Planned counts use the original scheduled date from creation
                  history when available, otherwise the current scheduled date.
                  Each session is counted once; completed sessions remain in the
                  active planned cohort, while cancelled and archived sessions
                  are excluded.
                </p>
                <p>
                  The current Training Register has no separate actual
                  completion date or actual duration fields. Conducted counts
                  use its recorded training date, and hours use
                  completed-session start/end times. Status-change timestamps
                  are not treated as actual completion dates.
                </p>
                <p>
                  Only confirmed Present attendance in completed sessions is
                  counted. QR and manual entries are deduplicated per session.
                  The same person attending different sessions contributes once
                  per session. Planned participant estimates are excluded.
                </p>
                <p>
                  A zero attendance count means no confirmed records. It does
                  not prove zero participation. Missing duration makes total
                  training hours Not Available.
                </p>
                <p>
                  Current schedule used for planning:{" "}
                  {data.quality.scheduledDateFallbacks} · Recorded-date
                  fallbacks: {data.quality.completionDateFallbacks} ·
                  Recorded-duration fallbacks: {data.quality.durationFallbacks}{" "}
                  · Missing durations: {data.quality.missingDurations} ·
                  Completed sessions without attendance records:{" "}
                  {data.quality.completedWithoutAttendance}
                </p>
              </div>
            </details>
          </>
        )
      )}
    </section>
  );
}
