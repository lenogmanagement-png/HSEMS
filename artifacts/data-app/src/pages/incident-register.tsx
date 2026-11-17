import { useMemo, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Pencil,
  CheckCircle2,
  ShieldAlert,
  Upload,
  Search,
  X,
  Flame,
  HeartPulse,
  TriangleAlert,
  CircleDot,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { KpiRow, KpiTile } from "@/components/report-ui";
import { useAuth } from "@/components/auth-provider";
import { HseImportDialog } from "@/components/hse-import-dialog";
import { INCIDENT_IMPORT_COLUMNS, canImportHse } from "@/lib/hse-import-columns";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  MultiSelectFilter,
  matchesFilter,
} from "@/components/multi-select-filter";
import { SearchableSelect } from "@/components/searchable-select";
import { listHseLocations, listHseProjects } from "@/lib/hse-ms-api";
import {
  listIncidents,
  createIncident,
  updateIncident,
  deleteIncident,
  INCIDENT_TYPES,
  INCIDENT_TYPE_LABELS,
  INCIDENT_SEVERITY_SCORES,
  INCIDENT_SEVERITY_LABELS,
  INCIDENT_SEVERITY_HELP,
  OCCURRENCE_BAND_LABELS,
  riskBandOf,
  type IncidentRegister,
} from "@/lib/incident-register-api";

const formSchema = z.object({
  referenceNo: z.string().optional().nullable(),
  incidentDate: z.string().min(1, "Required"),
  incidentType: z.enum(INCIDENT_TYPES),
  location: z.string().min(1, "Required"),
  /**
   * The registered site behind `location`, set by the same dropdown. It is what
   * the dashboard filters and the occurrence rate join on, so a record keyed
   * from the register carries both the name and the link; null means the site
   * was typed before the Location Register existed.
   */
  locationId: z.number().int().nullable(),
  /**
   * Severity 1-5. The three-tier word is no longer asked for — the server
   * derives it from this score, so the form sends one field, not two.
   */
  severityScore: z.coerce.number().int().min(1).max(5),
  description: z.string().min(1, "Required"),
  investigator: z.string().optional().nullable(),
  correctiveAction: z.string().optional().nullable(),
  projectName: z.string().optional().nullable(),
  incidentTime: z.string().optional().nullable(),
  immediateAction: z.string().optional().nullable(),
  preventiveAction: z.string().optional().nullable(),
  personnelInvolved: z.string().optional().nullable(),
  activityPerformed: z.string().optional().nullable(),
  propertyInvolved: z.string().optional().nullable(),
  injuries: z.string().optional().nullable(),
  status: z.enum(["open", "closed"]),
});

type FormValues = z.infer<typeof formSchema>;

const EMPTY_FORM: FormValues = {
  referenceNo: "",
  incidentDate: "",
  incidentType: "near_miss",
  location: "",
  locationId: null,
  severityScore: 3,
  description: "",
  investigator: "",
  correctiveAction: "",
  projectName: "",
  incidentTime: "",
  immediateAction: "",
  preventiveAction: "",
  personnelInvolved: "",
  activityPerformed: "",
  propertyInvolved: "",
  injuries: "",
  status: "open",
};

function toFormValues(r: IncidentRegister): FormValues {
  return {
    referenceNo: r.referenceNo ?? "",
    incidentDate: r.incidentDate,
    incidentType: r.incidentType,
    location: r.location,
    locationId: r.locationId ?? null,
    // A record filed before the 1-5 scale has no score; open it on the
    // midpoint of the band it was filed under rather than on a silent default,
    // so saving it cannot quietly downgrade a case that was marked high.
    severityScore: r.severityScore ?? SEVERITY_FROM_BAND[r.severity] ?? 2,
    description: r.description,
    investigator: r.investigator ?? "",
    correctiveAction: r.correctiveAction ?? "",
    projectName: r.projectName ?? "",
    incidentTime: r.incidentTime ?? "",
    immediateAction: r.immediateAction ?? "",
    preventiveAction: r.preventiveAction ?? "",
    personnelInvolved: r.personnelInvolved ?? "",
    activityPerformed: r.activityPerformed ?? "",
    propertyInvolved: r.propertyInvolved ?? "",
    injuries: r.injuries ?? "",
    status: r.status,
  };
}

/** Empty optional text reaches the API as null, never "". */
const nullifyBlanks = (v: FormValues): FormValues =>
  Object.fromEntries(
    Object.entries(v).map(([k, val]) => [k, val === "" ? null : val]),
  ) as FormValues;

/**
 * A long free-text cell. Seventeen columns of prose would otherwise let one
 * wordy description set the height of every row, so each is clamped to two
 * lines with the full text on hover.
 */
function Clamped({ text }: { text: string | null }) {
  if (!text?.trim()) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="line-clamp-2" title={text}>
      {text}
    </span>
  );
}

/** Where a pre-scale record opens in the form, and how its row is ranked. */
const SEVERITY_FROM_BAND: Record<string, number> = { low: 2, medium: 3, high: 4 };

/** The score a row is read at, scored or not — mirrors severityScoreOf on the server. */
const scoreOf = (r: IncidentRegister): number =>
  r.severityScore ?? SEVERITY_FROM_BAND[r.severity] ?? 2;

const SEVERITY_BADGE: Record<number, "secondary" | "default" | "destructive"> = {
  1: "secondary",
  2: "secondary",
  3: "default",
  4: "destructive",
  5: "destructive",
};

/**
 * Severity × occurrence, banded on the same 15/8 cut as the HIRARC matrix.
 * Unscorable cases — no manhours recorded for the incident's month — show a
 * dash, not a zero: there is no denominator, which is not the same as no risk.
 */
function RiskCell({ row }: { row: IncidentRegister }) {
  if (row.riskScore == null || row.occurrenceScore == null) {
    return (
      <span
        className="text-muted-foreground"
        title="No safe manhours recorded for this incident's month, so occurrence cannot be rated."
      >
        —
      </span>
    );
  }
  const band = riskBandOf(row.riskScore);
  return (
    <Badge
      variant={
        band === "high" ? "destructive" : band === "medium" ? "default" : "secondary"
      }
      title={`Severity ${scoreOf(row)} × Occurrence ${row.occurrenceScore} = ${row.riskScore}`}
    >
      {row.riskScore}
    </Badge>
  );
}

export default function IncidentRegisterPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const [importOpen, setImportOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<IncidentRegister | null>(null);
  const [deleting, setDeleting] = useState<IncidentRegister | null>(null);
  const [deleteStep, setDeleteStep] = useState<1 | 2>(1);
  const [deleteReference, setDeleteReference] = useState("");
  // Matches the existing server canDeleteHseRecord policy.
  const canDelete = user?.status === "approved" && user.id > 0 &&
    (user.role === "hse_super_admin" || user.role === "super_admin");

  const { data: incidents, isLoading } = useQuery({
    queryKey: ["incident-register"],
    queryFn: listIncidents,
  });

  const {
    register,
    control,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: EMPTY_FORM,
  });

  /**
   * Location and project both come from the registers rather than free text.
   *
   * The Location Register (HSE Admin → Location Register) is the list of sites,
   * and the projects under it are the work those sites carry — the same source
   * the dashboard filters by. Typing them here is what produced four spellings
   * of one plant, and a typed site has no id to join the occurrence rate or the
   * dashboard filters on.
   */
  const { data: locations = [] } = useQuery({
    queryKey: ["hse-locations"],
    queryFn: listHseLocations,
  });

  const watchedLocationId = watch("locationId");

  const { data: siteProjects = [] } = useQuery({
    queryKey: ["hse-projects", watchedLocationId],
    queryFn: () => listHseProjects(Number(watchedLocationId)),
    enabled: watchedLocationId != null,
  });

  const locationOptions = useMemo(() => {
    const opts = locations
      .filter((l) => l.active !== 0)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map((l) => ({ value: l.name, label: l.name }));
    // A record filed before its site reached the register keeps its own value as
    // an option, marked for what it is. Without this the field reads as empty on
    // open, and a save meant for a typo elsewhere would look like it had cleared
    // the location.
    const current = editing?.location?.trim();
    if (current && !opts.some((o) => o.value === current)) {
      opts.unshift({ value: current, label: `${current} (not in the register)` });
    }
    return opts;
  }, [locations, editing]);

  const projectOptions = useMemo(() => {
    const opts = siteProjects
      .filter((p) => p.active !== 0)
      .map((p) => ({ value: p.name, label: p.name }));
    const current = editing?.projectName?.trim();
    if (current && !opts.some((o) => o.value === current)) {
      opts.unshift({ value: current, label: `${current} (not in the register)` });
    }
    return opts;
  }, [siteProjects, editing]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["incident-register"] });

  const createMutation = useMutation({
    mutationFn: (values: FormValues) => createIncident(values as any),
    onSuccess: () => {
      invalidate();
      setDialogOpen(false);
      toast({ title: "Incident recorded" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Failed to save",
        description: String(err),
        variant: "destructive",
      }),
  });

  const updateMutation = useMutation({
    mutationFn: (values: FormValues) =>
      updateIncident(editing!.id, values as any),
    onSuccess: () => {
      invalidate();
      setDialogOpen(false);
      toast({ title: "Incident updated" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Failed to update",
        description: String(err),
        variant: "destructive",
      }),
  });

  const closeMutation = useMutation({
    mutationFn: (r: IncidentRegister) =>
      updateIncident(r.id, { status: "closed" }),
    onSuccess: () => {
      invalidate();
      toast({ title: "Incident closed" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Failed to close",
        description: String(err),
        variant: "destructive",
      }),
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteIncident(deleting!.id, deleteReference),
    onSuccess: () => {
      setDeleting(null);
      setDeleteReference("");
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["hse-dashboard"] });
      toast({ title: "Incident deleted", description: "Removed from the active register and dashboard statistics." });
    },
    onError: (err: unknown) => {
      // A lost response can follow a successful commit. Reload authoritative data.
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["hse-dashboard"] });
      toast({ title: "Unable to delete incident", description: err instanceof Error ? err.message : "Server or network error. Refresh and try again.", variant: "destructive" });
    },
  });

  function cancelDelete() {
    if (deleteMutation.isPending) return;
    setDeleting(null);
    setDeleteReference("");
    setDeleteStep(1);
  }

  function openCreate() {
    setEditing(null);
    reset(EMPTY_FORM);
    setDialogOpen(true);
  }

  function openEdit(r: IncidentRegister) {
    setEditing(r);
    reset(toFormValues(r));
    setDialogOpen(true);
  }

  // ── Filters ──────────────────────────────────────────────────────────
  // Everything filters client-side off the one loaded list. The register is
  // a few hundred rows at most, so a round trip per filter change would buy
  // nothing, and the KPI cards below read the *filtered* set — filter to a
  // month and the counts are that month's, which is the whole point of them.
  const [search, setSearch] = useState("");
  const [monthFilter, setMonthFilter] = useState<string[]>([]);
  const [typeFilter, setTypeFilter] = useState<string[]>([]);
  const [severityFilter, setSeverityFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);

  const all = incidents ?? [];
  const months = Array.from(
    new Set(all.map((r) => r.incidentDate.slice(0, 7))),
  ).sort((a, b) => b.localeCompare(a));

  const needle = search.trim().toLowerCase();
  const filtered = all.filter((r) => {
    if (!matchesFilter(monthFilter, r.incidentDate.slice(0, 7)))
      return false;
    if (!matchesFilter(typeFilter, r.incidentType)) return false;
    if (!matchesFilter(severityFilter, String(scoreOf(r)))) return false;
    if (!matchesFilter(statusFilter, r.status)) return false;
    if (!needle) return true;
    return [
      r.referenceNo,
      r.projectName,
      r.location,
      r.description,
      r.personnelInvolved,
      r.activityPerformed,
      r.propertyInvolved,
      r.injuries,
      r.investigator,
    ]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(needle));
  });

  const filtersActive =
    needle !== "" ||
    monthFilter.length > 0 ||
    typeFilter.length > 0 ||
    severityFilter.length > 0 ||
    statusFilter.length > 0;

  function clearFilters() {
    setSearch("");
    setMonthFilter([]);
    setTypeFilter([]);
    setSeverityFilter([]);
    setStatusFilter([]);
  }

  const counts = {
    total: filtered.length,
    open: filtered.filter((r) => r.status === "open").length,
    closed: filtered.filter((r) => r.status === "closed").length,
    high: filtered.filter((r) => scoreOf(r) >= 4).length,
    injuries: filtered.filter((r) => (r.injuries ?? "").trim() !== "").length,
    nearMiss: filtered.filter((r) => r.incidentType === "near_miss").length,
  };

  function onSubmit(raw: FormValues) {
    const values = nullifyBlanks(raw);
    if (editing) updateMutation.mutate(values);
    else createMutation.mutate(values);
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2">
            <ShieldAlert className="h-5 w-5" /> Incident Register
          </h1>
          <p className="text-muted-foreground">
            General HSE case log — feeds the HSE General Indicator and Incident
            Reporting dashboards.
          </p>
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
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4 mr-1" /> Record incident
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>
                {editing ? "Edit incident" : "Record incident"}
              </DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="referenceNo">Reference no.</Label>
                  <Input
                    id="referenceNo"
                    placeholder="e.g. NM-2026-001"
                    {...register("referenceNo")}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="incidentDate">Date</Label>
                  <Input
                    id="incidentDate"
                    type="date"
                    {...register("incidentDate")}
                  />
                  {errors.incidentDate && (
                    <p className="text-xs text-destructive">
                      {errors.incidentDate.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Project</Label>
                  <Controller
                    control={control}
                    name="projectName"
                    render={({ field }) => (
                      <SearchableSelect
                        value={field.value ?? ""}
                        onChange={field.onChange}
                        options={projectOptions}
                        disabled={watchedLocationId == null}
                        placeholder={
                          watchedLocationId == null
                            ? "Choose a location first"
                            : "Select a project…"
                        }
                        searchPlaceholder="Search projects…"
                        emptyText="No project matches. Add it in HSE Admin → Location Register."
                      />
                    )}
                  />
                  {watchedLocationId != null && projectOptions.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      No active projects registered for this site yet.
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="incidentTime">Time</Label>
                  <Input
                    id="incidentTime"
                    placeholder="e.g. 0930"
                    {...register("incidentTime")}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Incident type</Label>
                  <Controller
                    control={control}
                    name="incidentType"
                    render={({ field }) => (
                      <Select
                        value={field.value}
                        onValueChange={field.onChange}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {INCIDENT_TYPES.map((t) => (
                            <SelectItem key={t} value={t}>
                              {INCIDENT_TYPE_LABELS[t]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Severity (1-5)</Label>
                  <Controller
                    control={control}
                    name="severityScore"
                    render={({ field }) => (
                      <Select
                        value={String(field.value)}
                        onValueChange={(v) => field.onChange(Number(v))}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {INCIDENT_SEVERITY_SCORES.map((n) => (
                            <SelectItem key={n} value={String(n)}>
                              {n} — {INCIDENT_SEVERITY_LABELS[n]} ({INCIDENT_SEVERITY_HELP[n]})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                  <p className="text-xs text-muted-foreground">
                    Occurrence is not entered — it is rated from the safe
                    manhours recorded for this incident's month.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Location</Label>
                  <Controller
                    control={control}
                    name="location"
                    render={({ field }) => (
                      <SearchableSelect
                        value={field.value ?? ""}
                        onChange={(name) => {
                          field.onChange(name);
                          // The name is what the register prints; the id is what
                          // the dashboard filters and the occurrence rate joins
                          // on. Both are set from one choice so they cannot
                          // disagree, and a value carried over from free text
                          // clears the id rather than keeping a stale link.
                          setValue(
                            "locationId",
                            locations.find((l) => l.name === name)?.id ?? null,
                            { shouldDirty: true },
                          );
                        }}
                        options={locationOptions}
                        placeholder="Select a location…"
                        searchPlaceholder="Search locations…"
                        emptyText="No location matches. Add it in HSE Admin → Location Register."
                      />
                    )}
                  />
                  {errors.location && (
                    <p className="text-xs text-destructive">
                      {errors.location.message}
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="investigator">Investigator</Label>
                  <Input id="investigator" {...register("investigator")} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="personnelInvolved">Personnel involved</Label>
                  <Input
                    id="personnelInvolved"
                    placeholder="Names, comma separated"
                    {...register("personnelInvolved")}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="activityPerformed">
                    Activity / task being performed
                  </Label>
                  <Input
                    id="activityPerformed"
                    {...register("activityPerformed")}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="description">Description</Label>
                <Textarea
                  id="description"
                  rows={3}
                  {...register("description")}
                />
                {errors.description && (
                  <p className="text-xs text-destructive">
                    {errors.description.message}
                  </p>
                )}
              </div>

              {/* Both are "if yes, please state" questions on the paper form —
                  left blank means no, so there is no separate yes/no toggle to
                  fall out of step with the text beside it. */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="propertyInvolved">
                    Property / equipment / tools / asset involved
                  </Label>
                  <Textarea
                    id="propertyInvolved"
                    rows={2}
                    placeholder="Leave blank if none"
                    {...register("propertyInvolved")}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="injuries">Any injuries? State where</Label>
                  <Textarea
                    id="injuries"
                    rows={2}
                    placeholder="Leave blank if none"
                    {...register("injuries")}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="immediateAction">Immediate action</Label>
                <Textarea
                  id="immediateAction"
                  rows={2}
                  {...register("immediateAction")}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="correctiveAction">Corrective action</Label>
                <Textarea
                  id="correctiveAction"
                  rows={2}
                  {...register("correctiveAction")}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="preventiveAction">Preventive action</Label>
                <Textarea
                  id="preventiveAction"
                  rows={2}
                  {...register("preventiveAction")}
                />
              </div>

              <div className="space-y-1.5">
                <Label>Status</Label>
                <Controller
                  control={control}
                  name="status"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="open">Open</SelectItem>
                        <SelectItem value="closed">Closed</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>

              <DialogFooter>
                <Button
                  type="submit"
                  disabled={
                    createMutation.isPending || updateMutation.isPending
                  }
                >
                  {editing ? "Save changes" : "Record incident"}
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
            placeholder="Search reference, project, people, description…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-[300px] pl-8"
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
          options={INCIDENT_TYPES.map((t) => ({
            value: t,
            label: INCIDENT_TYPE_LABELS[t],
          }))}
        />
        <MultiSelectFilter
          label="Severity"
          className="h-9"
          selected={severityFilter}
          onChange={setSeverityFilter}
          options={INCIDENT_SEVERITY_SCORES.map((n) => ({
            value: String(n),
            label: `${n} — ${INCIDENT_SEVERITY_LABELS[n]}`,
          }))}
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
          label="Total Incidents"
          value={counts.total}
          sub={filtersActive ? "Matching filters" : "All records"}
          accent="teal"
          icon={<ShieldAlert className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="High Severity"
          value={counts.high}
          sub="Severity"
          accent="red"
          icon={<Flame className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="With Injuries"
          value={counts.injuries}
          sub="Injury stated"
          accent="orange"
          icon={<HeartPulse className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Near Miss"
          value={counts.nearMiss}
          sub="Incident type"
          accent="amber"
          icon={<TriangleAlert className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Open"
          value={counts.open}
          sub="Case status"
          accent="blue"
          icon={<CircleDot className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Closed"
          value={counts.closed}
          sub="Case status"
          accent="green"
          icon={<CheckCircle2 className="w-3.5 h-3.5" />}
        />
      </KpiRow>

      <div className="border rounded-lg overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Reference</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Time</TableHead>
              <TableHead>Project Name</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Location</TableHead>
              <TableHead>Severity</TableHead>
              <TableHead>Occurrence</TableHead>
              <TableHead>Risk</TableHead>
              <TableHead>Personnel Involved</TableHead>
              <TableHead>Activity / Task</TableHead>
              <TableHead>Description</TableHead>
              <TableHead>Property Involved</TableHead>
              <TableHead>Injuries</TableHead>
              <TableHead>Immediate Action</TableHead>
              <TableHead>Corrective Action</TableHead>
              <TableHead>Preventive Action</TableHead>
              <TableHead>Investigator</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-24"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell
                  colSpan={20}
                  className="text-center text-muted-foreground py-8"
                >
                  Loading...
                </TableCell>
              </TableRow>
            )}
            {!isLoading && all.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={20}
                  className="text-center text-muted-foreground py-8"
                >
                  No incidents recorded yet.
                </TableCell>
              </TableRow>
            )}
            {!isLoading && all.length > 0 && filtered.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={20}
                  className="text-center text-muted-foreground py-8"
                >
                  No incidents match these filters.
                </TableCell>
              </TableRow>
            )}
            {filtered.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-nowrap">{r.referenceNo || "—"}</TableCell>
                <TableCell className="whitespace-nowrap">{r.incidentDate}</TableCell>
                <TableCell className="whitespace-nowrap">{r.incidentTime || "—"}</TableCell>
                <TableCell className="whitespace-nowrap">{r.projectName || "—"}</TableCell>
                <TableCell className="whitespace-nowrap">{INCIDENT_TYPE_LABELS[r.incidentType]}</TableCell>
                <TableCell>{r.location}</TableCell>
                <TableCell>
                  <Badge
                    variant={SEVERITY_BADGE[scoreOf(r)]}
                    title={INCIDENT_SEVERITY_HELP[scoreOf(r)]}
                  >
                    {scoreOf(r)} — {INCIDENT_SEVERITY_LABELS[scoreOf(r)]}
                  </Badge>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {r.occurrenceScore == null ? (
                    <span
                      className="text-muted-foreground"
                      title="No safe manhours recorded for this incident's month."
                    >
                      —
                    </span>
                  ) : (
                    <span
                      className="tabular-nums"
                      title={`${OCCURRENCE_BAND_LABELS[r.occurrenceScore]} — ${r.occurrenceCases} case(s) against ${Number(r.occurrenceManhours).toLocaleString()} manhours that month`}
                    >
                      {r.occurrenceScore}{" "}
                      <span className="text-muted-foreground">
                        ({r.occurrenceRate}/100k)
                      </span>
                    </span>
                  )}
                </TableCell>
                <TableCell>
                  <RiskCell row={r} />
                </TableCell>
                <TableCell className="max-w-[160px]">
                  <Clamped text={r.personnelInvolved} />
                </TableCell>
                <TableCell className="max-w-[180px]">
                  <Clamped text={r.activityPerformed} />
                </TableCell>
                <TableCell className="max-w-[240px]">
                  <Clamped text={r.description} />
                </TableCell>
                <TableCell className="max-w-[180px]">
                  <Clamped text={r.propertyInvolved} />
                </TableCell>
                <TableCell className="max-w-[180px]">
                  <Clamped text={r.injuries} />
                </TableCell>
                <TableCell className="max-w-[200px]">
                  <Clamped text={r.immediateAction} />
                </TableCell>
                <TableCell className="max-w-[200px]">
                  <Clamped text={r.correctiveAction} />
                </TableCell>
                <TableCell className="max-w-[200px]">
                  <Clamped text={r.preventiveAction} />
                </TableCell>
                <TableCell className="whitespace-nowrap">{r.investigator || "—"}</TableCell>
                <TableCell>
                  <Badge
                    variant={r.status === "open" ? "secondary" : "default"}
                    className="capitalize"
                  >
                    {r.status}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => openEdit(r)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    {canDelete && (
                      <Button size="icon" variant="ghost" className="text-destructive"
                        aria-label={`Delete incident ${r.referenceNo || r.id}`}
                        title="Delete incident"
                        onClick={() => { setDeleting(r); setDeleteStep(1); setDeleteReference(""); }}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {r.status === "open" && (
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => closeMutation.mutate(r)}
                        title="Close incident"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Dialog open={!!deleting} onOpenChange={(open) => { if (!open) cancelDelete(); }}>
        <DialogContent onEscapeKeyDown={(event) => { if (deleteMutation.isPending) event.preventDefault(); }}
          onInteractOutside={(event) => { if (deleteMutation.isPending) event.preventDefault(); }}>
          <DialogHeader>
            <DialogTitle>{deleteStep === 1 ? "Delete Incident Record?" : "Final Confirmation Required"}</DialogTitle>
            <DialogDescription>
              {deleteStep === 1
                ? "Are you sure you want to delete this incident record? Please review the incident information before proceeding."
                : "This action will remove the incident from the active register and associated dashboard statistics. Please verify the incident reference before confirming."}
            </DialogDescription>
          </DialogHeader>
          {deleting && <>
            <dl className="text-sm space-y-2">
              <div><dt className="font-medium">Incident reference</dt><dd>{deleting.referenceNo || "No reference assigned"}</dd></div>
              <div><dt className="font-medium">Incident date</dt><dd>{deleting.incidentDate}</dd></div>
              <div><dt className="font-medium">Incident type</dt><dd>{INCIDENT_TYPE_LABELS[deleting.incidentType]}</dd></div>
              {deleting.projectName && <div><dt className="font-medium">Project</dt><dd>{deleting.projectName}</dd></div>}
            </dl>
            {!deleting.referenceNo?.trim() && <p role="alert">Save an incident reference using Edit before deleting this record.</p>}
            {deleteStep === 2 && <div className="space-y-2">
              <Label htmlFor="delete-incident-reference">Type the exact incident reference number</Label>
              <Input id="delete-incident-reference" value={deleteReference} autoComplete="off" disabled={deleteMutation.isPending}
                onChange={(event) => setDeleteReference(event.target.value)} />
              {deleteReference && deleteReference !== deleting.referenceNo && <p role="alert" className="text-sm text-destructive">Incident reference does not match.</p>}
            </div>}
          </>}
          <DialogFooter>
            <Button variant="outline" onClick={cancelDelete} disabled={deleteMutation.isPending}>Cancel</Button>
            {deleteStep === 1
              ? <Button disabled={!deleting?.referenceNo?.trim()} onClick={() => setDeleteStep(2)}>Continue</Button>
              : <Button variant="destructive" disabled={!canDelete || deleteMutation.isPending || !deleting?.referenceNo?.trim() || deleteReference !== deleting.referenceNo}
                  onClick={() => deleteMutation.mutate()}>{deleteMutation.isPending ? "Deleting…" : "Delete Permanently"}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {canImportHse(user?.role) && (
        <HseImportDialog
          title="Import Incidents"
          description="Download the template, fill in one row per incident, then upload it here. Rows are created one by one, so a bad row is skipped and reported rather than failing the file."
          fileName="Incident_Register_Import_Template"
          columns={INCIDENT_IMPORT_COLUMNS}
          createRow={(v) => createIncident(v as any)}
          open={importOpen}
          onOpenChange={setImportOpen}
          onImported={() =>
            queryClient.invalidateQueries({ queryKey: ["incident-register"] })
          }
        />
      )}
    </div>
  );
}
