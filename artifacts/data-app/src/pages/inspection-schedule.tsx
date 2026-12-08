import { localDateKey } from "@/lib/local-date";
import { useMemo, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Pencil,
  Trash2,
  ClipboardCheck,
  HardHat,
  MapPinned,
  ListChecks,
  Upload,
  Search,
  X,
  CheckCircle2,
  XCircle,
  CircleDot,
  AlertOctagon,
  Lock,
  Unlock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { KpiRow, KpiTile } from "@/components/report-ui";
import { PpeInspectionWizard } from "@/components/ppe-inspection-wizard";
import { PpeInspectionDetail } from "@/components/ppe-inspection-detail";
import { SiteInspectionWizard } from "@/components/site-inspection-wizard";
import { SiteInspectionDetail } from "@/components/site-inspection-detail";
import { useAuth } from "@/components/auth-provider";
import { HseImportDialog } from "@/components/hse-import-dialog";
import { INSPECTION_IMPORT_COLUMNS, canImportHse } from "@/lib/hse-import-columns";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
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
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { SearchableSelect } from "@/components/searchable-select";
import { listHseLocations } from "@/lib/hse-ms-api";
import {
  MultiSelectFilter,
  matchesFilter,
  NONE_VALUE,
} from "@/components/multi-select-filter";
import {
  listInspections,
  createInspection,
  updateInspection,
  closeInspectionCase,
  reopenInspectionCase,
  deleteInspection,
  INSPECTION_TYPES,
  ppeRefNo,
  siteRefNo,
  type InspectionRecord,
} from "@/lib/inspection-api";

const formSchema = z.object({
  inspectionDate: z.string().min(1, "Required"),
  inspectionType: z.string().min(1, "Required"),
  inspectionTime: z.string().optional().nullable(),
  projectTitle: z.string().optional().nullable(),
  ledBy: z.string().optional().nullable(),
  workActivity: z.string().min(1, "Required"),
  location: z.string().optional().nullable(),
  subLocation: z.string().optional().nullable(),
  inspectedBy: z.string().optional().nullable(),
  finding: z.string().min(1, "Required"),
  result: z.enum(["pass", "fail"]),
  correctiveActionImmediate: z.string().optional().nullable(),
  correctiveActionDueDate: z.string().optional().nullable(),
  preventiveAction: z.string().optional().nullable(),
  preventiveActionDueDate: z.string().optional().nullable(),
}).superRefine((val, ctx) => {
  // Site findings already carry their own actions; metadata edits need no
  // replacement action for the entire form (same rule as the backend schema).
  if (val.result === "fail" && val.inspectionType !== "Site Inspection") {
    const need = (field: keyof typeof val, label: string) => {
      if (!val[field]) ctx.addIssue({ code: "custom", path: [field], message: `${label} is required` });
    };
    need("correctiveActionImmediate", "Corrective action");
    need("correctiveActionDueDate", "Corrective action due date");
    need("preventiveAction", "Preventive action");
    need("preventiveActionDueDate", "Preventive action due date");
  }
});
type FormValues = z.infer<typeof formSchema>;

const EMPTY_FORM: FormValues = {
  inspectionDate: "", inspectionType: "", inspectionTime: "", projectTitle: "", ledBy: "",
  workActivity: "", location: "", subLocation: "", inspectedBy: "",
  finding: "", result: "pass",
  correctiveActionImmediate: "", correctiveActionDueDate: "", preventiveAction: "", preventiveActionDueDate: "",
};

function toFormValues(r: InspectionRecord): FormValues {
  return {
    inspectionDate: r.inspectionDate,
    inspectionType: r.inspectionType ?? "",
    inspectionTime: r.inspectionTime ?? "", ledBy: r.ledBy ?? "",
    projectTitle: r.projectTitle ?? "",
    workActivity: r.workActivity,
    location: r.location ?? "", subLocation: r.subLocation ?? "",
    inspectedBy: r.inspectedBy ?? "", finding: r.finding, result: r.result,
    correctiveActionImmediate: r.correctiveActionImmediate ?? "", correctiveActionDueDate: r.correctiveActionDueDate ?? "",
    preventiveAction: r.preventiveAction ?? "", preventiveActionDueDate: r.preventiveActionDueDate ?? "",
  };
}

/**
 * Only the two typed forms have a controlled document behind them, so only
 * they carry a reference number — inventing one for the other types would
 * imply a form that does not exist.
 */
function refNoOf(r: InspectionRecord): string {
  if (r.inspectionType === "PPE Inspection") return ppeRefNo(r);
  if (r.inspectionType === "Site Inspection") return siteRefNo(r);
  return "—";
}

export default function InspectionSchedulePage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const [importOpen, setImportOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [ppeWizardOpen, setPpeWizardOpen] = useState(false);
  const [ppeDetailFor, setPpeDetailFor] = useState<InspectionRecord | null>(null);
  const [siteWizardOpen, setSiteWizardOpen] = useState(false);
  const [siteDetailFor, setSiteDetailFor] = useState<InspectionRecord | null>(null);
  const [chooserOpen, setChooserOpen] = useState(false);
  const [editing, setEditing] = useState<InspectionRecord | null>(null);
  const [pendingDelete, setPendingDelete] = useState<InspectionRecord | null>(null);

  const { data: inspections, isLoading } = useQuery({ queryKey: ["inspections"], queryFn: listInspections });

  /**
   * The Location Register (HSE Admin → Location Register) is the list of
   * sites, so it is what the Location field offers — one spelling of each
   * site rather than however many free text produced.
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
    // An inspection recorded before its site reached the register keeps its
    // own value as an option, marked for what it is — without this the field
    // reads as empty on open and a save meant for something else looks like
    // it cleared the location.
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
  const result = watch("result");

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["inspections"] });

  const createMutation = useMutation({
    mutationFn: (values: FormValues) => createInspection(values as any),
    onSuccess: () => { invalidate(); setDialogOpen(false); toast({ title: "Inspection recorded" }); },
    onError: (err: unknown) => toast({ title: "Failed to save", description: String(err), variant: "destructive" }),
  });
  const updateMutation = useMutation({
    mutationFn: (values: FormValues) => updateInspection(editing!.id, values as any),
    onSuccess: () => { invalidate(); setDialogOpen(false); toast({ title: "Inspection updated" }); },
    onError: (err: unknown) => toast({ title: "Failed to update", description: String(err), variant: "destructive" }),
  });

  /**
   * Closing and reopening a case, from the register rather than from the Open
   * Action Item the failed ones export. Both cascade on the server, so the
   * action item list is refetched with the register — leaving it stale would
   * show an item as open against a case this page has just closed.
   */
  const closeCaseMutation = useMutation({
    mutationFn: (r: InspectionRecord) => closeInspectionCase(r.id),
    onSuccess: () => {
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["open-action-items"] });
      toast({ title: "Case closed" });
    },
    onError: (err: unknown) => toast({ title: "Failed to close the case", description: err instanceof Error ? err.message : String(err), variant: "destructive" }),
  });

  const reopenCaseMutation = useMutation({
    mutationFn: (r: InspectionRecord) => reopenInspectionCase(r.id),
    onSuccess: () => {
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["open-action-items"] });
      toast({ title: "Case reopened" });
    },
    onError: (err: unknown) => toast({ title: "Failed to reopen the case", description: err instanceof Error ? err.message : String(err), variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (r: InspectionRecord) => deleteInspection(r.id),
    onSuccess: () => {
      invalidate();
      // The action item exported on a fail goes with the inspection, so that
      // list is refetched too rather than left showing a dead row.
      queryClient.invalidateQueries({ queryKey: ["open-action-items"] });
      setPendingDelete(null);
      toast({ title: "Inspection deleted" });
    },
    onError: (err: unknown) => toast({ title: "Failed to delete", description: err instanceof Error ? err.message : String(err), variant: "destructive" }),
  });

  // Mirrors requireHseSuperAdmin on the server, which is what actually
  // enforces this — the button is hidden for everyone else so a deletion
  // they can't perform is never offered.
  const canDelete =
    user?.role === "super_admin" || user?.role === "hse_super_admin";

  function openEdit(r: InspectionRecord) {
    setEditing(r);
    reset(toFormValues(r));
    setDialogOpen(true);
  }
  function onSubmit(raw: FormValues) {
    const values = {
      ...raw,
      subLocation: raw.subLocation?.trim() || null,
      // The name is still what is stored and read back; the id is recorded
      // beside it so the dashboard can group by the register rather than by
      // spelling. A location typed before the register has no id, which is
      // the state every historic row starts in.
      locationId: locations.find((l) => l.name === raw.location)?.id ?? null,
    };
    if (editing) updateMutation.mutate(values);
    else createMutation.mutate(values);
  }

  // ── Filters ──────────────────────────────────────────────────────────
  // Client-side over the loaded list, and the cards count the filtered set so
  // narrowing to a month or an inspection type restates the headline figures
  // for that slice.
  // Each filter holds a list: empty means "no filter", so clearing one widens
  // the register rather than emptying it. See matchesFilter.
  const [search, setSearch] = useState("");
  const [monthFilter, setMonthFilter] = useState<string[]>([]);
  const [typeFilter, setTypeFilter] = useState<string[]>([]);
  const [resultFilter, setResultFilter] = useState<string[]>([]);
  const [caseFilter, setCaseFilter] = useState<string[]>([]);

  const all = inspections ?? [];
  const months = Array.from(
    new Set(all.map((r) => r.inspectionDate.slice(0, 7))),
  ).sort((a, b) => b.localeCompare(a));

  const needle = search.trim().toLowerCase();
  const filtered = all.filter((r) => {
    if (!matchesFilter(monthFilter, r.inspectionDate.slice(0, 7))) return false;
    if (!matchesFilter(typeFilter, r.inspectionType)) return false;
    if (!matchesFilter(resultFilter, r.result)) return false;
    // "No case" is a real state here — a passed inspection opens no case at
    // all — so it is an option like any other, keyed on NONE_VALUE.
    if (!matchesFilter(caseFilter, r.caseStatus)) return false;
    if (!needle) return true;
    return [
      r.workActivity, r.finding, r.location, r.subLocation, r.inspectedBy,
      r.correctiveActionImmediate, r.preventiveAction, refNoOf(r),
    ]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(needle));
  });

  const filtersActive =
    needle !== "" ||
    monthFilter.length > 0 ||
    typeFilter.length > 0 ||
    resultFilter.length > 0 ||
    caseFilter.length > 0;

  function clearFilters() {
    setSearch("");
    setMonthFilter([]);
    setTypeFilter([]);
    setResultFilter([]);
    setCaseFilter([]);
  }

  const todayKey = localDateKey();
  const counts = {
    total: filtered.length,
    pass: filtered.filter((r) => r.result === "pass").length,
    fail: filtered.filter((r) => r.result === "fail").length,
    open: filtered.filter((r) => r.caseStatus === "open").length,
    closed: filtered.filter((r) => r.caseStatus === "closed").length,
    // Past its corrective due date with the case still open — the figure that
    // actually needs chasing, as opposed to the count of open cases.
    overdue: filtered.filter(
      (r) =>
        r.caseStatus === "open" &&
        r.correctiveActionDueDate != null &&
        r.correctiveActionDueDate < todayKey,
    ).length,
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2"><ClipboardCheck className="h-5 w-5" /> Site Reporting Register</h1>
          <p className="text-muted-foreground">Site inspections recorded against ongoing work activity.</p>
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
          {/* One entry point that asks which form: both inspections are
              multi-page wizards whose finding and result are derived from
              their checklist, so there is nothing generic left to record. */}
          <Button onClick={() => setChooserOpen(true)} className="gap-1.5">
            <Plus className="h-4 w-4" /> Record inspection
          </Button>
          {/* Kept for editing an existing record — the two wizards create,
              this amends. It has no trigger of its own; the pencil opens it. */}
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader><DialogTitle>Edit inspection</DialogTitle></DialogHeader>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="inspectionDate">Inspection date</Label>
                  <Input id="inspectionDate" type="date" {...register("inspectionDate")} />
                  {errors.inspectionDate && <p className="text-xs text-destructive">{errors.inspectionDate.message}</p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="location">Location</Label>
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
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="subLocation">Sub location</Label>
                  <Input
                    id="subLocation"
                    placeholder="e.g. U-500 F-551, Maintenance Workshop"
                    {...register("subLocation")}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="inspectedBy">Inspected by</Label>
                  <Input id="inspectedBy" {...register("inspectedBy")} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="inspectionTime">Time</Label>
                  <Input id="inspectionTime" placeholder="e.g. 0800" {...register("inspectionTime")} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ledBy">Led by</Label>
                  <Input id="ledBy" {...register("ledBy")} />
                </div>
                {editing?.inspectionType === "Site Inspection" && <div className="space-y-1.5 col-span-2">
                  <Label htmlFor="projectTitle">Project Title</Label>
                  <Input id="projectTitle" {...register("projectTitle")} />
                </div>}
              </div>

              <div className="space-y-1.5">
                <Label>Inspection type</Label>
                <Controller control={control} name="inspectionType" render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger><SelectValue placeholder="Select inspection type" /></SelectTrigger>
                    <SelectContent>
                      {INSPECTION_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )} />
                {errors.inspectionType && <p className="text-xs text-destructive">{errors.inspectionType.message}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="workActivity">Work activity inspected</Label>
                <Input id="workActivity" {...register("workActivity")} />
                {errors.workActivity && <p className="text-xs text-destructive">{errors.workActivity.message}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="finding">Finding</Label>
                <Textarea id="finding" rows={2} readOnly={editing?.inspectionType === "PPE Inspection"} {...register("finding")} />
                {errors.finding && <p className="text-xs text-destructive">{errors.finding.message}</p>}
              </div>

              <div className="space-y-1.5">
                <Label>Result</Label>
                <Controller control={control} name="result" render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange} disabled={editing?.inspectionType === "PPE Inspection"}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pass">Pass</SelectItem>
                      <SelectItem value="fail">Fail</SelectItem>
                    </SelectContent>
                  </Select>
                )} />
                {editing?.inspectionType === "PPE Inspection" && (
                  <p className="text-xs text-muted-foreground">The finding and result are recorded from the PPE checklist.</p>
                )}
              </div>

              {result === "fail" && (
                <div className="space-y-4 border-t pt-4">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Corrective and preventive action</p>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1.5 col-span-2">
                      <Label htmlFor="correctiveActionImmediate">Corrective action (immediate)</Label>
                      <Textarea id="correctiveActionImmediate" rows={2} {...register("correctiveActionImmediate")} />
                      {errors.correctiveActionImmediate && <p className="text-xs text-destructive">{errors.correctiveActionImmediate.message}</p>}
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="correctiveActionDueDate">Corrective action due date</Label>
                      <Input id="correctiveActionDueDate" type="date" {...register("correctiveActionDueDate")} />
                      {errors.correctiveActionDueDate && <p className="text-xs text-destructive">{errors.correctiveActionDueDate.message}</p>}
                    </div>
                    <div className="space-y-1.5 col-span-2">
                      <Label htmlFor="preventiveAction">Preventive action</Label>
                      <Textarea id="preventiveAction" rows={2} {...register("preventiveAction")} />
                      {errors.preventiveAction && <p className="text-xs text-destructive">{errors.preventiveAction.message}</p>}
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="preventiveActionDueDate">Preventive action due date</Label>
                      <Input id="preventiveActionDueDate" type="date" {...register("preventiveActionDueDate")} />
                      {errors.preventiveActionDueDate && <p className="text-xs text-destructive">{errors.preventiveActionDueDate.message}</p>}
                    </div>
                  </div>
                </div>
              )}

              <DialogFooter>
                <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending}>
                  {editing ? "Save changes" : "Record inspection"}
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
            placeholder="Search activity, finding, inspector…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-[270px] pl-8"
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
          options={INSPECTION_TYPES.map((t) => ({ value: t, label: t }))}
        />
        <MultiSelectFilter
          label="Result"
          className="h-9"
          selected={resultFilter}
          onChange={setResultFilter}
          options={[
            { value: "pass", label: "Pass" },
            { value: "fail", label: "Fail" },
          ]}
        />
        <MultiSelectFilter
          label="Case"
          className="h-9"
          selected={caseFilter}
          onChange={setCaseFilter}
          options={[
            { value: "open", label: "Open" },
            { value: "closed", label: "Closed" },
            { value: NONE_VALUE, label: "No case" },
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
          label="Total Inspections"
          value={counts.total}
          sub={filtersActive ? "Matching filters" : "All records"}
          accent="teal"
          icon={<ClipboardCheck className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Pass"
          value={counts.pass}
          sub="Result"
          accent="green"
          icon={<CheckCircle2 className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Fail"
          value={counts.fail}
          sub="Result"
          accent="red"
          icon={<XCircle className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Open Cases"
          value={counts.open}
          sub="Case status"
          accent="amber"
          icon={<CircleDot className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Closed Cases"
          value={counts.closed}
          sub="Case status"
          accent="blue"
          icon={<CheckCircle2 className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Overdue Actions"
          value={counts.overdue}
          sub="Past corrective due date"
          accent="orange"
          icon={<AlertOctagon className="w-3.5 h-3.5" />}
        />
      </KpiRow>

      {/* Twelve columns at the default size did not fit. Sizing and centring
          are set once on the wrapper — [&_th] / [&_td] reach every cell, so
          the alignment cannot drift as columns are added. */}
      <div className="border rounded-lg overflow-x-auto text-xs [&_th]:text-center [&_td]:text-center [&_th]:text-[11px] [&_td]:text-xs [&_th]:px-2 [&_td]:px-2 [&_td]:py-1.5">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Reference No</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Inspection type</TableHead>
              <TableHead>Work activity</TableHead>
              <TableHead>Location</TableHead>
              <TableHead>Sub location</TableHead>
              <TableHead>Inspected by</TableHead>
              <TableHead>Finding</TableHead>
              <TableHead>Result</TableHead>
              <TableHead>Case</TableHead>
              <TableHead>Corrective due</TableHead>
              <TableHead>Preventive due</TableHead>
              <TableHead className="w-36"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && <TableRow><TableCell colSpan={13} className="text-center text-muted-foreground py-8">Loading...</TableCell></TableRow>}
            {!isLoading && all.length === 0 && (
              <TableRow><TableCell colSpan={13} className="text-center text-muted-foreground py-8">No inspections recorded yet.</TableCell></TableRow>
            )}
            {!isLoading && all.length > 0 && filtered.length === 0 && (
              <TableRow><TableCell colSpan={13} className="text-center text-muted-foreground py-8">No inspections match these filters.</TableCell></TableRow>
            )}
            {filtered.map((r) => (
              <TableRow key={r.id}>
                {/* Only PPE inspections carry a running number — it belongs to
                    their controlled form, and inventing one for the other
                    types would imply a document that does not exist. */}
                <TableCell className="whitespace-nowrap font-medium">{refNoOf(r)}</TableCell>
                <TableCell className="whitespace-nowrap">{r.inspectionDate}</TableCell>
                <TableCell className="whitespace-nowrap">{r.inspectionType || "—"}</TableCell>
                <TableCell>{r.workActivity}</TableCell>
                <TableCell>{r.location || "—"}</TableCell>
                <TableCell>{r.subLocation || "—"}</TableCell>
                <TableCell className="whitespace-nowrap">{r.inspectedBy || "—"}</TableCell>
                <TableCell className="max-w-[260px]">
                  <span className="line-clamp-2 text-center" title={r.finding}>{r.finding}</span>
                </TableCell>
                <TableCell><Badge variant={r.result === "pass" ? "default" : "destructive"} className="capitalize">{r.result}</Badge></TableCell>
                <TableCell>
                  {r.caseStatus ? <Badge variant={r.caseStatus === "open" ? "secondary" : "default"} className="capitalize">{r.caseStatus}</Badge> : <span className="text-xs text-muted-foreground">—</span>}
                </TableCell>
                <TableCell>{r.correctiveActionDueDate ?? "—"}</TableCell>
                <TableCell>{r.preventiveActionDueDate ?? "—"}</TableCell>
                <TableCell>
                  <div className="flex gap-1 justify-center flex-nowrap">
                    <Button size="icon" variant="ghost" title="Edit inspection" onClick={() => openEdit(r)}><Pencil className="h-3.5 w-3.5" /></Button>
                    {r.inspectionType === "PPE Inspection" && (
                      <Button
                        size="icon"
                        variant="ghost"
                        title="View PPE checklist"
                        onClick={() => setPpeDetailFor(r)}
                      >
                        <ListChecks className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {r.inspectionType === "Site Inspection" && (
                      <Button
                        size="icon"
                        variant="ghost"
                        title="View site inspection"
                        onClick={() => setSiteDetailFor(r)}
                      >
                        <ListChecks className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {/* Every entry can be settled and unsettled from here,
                        not only the failed ones — a passing report still gets
                        signed off, and before this the only route to "closed"
                        was through an Open Action Item most entries never
                        raise. Reopening a passing entry returns it to no case
                        rather than inventing an open one; that is decided on
                        the server, from the result. */}
                    {r.caseStatus === "closed" ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        title="Reopen case"
                        disabled={reopenCaseMutation.isPending}
                        onClick={() => reopenCaseMutation.mutate(r)}
                      >
                        <Unlock className="h-3.5 w-3.5" />
                      </Button>
                    ) : (
                      <Button
                        size="icon"
                        variant="ghost"
                        title="Close case"
                        disabled={closeCaseMutation.isPending}
                        onClick={() => closeCaseMutation.mutate(r)}
                      >
                        <Lock className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {canDelete && (
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => setPendingDelete(r)}
                        title="Delete inspection"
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

      {/* Deletion is permanent and takes the checklist, the findings and any
          exported action item with it, so the confirmation names the exact
          record rather than asking in general. */}
      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(o) => {
          if (!o) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this inspection?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete && (
                <>
                  <strong>{refNoOf(pendingDelete)}</strong> —{" "}
                  <strong>{pendingDelete.inspectionType || "inspection"}</strong>{" "}
                  on <strong>{pendingDelete.inspectionDate}</strong> will be
                  removed permanently, along with its checklist answers, its
                  findings and any Open Action Item raised from it. This can't
                  be undone.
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
              {deleteMutation.isPending ? "Deleting…" : "Delete inspection"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <PpeInspectionWizard
        open={ppeWizardOpen}
        onOpenChange={setPpeWizardOpen}
      />

      <PpeInspectionDetail
        inspection={ppeDetailFor}
        onOpenChange={(v) => !v && setPpeDetailFor(null)}
      />

      {/* Which form to fill in. Two options, so buttons rather than a
          dropdown — the choice is the whole dialog. */}
      <Dialog open={chooserOpen} onOpenChange={setChooserOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Record inspection</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <button
              type="button"
              onClick={() => {
                setChooserOpen(false);
                setPpeWizardOpen(true);
              }}
              className="flex items-start gap-3 rounded-md border p-3 text-left transition-colors hover:border-primary hover:bg-primary/[0.04]"
            >
              <HardHat className="h-5 w-5 text-primary shrink-0 mt-0.5" />
              <span>
                <span className="block text-sm font-medium">PPE Inspection</span>
                <span className="block text-xs text-muted-foreground">
                  One checklist per person — name, NRIC and 22 items, with a
                  snapshot for each non-compliance.
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setChooserOpen(false);
                setSiteWizardOpen(true);
              }}
              className="flex items-start gap-3 rounded-md border p-3 text-left transition-colors hover:border-primary hover:bg-primary/[0.04]"
            >
              <MapPinned className="h-5 w-5 text-primary shrink-0 mt-0.5" />
              <span>
                <span className="block text-sm font-medium">Site Inspection</span>
                <span className="block text-xs text-muted-foreground">
                  One worksite checklist, then the audit findings raised during
                  the visit.
                </span>
              </span>
            </button>
          </div>
        </DialogContent>
      </Dialog>

      <SiteInspectionWizard open={siteWizardOpen} onOpenChange={setSiteWizardOpen} />

      <SiteInspectionDetail
        inspection={siteDetailFor}
        onOpenChange={(v) => !v && setSiteDetailFor(null)}
      />

      {canImportHse(user?.role) && (
        <HseImportDialog
          title="Import Inspections"
          description="Download the template, fill in one row per inspection, then upload it here. Rows are created one by one, so a bad row is skipped and reported rather than failing the file."
          fileName="Inspection_Schedule_Import_Template"
          columns={INSPECTION_IMPORT_COLUMNS}
          createRow={(v) => createInspection(v as any)}
          open={importOpen}
          onOpenChange={setImportOpen}
          onImported={() =>
            queryClient.invalidateQueries({ queryKey: ["inspections"] })
          }
        />
      )}
    </div>
  );
}
