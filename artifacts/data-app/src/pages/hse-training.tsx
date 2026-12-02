import { localDateKey } from "@/lib/local-date";
import HseMatrix from "@/components/hse-matrix";
import TrainingAnalyticsDashboard from "@/components/training-analytics-dashboard";
import { TrainingAttendanceDialog } from "@/components/training-attendance-dialog";
import { useState, type FormEvent } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import {
  GraduationCap,
  Plus,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Search,
  CheckCircle2,
  Clock,
  Users,
  Timer,
  ClipboardList,
  Archive,
  ArrowUpRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { KpiRow, KpiTile } from "@/components/report-ui";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  trainingApi,
  TRAINING_CATEGORIES,
  TRAINING_STATUSES,
  TRAINING_TRANSITIONS,
  trainingInputSchema,
  type TrainingInput,
  type TrainingSession,
  type TrainingFilters,
} from "@/lib/hse-training-api";

type View = "overview" | "register" | "planner" | "attendance" | "matrix" | "analytics";
const views: [View, string][] = [
  ["overview", "Overview"],
  ["register", "Training Register"],
  ["planner", "Training Planner"],
  ["attendance", "Attendance & Records"],
  ["matrix", "HSE Matrix"],
  ["analytics", "Training Analytics"],
];
const months = Array.from({ length: 12 }, (_, month) =>
  new Date(2026, month, 1).toLocaleDateString("en", { month: "long" }),
);
const selectStyle =
  "h-10 rounded-lg border border-input bg-background px-3 text-sm w-full";
const greenButton = "bg-[#03715A] text-white hover:bg-[#025b48]";
const today = () => localDateKey();
const emptyInput = (date = today()): TrainingInput => ({
  title: "",
  category: "HSE Awareness",
  trainingType: "",
  trainingDate: date,
  startTime: "",
  endTime: "",
  venue: "",
  projectDepartment: "",
  trainer: "",
  organizer: "",
  description: "",
  status: "Planned",
  plannedParticipants: null,
  remarks: "",
});
function displayDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
function Status({ status }: { status: string }) {
  const color =
    status === "Completed"
      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
      : status === "Cancelled"
        ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200"
        : status === "Scheduled"
          ? "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200"
          : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200";
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${color}`}
    >
      {status}
    </span>
  );
}
function SessionTable({
  records,
  open,
}: {
  records: TrainingSession[];
  open: (r: TrainingSession) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/50 text-muted-foreground">
          <tr>
            {[
              "Reference / Training",
              "Date & time",
              "Category",
              "Venue / Project",
              "Status",
              "Planned participants",
              "",
            ].map((h, i) => (
              <th key={i} className="p-4 font-medium whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr key={r.id} className="border-t hover:bg-muted/30">
              <td className="p-4 min-w-52">
                <button
                  className="text-left font-medium text-[#03715A] dark:text-[#6DC6B0] hover:underline"
                  onClick={() => open(r)}
                >
                  {r.title}
                </button>
                <p className="text-xs text-muted-foreground mt-1">
                  {r.referenceNo}
                </p>
              </td>
              <td className="p-4 whitespace-nowrap">
                {displayDate(r.trainingDate)}
                <p className="text-xs text-muted-foreground">
                  {r.startTime}
                  {r.endTime && ` – ${r.endTime}`}
                </p>
              </td>
              <td className="p-4">{r.category}</td>
              <td className="p-4">
                {r.venue}
                <p className="text-xs text-muted-foreground">
                  {r.projectDepartment}
                </p>
              </td>
              <td className="p-4">
                <Status status={r.status} />
              </td>
              <td className="p-4">{r.plannedParticipants ?? "—"}</td>
              <td className="p-4">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => open(r)}
                  aria-label={`View ${r.title}`}
                >
                  <ArrowUpRight className="h-4 w-4" />
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!records.length && (
        <div className="p-12 text-center text-muted-foreground">
          <GraduationCap className="mx-auto h-9 w-9 mb-3 opacity-40" />
          <p>No training sessions match these filters.</p>
        </div>
      )}
    </div>
  );
}

export default function HseTraining({ view = "overview" }: { view?: View }) {
  const now = new Date();
  const [year, setYear] = useState(String(now.getUTCFullYear()));
  const [month, setMonth] = useState(
    view === "planner" ? String(now.getUTCMonth() + 1) : "",
  );
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [archived, setArchived] = useState(false);
  const [calendarView, setCalendarView] = useState<"month" | "year">("month");
  const [selectedDate, setSelectedDate] = useState(today());
  const [editor, setEditor] = useState<{
    existing?: TrainingSession;
    date?: string;
  } | null>(null);
  const [detail, setDetail] = useState<TrainingSession | null>(null);
  const [attendanceSession, setAttendanceSession] =
    useState<TrainingSession | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<TrainingSession | null>(
    null,
  );
  const [confirmation, setConfirmation] = useState("");
  const client = useQueryClient();
  const { toast } = useToast();
  const deferred = view === "analytics" || view === "matrix";
  const permissions = useQuery({
    queryKey: ["hse-training", "permissions"],
    queryFn: trainingApi.permissions,
  });
  const filters: TrainingFilters = {
    year,
    month: view === "planner" && calendarView === "year" ? "" : month,
    status,
    category,
    search,
    archived: view === "register" && archived ? "true" : "false",
  };
  const records = useQuery({
    queryKey: ["hse-training", "records", view, filters],
    queryFn: () => trainingApi.list(filters, view === "planner"),
    enabled: !deferred && view !== "overview",
  });
  const summary = useQuery({
    queryKey: ["hse-training", "summary", filters],
    queryFn: () => trainingApi.summary(filters),
    enabled: view === "overview",
    refetchInterval: 5000,
  });
  const detailQuery = useQuery({
    queryKey: ["hse-training", "detail", detail?.id],
    queryFn: () => trainingApi.get(detail!.id),
    enabled: !!detail,
  });
  const current = detailQuery.data || detail;
  const invalidate = () =>
    client.invalidateQueries({ queryKey: ["hse-training"] });
  const archiveMutation = useMutation({
    mutationFn: () => trainingApi.archive(archiveTarget!, confirmation),
    onSuccess: () => {
      void invalidate();
      setArchiveTarget(null);
      setDetail(null);
      toast({ title: "Training record updated" });
    },
  });
  const statusMutation = useMutation({
    mutationFn: ({ r, value }: { r: TrainingSession; value: string }) =>
      trainingApi.status(r, value),
    onSuccess: () => {
      void invalidate();
      toast({ title: "Training status updated" });
    },
  });
  const canWrite = permissions.data?.canWrite ?? false;
  const canArchive = permissions.data?.canArchive ?? false;
  const error = permissions.error || records.error || summary.error;
  const activeMonth = Number(month) || now.getUTCMonth() + 1;
  const changeMonth = (delta: number) => {
    const date = new Date(Date.UTC(Number(year), activeMonth - 1 + delta, 1));
    if (date.getUTCFullYear() < 1900 || date.getUTCFullYear() > 2199) return;
    setYear(String(date.getUTCFullYear()));
    setMonth(String(date.getUTCMonth() + 1));
    setSelectedDate(date.toISOString().slice(0, 10));
  };
  const open = (record: TrainingSession) => {
    if (view === "attendance") {
      setAttendanceSession(record);
      return;
    }
    setDetail(record);
    statusMutation.reset();
  };
  const loading = view === "overview" ? summary.isLoading : records.isLoading;
  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-6 max-w-[1700px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-[#03715A]/10 text-[#03715A] dark:text-[#6DC6B0]">
            <GraduationCap className="w-7 h-7" />
          </div>
          <div>
            <p className="text-xs uppercase tracking-widest text-muted-foreground mb-1">
              People • Knowledge • Safety
            </p>
            <h1 className="text-2xl font-bold tracking-tight">HSE Training</h1>
            <p className="text-sm text-muted-foreground">
              Plan training. Track delivery. Build a safer workforce.
            </p>
          </div>
        </div>
        {!deferred && (
          <Button
            className={greenButton}
            disabled={!canWrite}
            onClick={() =>
              setEditor({ date: view === "planner" ? selectedDate : today() })
            }
          >
            <Plus className="h-4 w-4 mr-2" />
            Add training
          </Button>
        )}
      </div>
      <nav
        aria-label="HSE Training sections"
        className="flex gap-1 border-b overflow-x-auto"
      >
        {views.map(([key, label]) => (
          <Link
            key={key}
            href={`/hse/training/${key}`}
            className={`px-4 py-3 text-sm whitespace-nowrap border-b-2 ${key === view ? "border-[#03B08C] text-[#03715A] dark:text-[#6DC6B0] font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {label}
          </Link>
        ))}
      </nav>
      {view === "matrix" ? <HseMatrix /> : deferred ? (
        <TrainingAnalyticsDashboard />
      ) : (
        <>
          <Card className="p-4">
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <div>
                <Label htmlFor="training-year">Year</Label>
                <select
                  id="training-year"
                  className={selectStyle}
                  value={year}
                  onChange={(e) => {
                    setYear(e.target.value);
                    setSelectedDate(
                      `${e.target.value}-${String(activeMonth).padStart(2, "0")}-01`,
                    );
                  }}
                >
                  {Array.from({ length: 300 }, (_, i) => 1900 + i).map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="training-month">Month</Label>
                <select
                  id="training-month"
                  className={selectStyle}
                  disabled={view === "planner" && calendarView === "year"}
                  value={month}
                  onChange={(e) => {
                    setMonth(e.target.value);
                    if (e.target.value)
                      setSelectedDate(
                        `${year}-${e.target.value.padStart(2, "0")}-01`,
                      );
                  }}
                >
                  {view !== "planner" && <option value="">All months</option>}
                  {months.map((name, i) => (
                    <option key={name} value={i + 1}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="training-status-filter">Status</Label>
                <select
                  id="training-status-filter"
                  className={selectStyle}
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                >
                  <option value="">All statuses</option>
                  {TRAINING_STATUSES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="training-category-filter">Category</Label>
                <select
                  id="training-category-filter"
                  className={selectStyle}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  <option value="">All categories</option>
                  {TRAINING_CATEGORIES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div className="col-span-2 lg:col-span-1">
                <Label htmlFor="training-search">Search training</Label>
                <div className="relative">
                  <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="training-search"
                    className="pl-9"
                    placeholder="Title, reference, venue, project…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
              </div>
            </div>
            {view === "register" && (
              <label className="flex gap-2 items-center text-sm mt-4">
                <input
                  type="checkbox"
                  checked={archived}
                  onChange={(e) => setArchived(e.target.checked)}
                />
                Show archived records
              </label>
            )}
          </Card>
          {error ? (
            <Card role="alert" className="p-6 text-destructive">
              {error.message}
              <Button
                className="ml-3"
                variant="outline"
                onClick={() => void invalidate()}
              >
                Retry
              </Button>
            </Card>
          ) : loading ? (
            <Card className="p-10 text-center text-muted-foreground">
              Loading saved training records…
            </Card>
          ) : (
            <>
              {view === "overview" && summary.data && (
                <>
                  <KpiRow cols={5}>
                    {(
                      [
                        {
                          label: "Total Training Sessions",
                          value: summary.data.total,
                          icon: ClipboardList,
                          accent: "teal",
                          sub: "Sessions in the selected period",
                        },
                        {
                          label: "Completed Training Sessions",
                          value: summary.data.completed,
                          icon: CheckCircle2,
                          accent: "green",
                          sub: "Completed sessions only",
                        },
                        {
                          label: "Upcoming Training Sessions",
                          value: summary.data.upcoming,
                          icon: Clock,
                          accent: "blue",
                          sub: "Planned or scheduled, today onwards",
                        },
                        {
                          label: "Total Training Attendances",
                          value: summary.data.totalAttendances,
                          icon: Users,
                          accent: "purple",
                          sub: "Confirmed attendance records",
                        },
                        {
                          label: "Hours of Training",
                          value:
                            summary.data.trainingHours === null
                              ? "Not Available"
                              : summary.data.trainingHours.toLocaleString(
                                  "en",
                                  { maximumFractionDigits: 2 },
                                ),
                          icon: Timer,
                          accent: "amber",
                          sub: summary.data.incompleteDurations
                            ? "Duration information is incomplete"
                            : "Completed-session hours",
                        },
                      ] as const
                    ).map(({ label, value, icon: Icon, accent, sub }, i) => (
                      <KpiTile
                        key={label}
                        label={label}
                        accent={accent}
                        icon={<Icon className="w-3.5 h-3.5" />}
                        sub={sub}
                        value={
                          <span
                            data-testid={`training-kpi-${i}`}
                            className={
                              i === 4 && summary.data!.trainingHours === null
                                ? "text-base whitespace-nowrap"
                                : undefined
                            }
                          >
                            {value}
                          </span>
                        }
                      />
                    ))}
                  </KpiRow>
                  {summary.data.incompleteDurations > 0 && (
                    <p role="status" className="text-xs text-muted-foreground">
                      Duration information is incomplete for{" "}
                      {summary.data.incompleteDurations} completed training
                      session(s). Hours of Training is unavailable until their
                      saved start and end times are complete and valid.
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    KPIs use the selected filters and exclude archived records.
                    Upcoming means planned or scheduled sessions dated today or
                    later (UTC). Planned participants are estimates, separate
                    from actual attendance.
                  </p>
                  <div className="grid xl:grid-cols-3 gap-5">
                    <Card className="xl:col-span-2 overflow-hidden">
                      <div className="p-5 border-b">
                        <h2 className="font-semibold">
                          Recent training activities
                        </h2>
                        <p className="text-xs text-muted-foreground">
                          Most recently updated sessions
                        </p>
                      </div>
                      <SessionTable records={summary.data.recent} open={open} />
                    </Card>
                    <Card>
                      <div className="p-5 border-b">
                        <h2 className="font-semibold">Upcoming training</h2>
                        <p className="text-xs text-muted-foreground">
                          Next planned and scheduled sessions
                        </p>
                      </div>
                      <div className="p-5 space-y-5">
                        {summary.data.upcomingSessions.map((r) => (
                          <button
                            key={r.id}
                            className="flex gap-3 text-left w-full group"
                            onClick={() => open(r)}
                          >
                            <div className="rounded-lg bg-[#03715A]/10 px-3 py-2 text-center shrink-0 text-[#03715A] dark:text-[#6DC6B0]">
                              <span className="text-lg font-semibold">
                                {r.trainingDate.slice(8)}
                              </span>
                              <p className="text-[10px] uppercase">
                                {months[
                                  Number(r.trainingDate.slice(5, 7)) - 1
                                ].slice(0, 3)}
                              </p>
                            </div>
                            <div>
                              <p className="font-medium text-sm group-hover:underline">
                                {r.title}
                              </p>
                              <p className="text-xs text-muted-foreground my-1">
                                {r.venue} ·{" "}
                                {r.startTime || "Time to be confirmed"}
                              </p>
                              <Status status={r.status} />
                            </div>
                          </button>
                        ))}
                        {!summary.data.upcomingSessions.length && (
                          <p className="text-sm text-muted-foreground py-6">
                            No upcoming training matches these filters.
                          </p>
                        )}
                      </div>
                    </Card>
                  </div>
                </>
              )}
              {(view === "register" || view === "attendance") && (
                <Card className="overflow-hidden">
                  <div className="p-5 border-b flex justify-between">
                    <div>
                      <h2 className="font-semibold">
                        {view === "attendance"
                          ? "Attendance & Records — select a training session"
                          : archived
                            ? "Archived training"
                            : "Training Register"}
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        {records.data?.length || 0} saved sessions
                      </p>
                    </div>
                    <ClipboardList className="text-[#03B08C] h-5 w-5" />
                  </div>
                  <SessionTable records={records.data || []} open={open} />
                </Card>
              )}
              {view === "planner" && (
                <Card className="p-4 md:p-6">
                  <div className="flex flex-wrap gap-3 justify-between items-center mb-5">
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label="Previous period"
                        onClick={() =>
                          calendarView === "month"
                            ? changeMonth(-1)
                            : setYear(String(Math.max(1900, +year - 1)))
                        }
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </Button>
                      <h2 className="font-semibold min-w-36 text-center">
                        {calendarView === "month" &&
                          `${months[activeMonth - 1]} `}
                        {year}
                      </h2>
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label="Next period"
                        onClick={() =>
                          calendarView === "month"
                            ? changeMonth(1)
                            : setYear(String(Math.min(2199, +year + 1)))
                        }
                      >
                        <ChevronRight className="w-4 h-4" />
                      </Button>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant={
                          calendarView === "month" ? "default" : "outline"
                        }
                        onClick={() => {
                          setCalendarView("month");
                          if (!month) setMonth(String(activeMonth));
                        }}
                      >
                        Monthly
                      </Button>
                      <Button
                        variant={
                          calendarView === "year" ? "default" : "outline"
                        }
                        onClick={() => setCalendarView("year")}
                      >
                        Yearly
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setYear(String(now.getUTCFullYear()));
                          setMonth(String(now.getUTCMonth() + 1));
                          setSelectedDate(today());
                        }}
                      >
                        Today
                      </Button>
                    </div>
                  </div>
                  {calendarView === "year" ? (
                    <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
                      {months.map((name, i) => {
                        const sessions = (records.data || []).filter(
                          (r) => Number(r.trainingDate.slice(5, 7)) === i + 1,
                        );
                        return (
                          <button
                            key={name}
                            className="rounded-xl border p-4 text-left min-h-36 hover:border-[#03B08C]"
                            onClick={() => {
                              setMonth(String(i + 1));
                              setCalendarView("month");
                              setSelectedDate(
                                `${year}-${String(i + 1).padStart(2, "0")}-01`,
                              );
                            }}
                          >
                            <div className="flex justify-between">
                              <span className="font-medium">{name}</span>
                              <span className="text-sm text-[#03715A] dark:text-[#6DC6B0]">
                                {sessions.length} sessions
                              </span>
                            </div>
                            <p className="text-xs text-muted-foreground mt-2">
                              {
                                sessions.filter((r) => r.status === "Completed")
                                  .length
                              }{" "}
                              completed ·{" "}
                              {
                                sessions.filter((r) => r.status === "Cancelled")
                                  .length
                              }{" "}
                              cancelled
                            </p>
                            {sessions.slice(0, 2).map((r) => (
                              <p key={r.id} className="text-xs truncate mt-2">
                                {r.trainingDate.slice(8)} · {r.title}
                              </p>
                            ))}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <>
                      <div className="overflow-x-auto">
                        <div className="min-w-[640px]">
                          <div className="grid grid-cols-7">
                            {[
                              "Mon",
                              "Tue",
                              "Wed",
                              "Thu",
                              "Fri",
                              "Sat",
                              "Sun",
                            ].map((day) => (
                              <div
                                className="text-xs text-muted-foreground text-center py-3 font-medium"
                                key={day}
                              >
                                {day}
                              </div>
                            ))}
                          </div>
                          <div className="grid grid-cols-7 border-l border-t rounded-lg overflow-hidden">
                            {Array.from({ length: 42 }, (_, index) => {
                              const first = new Date(
                                Date.UTC(+year, activeMonth - 1, 1),
                              );
                              const offset = (first.getUTCDay() + 6) % 7;
                              const day = new Date(
                                Date.UTC(
                                  +year,
                                  activeMonth - 1,
                                  index - offset + 1,
                                ),
                              );
                              const date = day.toISOString().slice(0, 10);
                              const outside =
                                day.getUTCMonth() !== activeMonth - 1;
                              const sessions = (records.data || []).filter(
                                (r) => r.trainingDate === date,
                              );
                              return (
                                <div
                                  key={date}
                                  data-date={date}
                                  className={`border-r border-b min-h-28 p-2 ${outside ? "bg-muted/30 text-muted-foreground" : ""} ${date === selectedDate ? "bg-[#03B08C]/10 ring-1 ring-inset ring-[#03B08C]" : ""}`}
                                >
                                  <button
                                    disabled={outside}
                                    aria-label={`Select ${date}`}
                                    className={`text-xs rounded-full w-7 h-7 ${date === today() ? "bg-[#03715A] text-white" : "hover:bg-muted"}`}
                                    onClick={() => setSelectedDate(date)}
                                  >
                                    {day.getUTCDate()}
                                  </button>
                                  {sessions.slice(0, 3).map((r) => (
                                    <button
                                      key={r.id}
                                      title={`${r.title} · ${r.status}`}
                                      className={`block w-full text-left truncate mt-1 border-l-2 rounded px-1 py-1 text-[11px] ${r.status === "Cancelled" ? "border-red-400 bg-red-500/10" : r.status === "Completed" ? "border-[#03715A] bg-[#03715A]/10" : r.status === "Scheduled" ? "border-blue-400 bg-blue-500/10" : "border-amber-400 bg-amber-500/10"}`}
                                      onClick={() => open(r)}
                                    >
                                      {r.startTime && `${r.startTime} `}
                                      {r.title}
                                    </button>
                                  ))}
                                  {sessions.length > 3 && (
                                    <button
                                      className="text-xs underline"
                                      onClick={() => setSelectedDate(date)}
                                    >
                                      +{sessions.length - 3} more
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                      <div className="mt-5 flex flex-wrap gap-2 justify-between items-center">
                        <div>
                          <h3 className="font-medium">
                            {displayDate(selectedDate)}
                          </h3>
                          <p className="text-xs text-muted-foreground">
                            Select a date to view or schedule training.
                          </p>
                        </div>
                        <Button
                          disabled={!canWrite}
                          className={greenButton}
                          onClick={() => setEditor({ date: selectedDate })}
                        >
                          <CalendarDays className="w-4 h-4 mr-2" />
                          Schedule on this date
                        </Button>
                      </div>
                      <div className="mt-3">
                        <SessionTable
                          records={(records.data || []).filter(
                            (r) => r.trainingDate === selectedDate,
                          )}
                          open={open}
                        />
                      </div>
                    </>
                  )}
                  <div className="flex gap-3 mt-4 flex-wrap">
                    {TRAINING_STATUSES.map((s) => (
                      <Status key={s} status={s} />
                    ))}
                  </div>
                </Card>
              )}
            </>
          )}
        </>
      )}
      {attendanceSession && (
        <TrainingAttendanceDialog
          session={attendanceSession}
          canWrite={canWrite}
          onClose={() => setAttendanceSession(null)}
        />
      )}
      {editor && (
        <TrainingEditor
          existing={editor.existing}
          date={editor.date}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            setDetail(null);
            void invalidate();
          }}
        />
      )}
      <Dialog
        open={!!detail}
        onOpenChange={(value) => {
          if (!value) setDetail(null);
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{current?.title || "Training details"}</DialogTitle>
            <DialogDescription>{current?.referenceNo}</DialogDescription>
          </DialogHeader>
          {detailQuery.isError ? (
            <p role="alert" className="text-destructive">
              {detailQuery.error.message}
            </p>
          ) : (
            current && (
              <>
                <div className="flex gap-2">
                  <Status status={current.status} />
                  {current.archivedAt && (
                    <span className="text-sm text-muted-foreground">
                      Archived
                    </span>
                  )}
                </div>
                <dl className="grid sm:grid-cols-2 gap-4 text-sm">
                  {[
                    ["Category", current.category],
                    ["Training type", current.trainingType],
                    ["Date", displayDate(current.trainingDate)],
                    [
                      "Time",
                      [current.startTime, current.endTime]
                        .filter(Boolean)
                        .join(" – "),
                    ],
                    ["Venue / Location", current.venue],
                    ["Project / Department", current.projectDepartment],
                    ["Trainer / Conducted by", current.trainer],
                    ["Organizer", current.organizer],
                    [
                      "Planned participants (estimate)",
                      current.plannedParticipants?.toString(),
                    ],
                    [
                      "Attendance",
                      "View Attendance & QR for confirmed attendance",
                    ],
                    ["Description", current.description],
                    ["Remarks", current.remarks],
                    [
                      "Last updated",
                      new Date(current.updatedAt).toLocaleString(),
                    ],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-muted-foreground text-xs mb-1">
                        {label}
                      </dt>
                      <dd className="whitespace-pre-wrap break-words">
                        {value || "—"}
                      </dd>
                    </div>
                  ))}
                </dl>
                {canWrite && !current.archivedAt && (
                  <div>
                    <Label htmlFor="detail-status">
                      Update training status
                    </Label>
                    <select
                      id="detail-status"
                      className={selectStyle}
                      value={current.status}
                      disabled={
                        statusMutation.isPending || detailQuery.isFetching
                      }
                      onChange={(e) =>
                        statusMutation.mutate({
                          r: current,
                          value: e.target.value,
                        })
                      }
                    >
                      {[
                        current.status,
                        ...TRAINING_TRANSITIONS[current.status],
                      ].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                    {statusMutation.isError && (
                      <p role="alert" className="text-destructive text-sm mt-2">
                        {statusMutation.error.message}
                      </p>
                    )}
                  </div>
                )}
                <div className="border-t pt-4">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setAttendanceSession(current);
                      setDetail(null);
                    }}
                  >
                    Attendance & QR
                  </Button>
                </div>
                <div className="flex justify-end gap-2 border-t pt-4">
                  {canArchive && (
                    <Button
                      variant="outline"
                      disabled={detailQuery.isFetching}
                      onClick={() => {
                        setArchiveTarget(current);
                        setConfirmation("");
                        archiveMutation.reset();
                      }}
                    >
                      <Archive className="w-4 h-4 mr-2" />
                      {current.archivedAt ? "Restore" : "Archive"}
                    </Button>
                  )}
                  <Button
                    className={greenButton}
                    disabled={
                      !canWrite ||
                      !!current.archivedAt ||
                      detailQuery.isFetching
                    }
                    onClick={() => {
                      setEditor({ existing: current });
                      setDetail(null);
                    }}
                  >
                    Edit training
                  </Button>
                </div>
              </>
            )
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!archiveTarget}
        onOpenChange={(value) => {
          if (!value && !archiveMutation.isPending) setArchiveTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {archiveTarget?.archivedAt
                ? "Restore training"
                : "Archive training"}
            </DialogTitle>
            <DialogDescription>
              The session and its history are preserved. Enter{" "}
              {archiveTarget?.referenceNo} to confirm.
            </DialogDescription>
          </DialogHeader>
          <Label htmlFor="archive-confirmation">
            Training reference confirmation
          </Label>
          <Input
            id="archive-confirmation"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
          />
          {archiveMutation.isError && (
            <p role="alert" className="text-sm text-destructive">
              {archiveMutation.error.message}
            </p>
          )}
          <Button
            className={greenButton}
            disabled={
              confirmation !== archiveTarget?.referenceNo ||
              archiveMutation.isPending
            }
            onClick={() => archiveMutation.mutate()}
          >
            {archiveMutation.isPending ? "Saving…" : "Confirm"}
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
function TrainingEditor({
  existing,
  date,
  onClose,
  onSaved,
}: {
  existing?: TrainingSession;
  date?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<TrainingInput>(() =>
    existing
      ? (Object.fromEntries(
          Object.keys(emptyInput()).map((key) => [
            key,
            existing[key as keyof TrainingInput],
          ]),
        ) as TrainingInput)
      : emptyInput(date),
  );
  const [validation, setValidation] = useState("");
  const { toast } = useToast();
  const save = useMutation({
    mutationFn: (input: TrainingInput) => trainingApi.save(input, existing),
    onSuccess: () => {
      toast({ title: existing ? "Training updated" : "Training saved" });
      onSaved();
    },
  });
  const update = (key: keyof TrainingInput, value: string | number | null) =>
    setForm((prev) => ({ ...prev, [key]: value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = trainingInputSchema.safeParse(form);
    if (!parsed.success) {
      setValidation(
        parsed.error.issues
          .map((i) => `${i.path.join(" ")}: ${i.message}`)
          .join(". "),
      );
      return;
    }
    setValidation("");
    save.mutate(parsed.data);
  };
  const fields: [keyof TrainingInput, string, string?, boolean?][] = [
    ["title", "Training Title", "text", true],
    ["trainingType", "Training Type"],
    ["trainingDate", "Training Date", "date", true],
    ["startTime", "Start Time", "time"],
    ["endTime", "End Time", "time"],
    ["venue", "Training Venue / Location", "text", true],
    ["projectDepartment", "Project / Department"],
    ["trainer", "Trainer / Conducted By"],
    ["organizer", "Training Organizer"],
  ];
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !save.isPending) onClose();
      }}
    >
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {existing ? "Edit training" : "Add training"}
          </DialogTitle>
          <DialogDescription>
            {existing?.referenceNo ||
              "A unique training reference will be generated when saved."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5">
          <fieldset
            disabled={save.isPending}
            className="grid sm:grid-cols-2 gap-4"
          >
            {fields.map(([key, label, type = "text", required]) => (
              <div key={key} className={key === "title" ? "sm:col-span-2" : ""}>
                <Label htmlFor={`form-${key}`}>
                  {label}
                  {required && " *"}
                </Label>
                <Input
                  id={`form-${key}`}
                  type={type}
                  required={required}
                  min={type === "date" ? "1900-01-01" : undefined}
                  max={type === "date" ? "2199-12-31" : undefined}
                  maxLength={
                    key === "title" ? 200 : key === "venue" ? 500 : 4000
                  }
                  value={String(form[key] ?? "")}
                  onChange={(e) => update(key, e.target.value)}
                />
              </div>
            ))}
            <div>
              <Label htmlFor="form-category">Training Category *</Label>
              <select
                id="form-category"
                className={selectStyle}
                required
                value={form.category}
                onChange={(e) => update("category", e.target.value)}
              >
                {TRAINING_CATEGORIES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="form-status">Training Status</Label>
              <select
                id="form-status"
                className={selectStyle}
                value={form.status}
                onChange={(e) => update("status", e.target.value)}
              >
                {(existing
                  ? [existing.status, ...TRAINING_TRANSITIONS[existing.status]]
                  : TRAINING_STATUSES
                ).map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="form-plannedParticipants">
                Planned Number of Participants
              </Label>
              <Input
                id="form-plannedParticipants"
                type="number"
                min="0"
                max="2147483647"
                step="1"
                value={form.plannedParticipants ?? ""}
                onChange={(e) =>
                  update(
                    "plannedParticipants",
                    e.target.value === "" ? null : Number(e.target.value),
                  )
                }
              />
              <p className="text-xs text-muted-foreground mt-1">
                An estimate only. Confirmed attendance is tracked separately in
                Attendance & Records.
              </p>
            </div>
            {(["description", "remarks"] as const).map((key) => (
              <div className="sm:col-span-2" key={key}>
                <Label htmlFor={`form-${key}`}>
                  {key === "description" ? "Training Description" : "Remarks"}
                </Label>
                <Textarea
                  id={`form-${key}`}
                  maxLength={4000}
                  rows={3}
                  value={form[key]}
                  onChange={(e) => update(key, e.target.value)}
                />
              </div>
            ))}
          </fieldset>
          {(validation || save.isError) && (
            <p
              role="alert"
              className="text-sm text-destructive whitespace-pre-wrap"
            >
              {validation || save.error?.message}
            </p>
          )}
          <div className="flex justify-end gap-2 border-t pt-4">
            <Button
              type="button"
              variant="outline"
              disabled={save.isPending}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className={greenButton}
              disabled={save.isPending}
            >
              {save.isPending
                ? "Saving…"
                : existing
                  ? "Save changes"
                  : "Save training"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
