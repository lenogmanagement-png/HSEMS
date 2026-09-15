import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { listToolboxMeetings } from "@/lib/toolbox-api";
import { listInspections } from "@/lib/inspection-api";
import { listAwarenessPrograms } from "@/lib/hse-awareness-api";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, ChevronLeft, ChevronRight, CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Upload } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { HseImportDialog } from "@/components/hse-import-dialog";
import { WEEKLY_ACTIVITY_IMPORT_COLUMNS, canImportHse } from "@/lib/hse-import-columns";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  SectionHeader,
  ReportCard,
  KpiRow,
  KpiTile,
  ReportTabsList,
  ReportTab,
} from "@/components/report-ui";
import {
  listWeeklyActivities,
  createWeeklyActivity,
  updateWeeklyActivity,
  deleteWeeklyActivity,
  setWeeklyActivityStatus,
  weeklyActivityMeta,
  WEEKLY_ACTIVITY_TYPES,
  type HseWeeklyActivity,
  type InsertHseWeeklyActivity,
  type WeeklyActivityType,
  type WeeklyActivityManualStatus,
} from "@/lib/hse-weekly-activities-api";
import {
  activityState as computeActivityState,
  buildCalendarCells,
  toDateKey,
  WEEKDAYS,
  STATE_DOT,
  STATE_LABELS,
  type ActivityState,
} from "@/lib/hse-activity-state";

const formSchema = z.object({
  activityDate: z.string().min(1, "Required"),
  // Only "Others" needs text — Toolbox and Inspection name themselves, so the
  // requirement is enforced in onSubmit where the chosen type is known.
  activity: z.string(),
  activityTime: z.string().optional().nullable(),
  personInCharge: z.string().optional().nullable(),
  location: z.string().optional().nullable(),
});
type FormValues = z.infer<typeof formSchema>;

export default function HseWeeklyActivityPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const [importOpen, setImportOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<HseWeeklyActivity | null>(null);
  const [cursor, setCursor] = useState(() => { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() }; });

  const { data: activities, isLoading } = useQuery({ queryKey: ["hse-weekly-activities"], queryFn: listWeeklyActivities });
  // The two modules a planned activity can be satisfied by. Read-only here —
  // the schedule reports on them, it does not write to them.
  const { data: toolboxMeetings } = useQuery({
    queryKey: ["toolbox-meetings"],
    queryFn: listToolboxMeetings,
  });
  const { data: inspections } = useQuery({
    queryKey: ["inspections"],
    queryFn: listInspections,
  });
  const { data: awarenessPrograms } = useQuery({
    queryKey: ["hse-awareness-programs"],
    queryFn: listAwarenessPrograms,
  });

  const { register, handleSubmit, reset, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { activityDate: "", activity: "" },
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["hse-weekly-activities"] });

  const createMutation = useMutation({
    mutationFn: (values: InsertHseWeeklyActivity) => createWeeklyActivity(values),
    onSuccess: () => { invalidate(); setDialogOpen(false); toast({ title: "Activity added" }); },
    onError: (err: unknown) => toast({ title: "Failed to save", description: String(err), variant: "destructive" }),
  });
  const updateMutation = useMutation({
    mutationFn: (values: InsertHseWeeklyActivity) =>
      updateWeeklyActivity(editing!.id, values),
    onSuccess: () => { invalidate(); setDialogOpen(false); toast({ title: "Activity updated" }); },
    onError: (err: unknown) => toast({ title: "Failed to update", description: String(err), variant: "destructive" }),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteWeeklyActivity(id),
    onSuccess: () => { invalidate(); toast({ title: "Activity removed" }); },
    onError: (err: unknown) => toast({ title: "Failed to remove", description: String(err), variant: "destructive" }),
  });

  // Which module the entry is planned against. Held outside react-hook-form
  // because it drives whether the free-text field is shown at all.
  const [activityType, setActivityType] = useState<WeeklyActivityType>("other");

  /**
   * Types that carry no module and so name themselves. Toolbox and Inspection
   * take their label from the module they point at; a meeting has a subject,
   * which is the only thing that tells one from another on a calendar.
   */
  const NAMES_ITSELF: WeeklyActivityType[] = ["other", "meeting"];
  const needsOwnName = NAMES_ITSELF.includes(activityType);

  // Mirrors requireHseSuperAdmin on PATCH /hse/weekly-activities/:id/status.
  const canSetStatus = canImportHse(user?.role);

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: WeeklyActivityManualStatus }) =>
      setWeeklyActivityStatus(id, status),
    onSuccess: () => { invalidate(); toast({ title: "Meeting status updated" }); },
    onError: (err: unknown) =>
      toast({
        title: "Failed to update status",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  function openCreate(prefillDate?: string) {
    setEditing(null);
    setActivityType("other");
    reset({
      activityDate: prefillDate ?? "",
      activity: "",
      activityTime: "",
      personInCharge: "",
      location: "",
    });
    setDialogOpen(true);
  }
  function openEdit(a: HseWeeklyActivity) {
    setEditing(a);
    setActivityType(a.activityType ?? "other");
    reset({
      activityDate: a.activityDate,
      activity: a.activity,
      activityTime: a.activityTime ?? "",
      personInCharge: a.personInCharge ?? "",
      location: a.location ?? "",
    });
    setDialogOpen(true);
  }
  function onSubmit(values: FormValues) {
    // Toolbox, Inspection and Awareness take their name from the module they
    // point at; Meeting and Others are free text.
    const meta = weeklyActivityMeta(activityType);
    if (needsOwnName && !values.activity.trim()) {
      toast({
        title: "Describe the activity",
        description:
          activityType === "meeting"
            ? "Give the meeting a subject, so it can be told apart on the calendar."
            : "Pick Toolbox Meeting or Inspection, or type what it is.",
        variant: "destructive",
      });
      return;
    }
    const payload = {
      ...values,
      activityType,
      activity: needsOwnName ? values.activity.trim() : meta.label,
      // Blank detail reaches the API as null, so the calendar can test for
      // "has a time" rather than for an empty string.
      activityTime: values.activityTime?.trim() || null,
      personInCharge: values.personInCharge?.trim() || null,
      location: values.location?.trim() || null,
    };
    if (editing) updateMutation.mutate(payload);
    else createMutation.mutate(payload);
  }

  const activitiesByDate = useMemo(() => {
    const map = new Map<string, HseWeeklyActivity[]>();
    activities?.forEach((a) => {
      const key = a.activityDate;
      map.set(key, [...(map.get(key) ?? []), a]);
    });
    return map;
  }, [activities]);

  /**
   * Did the planned activity actually happen, and is it finished? Shared with
   * the HSE dashboard's planning calendar — see lib/hse-activity-state.ts.
   */
  const activityState = (a: HseWeeklyActivity): ActivityState =>
    computeActivityState(a, {
      toolboxMeetings,
      inspections,
      awarenessPrograms,
      todayKey,
    });

  const cells = buildCalendarCells(cursor.year, cursor.month);
  const monthLabel = new Date(cursor.year, cursor.month, 1).toLocaleString("default", { month: "long", year: "numeric" });

  /** Counts for the summary row, all from the loaded schedule. */
  const todayKey = toDateKey(new Date());
  const monthPrefix = `${cursor.year}-${String(cursor.month + 1).padStart(2, "0")}`;
  const inMonth = activities?.filter((a) => a.activityDate.startsWith(monthPrefix)).length ?? 0;
  const upcoming = activities?.filter((a) => a.activityDate >= todayKey).length ?? 0;

  return (
    <div className="p-6 space-y-5 max-w-[1700px] mx-auto">
      <div className="flex items-center gap-2.5 flex-wrap">
        <CalendarDays className="w-5 h-5 text-primary" />
        <h1 className="font-display text-[22px] font-bold uppercase tracking-[0.16em] leading-none">
          HSE Monthly Activity Schedule
        </h1>
        <span className="text-[11px] text-muted-foreground">
          Company-wide planning of HSE activities by date.
        </span>
        <div className="ml-auto">
        <div className="flex items-center gap-2">
          {canImportHse(user?.role) && (
            <Button
              variant="outline"
              onClick={() => setImportOpen(true)}
              className="gap-1.5"
            >
              <Upload className="h-4 w-4" /> Import
            </Button>
          )}
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button onClick={() => openCreate()}><Plus className="h-4 w-4 mr-1" /> Add activity</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>{editing ? "Edit activity" : "Add activity"}</DialogTitle></DialogHeader>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="activityDate">Date</Label>
                  <Input id="activityDate" type="date" {...register("activityDate")} />
                  {errors.activityDate && <p className="text-xs text-destructive">{errors.activityDate.message}</p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="activityTime">Time</Label>
                  <Input id="activityTime" placeholder="e.g. 0800" {...register("activityTime")} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="personInCharge">Person in charge</Label>
                  <Input id="personInCharge" placeholder="e.g. Ahmad" {...register("personInCharge")} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="location">Location</Label>
                  <Input id="location" placeholder="e.g. PCMSB Plant 1" {...register("location")} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>What activity?</Label>
                {/* Three buttons rather than a dropdown: there are only ever
                    three, and the choice decides whether the free-text field
                    below is needed at all. */}
                <div className="grid grid-cols-2 gap-2">
                  {WEEKLY_ACTIVITY_TYPES.map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setActivityType(t.key)}
                      className={`h-9 rounded-md border text-xs font-medium transition-colors ${
                        activityType === t.key
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-input hover:bg-muted"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                {!needsOwnName && (
                  <p className="text-[11px] text-muted-foreground">
                    Shows on the calendar as “{weeklyActivityMeta(activityType).label}”
                    and links through to that module.
                  </p>
                )}
                {activityType === "meeting" && (
                  <p className="text-[11px] text-muted-foreground">
                    A meeting is recorded nowhere but here, so nothing is
                    checked against it — an HSE super admin marks it done,
                    pending or missed from the List tab.
                  </p>
                )}
              </div>
              {needsOwnName && (
                <div className="space-y-1.5">
                  <Label htmlFor="activity">
                    {activityType === "meeting" ? "Meeting subject" : "Activity"}
                  </Label>
                  <Input
                    id="activity"
                    placeholder={
                      activityType === "meeting"
                        ? "e.g. Monthly HSE committee, Contractor kick-off"
                        : "e.g. Emergency drill, HSE walkabout"
                    }
                    {...register("activity")}
                  />
                  {errors.activity && (
                    <p className="text-xs text-destructive">
                      {errors.activity.message}
                    </p>
                  )}
                </div>
              )}
              <DialogFooter>
                <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending}>
                  {editing ? "Save changes" : "Add"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
          </Dialog>
        </div>
        </div>
      </div>

      <SectionHeader>Activity Schedule</SectionHeader>

      <KpiRow cols={3}>
        <KpiTile
          label="Scheduled Total"
          value={activities?.length ?? 0}
          sub="All activities on record"
          accent="teal"
          icon={<CalendarDays className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="This Month"
          value={inMonth}
          sub={monthLabel}
          accent="blue"
          icon={<CalendarDays className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Upcoming"
          value={upcoming}
          sub="Today onwards"
          accent="purple"
          icon={<CalendarDays className="w-3.5 h-3.5" />}
        />
      </KpiRow>

      <Tabs defaultValue="grid">
        <ReportTabsList>
          <ReportTab value="grid" icon={<CalendarDays className="w-3.5 h-3.5" />}>
            Calendar
          </ReportTab>
          <ReportTab value="list" icon={<Pencil className="w-3.5 h-3.5" />}>
            List
          </ReportTab>
        </ReportTabsList>

        <TabsContent value="grid" className="mt-5">
          <ReportCard title="Planning Calendar">
            <div className="flex items-center justify-between mb-3">
              <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => setCursor((c) => { const m = c.month - 1; return m < 0 ? { year: c.year - 1, month: 11 } : { year: c.year, month: m }; })}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <p className="font-display text-[12px] font-bold uppercase tracking-[0.12em]">{monthLabel}</p>
              <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => setCursor((c) => { const m = c.month + 1; return m > 11 ? { year: c.year + 1, month: 0 } : { year: c.year, month: m }; })}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-xs">
              {WEEKDAYS.map((d) => (
                <div key={d} className="text-center font-display text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground py-1">
                  {d}
                </div>
              ))}
              {cells.map((date, i) => {
                if (!date) return <div key={i} className="min-h-[110px]" />;
                const key = toDateKey(date);
                const dayActivities = activitiesByDate.get(key) ?? [];
                const isToday = key === todayKey;
                return (
                  <div
                    key={i}
                    // The whole cell is the add-activity target, so planning a
                    // day is one click on the day itself.
                    onClick={() => openCreate(key)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openCreate(key);
                      }
                    }}
                    title={`Add an activity on ${key}`}
                    className={`group min-h-[110px] border rounded-md p-1.5 space-y-1 cursor-pointer transition-colors hover:border-primary/60 hover:bg-primary/[0.04] ${
                      isToday ? "border-primary bg-primary/[0.06]" : "bg-muted/30"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {date.getDate()}
                      </p>
                      <Plus className="h-3 w-3 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                    </div>
                    {dayActivities.map((a) => {
                      const meta = weeklyActivityMeta(a.activityType);
                      const state = activityState(a);
                      // Person in charge and location share the second line —
                      // both are usually short, and a day cell has room for
                      // one extra line, not two.
                      // An Inspection entry normally jumps to the Inspections
                      // module, which is where its record lives. For an HSE
                      // super admin the click edits the scheduled entry
                      // instead: they are the only role that can correct a
                      // wrongly-planned date, and having to leave the calendar
                      // to reach the module and come back is the long way
                      // round to a two-field change.
                      const editsHere =
                        a.activityType === "inspection" ? canSetStatus : !meta.href;
                      const detail = [a.personInCharge, a.location]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <div
                          key={a.id}
                          // Stops the cell's add-activity click when the
                          // entry itself is what was clicked.
                          onClick={(e) => {
                            e.stopPropagation();
                            if (editsHere) openEdit(a);
                            else if (meta.href) setLocation(meta.href);
                            else openEdit(a);
                          }}
                          className={`text-[11px] rounded px-1 py-0.5 transition-colors cursor-pointer ${meta.chip}`}
                          title={
                            [
                              a.activityTime,
                              a.activity,
                              detail,
                              STATE_LABELS[state],
                              editsHere
                                ? "click to edit this entry"
                                : meta.href
                                  ? `open ${meta.label}`
                                  : "",
                            ]
                              .filter(Boolean)
                              .join(" — ")
                          }
                        >
                          <p className="flex items-center gap-1 truncate">
                            <span
                              className={`h-1.5 w-1.5 rounded-full shrink-0 ${STATE_DOT[state]}`}
                              aria-hidden
                            />
                            {a.activityTime && (
                              <span className="tabular-nums font-medium shrink-0">
                                {a.activityTime}
                              </span>
                            )}
                            <span className="truncate">{a.activity}</span>
                          </p>
                          {detail && (
                            <p className="truncate opacity-75 pl-2.5">{detail}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
            {/* Two legends, because the chip carries two facts: its colour is
                the kind of activity, its dot is whether it happened. */}
            <div className="flex items-center gap-4 flex-wrap mt-3">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Activity
              </span>
              {WEEKLY_ACTIVITY_TYPES.map((t) => (
                <span
                  key={t.key}
                  className="flex items-center gap-1.5 text-[10px] text-muted-foreground"
                >
                  <span className={`w-2.5 h-2.5 rounded-sm ${t.swatch}`} />
                  {t.label}
                </span>
              ))}
            </div>
            <div className="flex items-center gap-4 flex-wrap mt-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Status
              </span>
              {(
                [
                  ["done", "Done and closed"],
                  ["pending", "Not done yet"],
                  ["missed", "Missed or still open"],
                ] as const
              ).map(([state, label]) => (
                <span
                  key={state}
                  className="flex items-center gap-1.5 text-[10px] text-muted-foreground"
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${STATE_DOT[state]}`} />
                  {label}
                </span>
              ))}
              <span className="text-[10px] text-muted-foreground">
                Others carry no dot — there is no module to check them against.
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground mt-2">
              Click any day to plan an activity on it. Toolbox and Inspection
              entries are checked against those modules&apos; own records and
              open them when clicked; Meetings and Others open for editing.
              An HSE super admin editing an Inspection entry gets the edit form
              here rather than the module. A
              meeting has no module behind it — its dot is whatever an HSE
              super admin set on the List tab.
            </p>
          </ReportCard>
        </TabsContent>

        <TabsContent value="list" className="mt-5">
          <ReportCard title="Scheduled Activities" bodyClassName="overflow-x-auto -mx-4 px-4">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead className="w-24">Time</TableHead>
                  <TableHead className="w-40">Type</TableHead>
                  <TableHead>Activity</TableHead>
                  <TableHead>Person in charge</TableHead>
                  <TableHead>Location</TableHead>
                  <TableHead className="w-[168px]">Status</TableHead>
                  <TableHead className="w-20"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-8">Loading...</TableCell></TableRow>}
                {!isLoading && activities?.length === 0 && (
                  <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-8">No activities scheduled yet.</TableCell></TableRow>
                )}
                {activities?.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="whitespace-nowrap">{a.activityDate}</TableCell>
                    <TableCell className="tabular-nums">{a.activityTime || "—"}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {weeklyActivityMeta(a.activityType).label}
                    </TableCell>
                    <TableCell>{a.activity}</TableCell>
                    <TableCell>{a.personInCharge || "—"}</TableCell>
                    {/* A meeting's outcome is stated here; everything else
                        shows what its own module says, read-only, so the two
                        can never be confused for the same kind of claim. */}
                    <TableCell>
                      {a.activityType === "meeting" && canSetStatus ? (
                        <Select
                          value={a.manualStatus ?? "unset"}
                          onValueChange={(v) =>
                            statusMutation.mutate({
                              id: a.id,
                              status: v as WeeklyActivityManualStatus,
                            })
                          }
                        >
                          <SelectTrigger className="h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {/* Not offered as a choice — it is what a meeting
                                nobody has ruled on shows until they do. */}
                            <SelectItem value="unset" disabled>
                              Not set
                            </SelectItem>
                            <SelectItem value="done">Done and closed</SelectItem>
                            <SelectItem value="pending">Not done yet</SelectItem>
                            <SelectItem value="missed">Missed or still open</SelectItem>
                          </SelectContent>
                        </Select>
                      ) : (
                        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <span
                            className={`h-1.5 w-1.5 rounded-full shrink-0 ${STATE_DOT[activityState(a)]}`}
                            aria-hidden
                          />
                          {STATE_LABELS[activityState(a)] || "—"}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <Button size="icon" variant="ghost" onClick={() => openEdit(a)}><Pencil className="h-3.5 w-3.5" /></Button>
                        <Button size="icon" variant="ghost" onClick={() => deleteMutation.mutate(a.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ReportCard>
        </TabsContent>
      </Tabs>

      {canImportHse(user?.role) && (
        <HseImportDialog
          title="Import Monthly Activities"
          description="Download the template, fill in one row per activity, then upload it here. Rows are created one by one, so a bad row is skipped and reported rather than failing the file."
          fileName="Monthly_Activity_Import_Template"
          columns={WEEKLY_ACTIVITY_IMPORT_COLUMNS}
          createRow={(v) => createWeeklyActivity(v as any)}
          open={importOpen}
          onOpenChange={setImportOpen}
          onImported={() =>
            queryClient.invalidateQueries({ queryKey: ["hse-weekly-activities"] })
          }
        />
      )}
    </div>
  );
}
