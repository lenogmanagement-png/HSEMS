import { localDateKey } from "@/lib/local-date";
import { useMemo, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Pencil,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  OctagonX,
  UserX,
  TriangleAlert,
  CircleDot,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Upload } from "lucide-react";
import { HseImportDialog } from "@/components/hse-import-dialog";
import { UAUC_IMPORT_COLUMNS, canImportHse } from "@/lib/hse-import-columns";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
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
import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/hooks/use-toast";
import {
  MultiSelectFilter,
  matchesFilter,
} from "@/components/multi-select-filter";
import { KpiRow, KpiTile } from "@/components/report-ui";
import { SearchableSelect } from "@/components/searchable-select";
import { listHseLocations } from "@/lib/hse-ms-api";
import {
  listUaucReports,
  createUaucReport,
  updateUaucReport,
  deleteUaucReport,
  UAUC_OBSERVATION_TYPES,
  UAUC_CASE_SPECIFICS,
  UAUC_GAPS,
  type UaucReport,
} from "@/lib/uauc-api";

const formSchema = z.object({
  observationDate: z.string().min(1, "Required"),
  company: z.string().min(1, "Required"),
  reporter: z.string().min(1, "Required"),
  activityDuringObservation: z.string().min(1, "Required"),
  location: z.string().min(1, "Required"),
  subLocation: z.string().optional().nullable(),
  observation: z.string().min(1, "Required"),
  classification: z.string().min(1, "Required"),
  caseSpecific: z.string().optional().nullable(),
  gaps: z.string().optional().nullable(),
  stopWork: z.enum(["yes", "no"]),
  correctiveActionImmediate: z.string().optional().nullable(),
  status: z.enum(["open", "closed"]),
  dateReportClosed: z.string().optional().nullable(),
}).superRefine((val, ctx) => {
  if (val.status === "closed" && !val.dateReportClosed) {
    ctx.addIssue({ code: "custom", path: ["dateReportClosed"], message: "Required when status is closed" });
  }
});

type FormValues = z.infer<typeof formSchema>;

const EMPTY_FORM: FormValues = {
  observationDate: "", company: "", reporter: "", activityDuringObservation: "",
  location: "", subLocation: "", observation: "", classification: "", caseSpecific: "", gaps: "",
  stopWork: "no", correctiveActionImmediate: "",
  status: "open", dateReportClosed: "",
};

function toFormValues(r: UaucReport): FormValues {
  return {
    observationDate: r.observationDate, company: r.company, reporter: r.reporter,
    activityDuringObservation: r.activityDuringObservation, location: r.location,
    subLocation: r.subLocation ?? "", observation: r.observation,
    classification: r.classification ?? "", caseSpecific: r.caseSpecific ?? "", gaps: r.gaps ?? "",
    stopWork: r.stopWork ? "yes" : "no", correctiveActionImmediate: r.correctiveActionImmediate ?? "",
    status: r.status, dateReportClosed: r.dateReportClosed ?? "",
  };
}

/** Options for SearchableSelect, which wants {value,label} pairs. */
const asOptions = (values: string[]) => values.map((v) => ({ value: v, label: v }));

export default function UaucPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const [importOpen, setImportOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<UaucReport | null>(null);
  const [pendingDelete, setPendingDelete] = useState<UaucReport | null>(null);

  const { data: reports, isLoading } = useQuery({ queryKey: ["uauc-reports"], queryFn: listUaucReports });

  /**
   * The Location Register (HSE Admin → Location Register) is the list of
   * sites, so it is what the Location field offers here — one spelling of
   * each site rather than however many free text produced.
   */
  const { data: locations = [] } = useQuery({
    queryKey: ["hse-locations"],
    queryFn: listHseLocations,
  });

  const locationOptions = useMemo(() => {
    const opts = locations
      .filter((l) => l.active !== 0)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map((l) => ({ value: l.name, label: l.name }));
    // A report recorded before its site reached the register keeps its own
    // value as an option, marked for what it is. Without this the field would
    // read as empty on open and a save meant for a typo elsewhere would look
    // like it had cleared the location.
    const current = editing?.location?.trim();
    if (current && !opts.some((o) => o.value === current)) {
      opts.unshift({ value: current, label: `${current} (not in the register)` });
    }
    return opts;
  }, [locations, editing]);

  const { register, control, handleSubmit, watch, reset, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: EMPTY_FORM,
  });
  const status = watch("status");

  // Mirrors requireHseSuperAdmin on the server, which is what actually
  // enforces this — the button is hidden for everyone else so a deletion
  // they can't perform is never offered.
  const canDelete =
    user?.role === "super_admin" || user?.role === "hse_super_admin";

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["uauc-reports"] });

  const createMutation = useMutation({
    mutationFn: (values: FormValues) => createUaucReport({ ...values, stopWork: values.stopWork === "yes" } as any),
    onSuccess: () => { invalidate(); setDialogOpen(false); toast({ title: "UAUC report recorded" }); },
    onError: (err: unknown) => toast({ title: "Failed to save", description: String(err), variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: (values: FormValues) => updateUaucReport(editing!.id, { ...values, stopWork: values.stopWork === "yes" } as any),
    onSuccess: () => { invalidate(); setDialogOpen(false); toast({ title: "Report updated" }); },
    onError: (err: unknown) => toast({ title: "Failed to update", description: String(err), variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (r: UaucReport) => deleteUaucReport(r.id),
    onSuccess: () => { invalidate(); setPendingDelete(null); toast({ title: "Report deleted" }); },
    onError: (err: unknown) => toast({ title: "Failed to delete", description: err instanceof Error ? err.message : String(err), variant: "destructive" }),
  });

  const closeMutation = useMutation({
    mutationFn: (r: UaucReport) => updateUaucReport(r.id, { status: "closed", dateReportClosed: localDateKey() }),
    onSuccess: () => { invalidate(); toast({ title: "Report closed" }); },
    onError: (err: unknown) => toast({ title: "Failed to close", description: String(err), variant: "destructive" }),
  });

  function openCreate() {
    setEditing(null);
    reset(EMPTY_FORM);
    setDialogOpen(true);
  }

  function openEdit(r: UaucReport) {
    setEditing(r);
    reset(toFormValues(r));
    setDialogOpen(true);
  }

  /**
   * Headline counts, all read straight off the loaded list — nothing here is
   * stored or fetched separately, so the cards can never disagree with the
   * table beneath them. Rows recorded before Type of observation existed
   * count towards the total but towards neither UA nor UC.
   */
  const all = reports ?? [];

  // Filters run client-side over the one loaded list, and the cards count the
  // filtered set — filter to a month and the headline figures are that
  // month's, which is what makes them worth having above the table.
  const [search, setSearch] = useState("");
  const [monthFilter, setMonthFilter] = useState<string[]>([]);
  const [typeFilter, setTypeFilter] = useState<string[]>([]);
  const [caseFilter, setCaseFilter] = useState<string[]>([]);
  const [gapFilter, setGapFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);

  const months = Array.from(
    new Set(all.map((r) => r.observationDate.slice(0, 7))),
  ).sort((a, b) => b.localeCompare(a));

  const needle = search.trim().toLowerCase();
  const filtered = all.filter((r) => {
    if (!matchesFilter(monthFilter, r.observationDate.slice(0, 7))) return false;
    if (!matchesFilter(typeFilter, r.classification)) return false;
    if (!matchesFilter(caseFilter, r.caseSpecific)) return false;
    if (!matchesFilter(gapFilter, r.gaps)) return false;
    if (!matchesFilter(statusFilter, r.status)) return false;
    if (!needle) return true;
    return [
      r.reporter,
      r.company,
      r.location,
      r.subLocation,
      r.observation,
      r.activityDuringObservation,
      r.correctiveActionImmediate,
    ]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(needle));
  });

  const filtersActive =
    needle !== "" ||
    monthFilter.length > 0 ||
    typeFilter.length > 0 ||
    caseFilter.length > 0 ||
    gapFilter.length > 0 ||
    statusFilter.length > 0;

  function clearFilters() {
    setSearch("");
    setMonthFilter([]);
    setTypeFilter([]);
    setCaseFilter([]);
    setGapFilter([]);
    setStatusFilter([]);
  }

  const counts = {
    total: filtered.length,
    stopWork: filtered.filter((r) => r.stopWork).length,
    ua: filtered.filter((r) => r.classification === "unsafe_act").length,
    uc: filtered.filter((r) => r.classification === "unsafe_condition").length,
    open: filtered.filter((r) => r.status === "open").length,
    closed: filtered.filter((r) => r.status === "closed").length,
  };

  function onSubmit(raw: FormValues) {
    // Blank optional selects reach the API as null, not "" — an empty string
    // would read as a recorded-but-empty answer everywhere downstream.
    const values = {
      ...raw,
      caseSpecific: raw.caseSpecific || null,
      gaps: raw.gaps || null,
      subLocation: raw.subLocation?.trim() || null,
      // The name is still what is stored and read back; the id is recorded
      // beside it so the dashboard can group by the register rather than by
      // spelling. A location typed before the register existed simply has no
      // id, which is the state every historic row is already in.
      locationId:
        locations.find((l) => l.name === raw.location)?.id ?? null,
    };
    if (editing) updateMutation.mutate(values);
    else createMutation.mutate(values);
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2"><AlertTriangle className="h-5 w-5" /> UAUC Submission Record</h1>
          <p className="text-muted-foreground">Unsafe Act, Unsafe Condition reports transcribed from physical forms.</p>
        </div>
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
              <Button onClick={openCreate}><Plus className="h-4 w-4 mr-1" /> Record submission</Button>
            </DialogTrigger>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editing ? "Edit UAUC report" : "Record UAUC submission"}</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="observationDate">Observation date</Label>
                  <Input id="observationDate" type="date" {...register("observationDate")} />
                  {errors.observationDate && <p className="text-xs text-destructive">{errors.observationDate.message}</p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="company">Company</Label>
                  <Input id="company" {...register("company")} />
                  {errors.company && <p className="text-xs text-destructive">{errors.company.message}</p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="reporter">Reporter</Label>
                  <Input id="reporter" {...register("reporter")} />
                  {errors.reporter && <p className="text-xs text-destructive">{errors.reporter.message}</p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="location">Location</Label>
                  {/* From the Location Register, so a site is spelled one way
                      across every HSE module. A record made before the
                      register — or before its site was added to it — keeps
                      whatever it holds: `locationOptions` carries the current
                      value through, so opening an old report to fix a typo
                      cannot silently blank its location. */}
                  <Controller control={control} name="location" render={({ field }) => (
                    <SearchableSelect
                      value={field.value ?? ""}
                      onChange={field.onChange}
                      options={locationOptions}
                      placeholder="Select a location…"
                      searchPlaceholder="Search locations…"
                      emptyText="No location matches. Add it in HSE Admin → Location Register."
                    />
                  )} />
                  {errors.location && <p className="text-xs text-destructive">{errors.location.message}</p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="subLocation">Sub location</Label>
                  <Input
                    id="subLocation"
                    placeholder="e.g. Level 3 walkway, Pump house B"
                    {...register("subLocation")}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="activityDuringObservation">Activity during observation</Label>
                <Input id="activityDuringObservation" {...register("activityDuringObservation")} />
                {errors.activityDuringObservation && <p className="text-xs text-destructive">{errors.activityDuringObservation.message}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="observation">Observation</Label>
                <Textarea id="observation" rows={3} {...register("observation")} />
                {errors.observation && <p className="text-xs text-destructive">{errors.observation.message}</p>}
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <Label>Type of observation</Label>
                  <Controller control={control} name="classification" render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger><SelectValue placeholder="UA or UC" /></SelectTrigger>
                      <SelectContent>
                        {UAUC_OBSERVATION_TYPES.map((t) => (
                          <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )} />
                  {errors.classification && <p className="text-xs text-destructive">{errors.classification.message}</p>}
                </div>
                {/* SearchableSelect rather than a plain Select: these two lists
                    run to sixteen and eighty-odd entries, so typing to filter
                    is the only practical way in. */}
                <div className="space-y-1.5">
                  <Label>Case specific</Label>
                  <Controller control={control} name="caseSpecific" render={({ field }) => (
                    <SearchableSelect
                      value={field.value ?? ""}
                      onChange={field.onChange}
                      options={asOptions(UAUC_CASE_SPECIFICS)}
                      placeholder="Select case"
                      searchPlaceholder="Search cases…"
                      className="h-9"
                    />
                  )} />
                </div>
                <div className="space-y-1.5">
                  <Label>Gaps</Label>
                  <Controller control={control} name="gaps" render={({ field }) => (
                    <SearchableSelect
                      value={field.value ?? ""}
                      onChange={field.onChange}
                      options={asOptions(UAUC_GAPS)}
                      placeholder="Select gap"
                      searchPlaceholder="Search gaps…"
                      className="h-9"
                    />
                  )} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Stop work</Label>
                  <Controller control={control} name="stopWork" render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="no">No</SelectItem>
                        <SelectItem value="yes">Yes</SelectItem>
                      </SelectContent>
                    </Select>
                  )} />
                </div>
                <div className="space-y-1.5">
                  <Label>Status</Label>
                  <Controller control={control} name="status" render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="open">Open</SelectItem>
                        <SelectItem value="closed">Closed</SelectItem>
                      </SelectContent>
                    </Select>
                  )} />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="correctiveActionImmediate">Corrective action (immediate)</Label>
                <Textarea id="correctiveActionImmediate" rows={2} {...register("correctiveActionImmediate")} />
              </div>

              {status === "closed" && (
                <div className="space-y-1.5">
                  <Label htmlFor="dateReportClosed">Date report closed</Label>
                  <Input id="dateReportClosed" type="date" {...register("dateReportClosed")} />
                  {errors.dateReportClosed && <p className="text-xs text-destructive">{errors.dateReportClosed.message}</p>}
                </div>
              )}

              <DialogFooter>
                <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending}>
                  {editing ? "Save changes" : "Record submission"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
          </Dialog>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Search reporter, location, observation…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-[280px] pl-8"
          />
        </div>
        <MultiSelectFilter
          label="Month"
          className="h-9"
          selected={monthFilter}
          onChange={setMonthFilter}
          options={months.map((m) => ({ value: m, label: m }))}
        />
        <MultiSelectFilter
          label="Type"
          className="h-9"
          selected={typeFilter}
          onChange={setTypeFilter}
          options={UAUC_OBSERVATION_TYPES.map((t) => ({
            value: t.value,
            label: t.label,
          }))}
        />
        <MultiSelectFilter
          label="Case specific"
          className="h-9"
          selected={caseFilter}
          onChange={setCaseFilter}
          options={UAUC_CASE_SPECIFICS.map((c) => ({ value: c, label: c }))}
        />
        <MultiSelectFilter
          label="Gaps"
          className="h-9"
          selected={gapFilter}
          onChange={setGapFilter}
          options={UAUC_GAPS.map((g) => ({ value: g, label: g }))}
        />
        <MultiSelectFilter
          label="Status"
          className="h-9"
          selected={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: "open", label: "Open" },
            { value: "closed", label: "Closed" },
          ]}
        />
        {filtersActive && (
          <Button variant="ghost" size="sm" onClick={clearFilters} className="gap-1 h-9">
            <X className="h-3.5 w-3.5" /> Clear
          </Button>
        )}
        <span className="text-xs text-muted-foreground ml-auto">
          {filtered.length} of {all.length}
        </span>
      </div>

      <KpiRow cols={6}>
        <KpiTile
          label="Total UAUC"
          value={counts.total}
          sub={filtersActive ? "Matching filters" : "All records"}
          accent="teal"
          icon={<AlertTriangle className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Total Stop Work"
          value={counts.stopWork}
          sub="Work halted on site"
          accent="red"
          icon={<OctagonX className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Unsafe Act (UA)"
          value={counts.ua}
          sub="Observation type"
          accent="orange"
          icon={<UserX className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Unsafe Condition (UC)"
          value={counts.uc}
          sub="Observation type"
          accent="amber"
          icon={<TriangleAlert className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Open"
          value={counts.open}
          sub="Report status"
          accent="blue"
          icon={<CircleDot className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Closed"
          value={counts.closed}
          sub="Report status"
          accent="green"
          icon={<CheckCircle2 className="w-3.5 h-3.5" />}
        />
      </KpiRow>

      <div className="border rounded-lg overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Observation Date</TableHead>
              <TableHead>Reporter/Observer</TableHead>
              <TableHead>Gaps</TableHead>
              <TableHead>Activity Title</TableHead>
              <TableHead>Location</TableHead>
              <TableHead>Sub Location</TableHead>
              <TableHead>Observation</TableHead>
              <TableHead>Stop Work?</TableHead>
              <TableHead>Corrective Action</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-24"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && <TableRow><TableCell colSpan={11} className="text-center text-muted-foreground py-8">Loading...</TableCell></TableRow>}
            {!isLoading && all.length === 0 && (
              <TableRow><TableCell colSpan={11} className="text-center text-muted-foreground py-8">No submissions recorded yet.</TableCell></TableRow>
            )}
            {!isLoading && all.length > 0 && filtered.length === 0 && (
              <TableRow><TableCell colSpan={11} className="text-center text-muted-foreground py-8">No submissions match these filters.</TableCell></TableRow>
            )}
            {filtered.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-nowrap">{r.observationDate}</TableCell>
                <TableCell className="whitespace-nowrap">{r.reporter}</TableCell>
                <TableCell className="whitespace-nowrap">{r.gaps || "—"}</TableCell>
                {/* The two long free-text fields are clamped to two lines with
                    the full text on hover — otherwise one wordy observation
                    sets the row height for the whole table. */}
                <TableCell className="max-w-[220px]">
                  <span className="line-clamp-2" title={r.activityDuringObservation}>
                    {r.activityDuringObservation}
                  </span>
                </TableCell>
                <TableCell>{r.location}</TableCell>
                <TableCell>{r.subLocation || "—"}</TableCell>
                <TableCell className="max-w-[260px]">
                  <span className="line-clamp-2" title={r.observation}>{r.observation}</span>
                </TableCell>
                <TableCell>{r.stopWork ? <Badge variant="destructive">Yes</Badge> : "No"}</TableCell>
                <TableCell className="max-w-[240px]">
                  {r.correctiveActionImmediate ? (
                    <span className="line-clamp-2" title={r.correctiveActionImmediate}>
                      {r.correctiveActionImmediate}
                    </span>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell>
                  <Badge variant={r.status === "open" ? "secondary" : "default"} className="capitalize">{r.status}</Badge>
                </TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    <Button size="icon" variant="ghost" onClick={() => openEdit(r)}><Pencil className="h-3.5 w-3.5" /></Button>
                    {r.status === "open" && (
                      <Button size="icon" variant="ghost" onClick={() => closeMutation.mutate(r)} title="Close report">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {canDelete && (
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => setPendingDelete(r)}
                        title="Delete report"
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {/* Deletion is permanent and there is no audit trail behind it, so the
          confirmation names the exact record rather than asking in general. */}
      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(o) => {
          if (!o) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this UAUC report?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete && (
                <>
                  The report by <strong>{pendingDelete.reporter}</strong> at{" "}
                  <strong>{pendingDelete.location}</strong> on{" "}
                  <strong>{pendingDelete.observationDate}</strong> will be
                  removed permanently. This can't be undone. If the observation
                  simply no longer needs action, close the report instead.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                // Keep the dialog up until the request settles, so a failure
                // surfaces against the record it belongs to.
                e.preventDefault();
                if (pendingDelete) deleteMutation.mutate(pendingDelete);
              }}
              disabled={deleteMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteMutation.isPending ? "Deleting…" : "Delete report"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {canImportHse(user?.role) && (
        <HseImportDialog
          title="Import UAUC Submissions"
          description="Download the template, fill in one row per observation, then upload it here. Rows are created one by one, so a bad row is skipped and reported rather than failing the file."
          fileName="UAUC_Submission_Import_Template"
          columns={UAUC_IMPORT_COLUMNS}
          createRow={(v) => createUaucReport(v as any)}
          open={importOpen}
          onOpenChange={setImportOpen}
          onImported={() =>
            queryClient.invalidateQueries({ queryKey: ["uauc-reports"] })
          }
        />
      )}
    </div>
  );
}
