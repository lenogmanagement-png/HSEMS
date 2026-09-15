import { useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Pencil,
  ListPlus,
  Scale,
  Upload,
  Search,
  X,
  CheckCircle2,
  CircleDot,
  ThumbsUp,
  ThumbsDown,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { KpiRow, KpiTile } from "@/components/report-ui";
import { useAuth } from "@/components/auth-provider";
import { HseImportDialog } from "@/components/hse-import-dialog";
import { BOC_IMPORT_COLUMNS, canImportHse } from "@/lib/hse-import-columns";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  MultiSelectFilter,
  matchesFilter,
} from "@/components/multi-select-filter";
import {
  listBocReports,
  createBocReport,
  updateBocReport,
  closeBocCase,
  createActionItemFromBoc,
  BOC_CATEGORIES,
  BOC_RATES,
  type BocReport,
} from "@/lib/boc-api";

const formSchema = z.object({
  bocDate: z.string().min(1, "Required"),
  workerName: z.string().min(1, "Required"),
  workerIc: z.string().min(1, "Required"),
  area: z.string().min(1, "Required"),
  unit: z.string().min(1, "Required"),
  location: z.string().min(1, "Required"),
  bocTime: z.string().min(1, "Required"),
  behaviour: z.enum(["desired", "undesired"]),
  category: z.enum(BOC_CATEGORIES),
  rate: z.enum(BOC_RATES),
  findings: z.string().optional().nullable(),
  action: z.string().optional().nullable(),
});
type FormValues = z.infer<typeof formSchema>;

const EMPTY_FORM: FormValues = {
  bocDate: "", workerName: "", workerIc: "", area: "", unit: "", location: "",
  bocTime: "", behaviour: "undesired", category: "General HSE", rate: "Low",
  findings: "", action: "",
};

const actionItemSchema = z.object({
  correctiveAction: z.string().min(1, "Required"),
  correctiveActionDueDate: z.string().min(1, "Required"),
  preventiveAction: z.string().optional(),
  preventiveActionDueDate: z.string().optional(),
});
type ActionItemValues = z.infer<typeof actionItemSchema>;

export default function BocPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const [importOpen, setImportOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<BocReport | null>(null);
  const [actionItemFor, setActionItemFor] = useState<BocReport | null>(null);

  const { data: reports, isLoading } = useQuery({ queryKey: ["boc-reports"], queryFn: listBocReports });

  const { register, control, handleSubmit, reset, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: EMPTY_FORM,
  });

  const actionItemForm = useForm<ActionItemValues>({
    resolver: zodResolver(actionItemSchema),
    defaultValues: { correctiveAction: "", correctiveActionDueDate: "", preventiveAction: "", preventiveActionDueDate: "" },
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["boc-reports"] });

  // Blank optional text reaches the API as null, never "" or undefined.
  const toPayload = (v: FormValues) => ({
    ...v,
    findings: v.findings?.trim() || null,
    action: v.action?.trim() || null,
  });

  const createMutation = useMutation({
    mutationFn: (values: FormValues) => createBocReport(toPayload(values)),
    onSuccess: () => { invalidate(); setDialogOpen(false); toast({ title: "BOC recorded" }); },
    onError: (err: unknown) => toast({ title: "Failed to save", description: String(err), variant: "destructive" }),
  });
  const updateMutation = useMutation({
    mutationFn: (values: FormValues) => updateBocReport(editing!.id, toPayload(values)),
    onSuccess: () => { invalidate(); setDialogOpen(false); toast({ title: "BOC updated" }); },
    onError: (err: unknown) => toast({ title: "Failed to update", description: String(err), variant: "destructive" }),
  });
  const createActionItemMutation = useMutation({
    mutationFn: (values: ActionItemValues) => createActionItemFromBoc(actionItemFor!.id, values),
    onSuccess: () => { invalidate(); setActionItemFor(null); queryClient.invalidateQueries({ queryKey: ["open-action-items"] }); toast({ title: "Open Action Item created" }); },
    onError: (err: unknown) => toast({ title: "Failed to create action item", description: String(err), variant: "destructive" }),
  });

  function openCreate() {
    setEditing(null);
    reset(EMPTY_FORM);
    setDialogOpen(true);
  }
  function openEdit(r: BocReport) {
    setEditing(r);
    reset({
      ...r,
      rate: r.rate ?? "Low",
      findings: r.findings ?? "",
      action: r.action ?? "",
    });
    setDialogOpen(true);
  }
  function onSubmit(values: FormValues) {
    if (editing) updateMutation.mutate(values);
    else createMutation.mutate(values);
  }

  const closeMutation = useMutation({
    mutationFn: (r: BocReport) => closeBocCase(r.id),
    onSuccess: () => { invalidate(); toast({ title: "BOC case closed" }); },
    onError: (err: unknown) => toast({ title: "Failed to close", description: String(err), variant: "destructive" }),
  });

  // ── Filters ──────────────────────────────────────────────────────────
  const [search, setSearch] = useState("");
  const [monthFilter, setMonthFilter] = useState<string[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<string[]>([]);
  const [rateFilter, setRateFilter] = useState<string[]>([]);
  const [behaviourFilter, setBehaviourFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);

  const all = reports ?? [];
  const months = Array.from(new Set(all.map((r) => r.bocDate.slice(0, 7)))).sort(
    (a, b) => b.localeCompare(a),
  );
  // Records written before the case status defaulted to "open" have none;
  // a BOC without a status has not been resolved, so it counts as open.
  const caseOf = (r: BocReport) => r.caseStatus ?? "open";

  const needle = search.trim().toLowerCase();
  const filtered = all.filter((r) => {
    if (!matchesFilter(monthFilter, r.bocDate.slice(0, 7))) return false;
    if (!matchesFilter(categoryFilter, r.category)) return false;
    if (!matchesFilter(rateFilter, r.rate)) return false;
    if (!matchesFilter(behaviourFilter, r.behaviour)) return false;
    if (!matchesFilter(statusFilter, caseOf(r))) return false;
    if (!needle) return true;
    return [r.workerName, r.workerIc, r.location, r.area, r.unit, r.findings, r.action]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(needle));
  });

  const filtersActive =
    needle !== "" ||
    monthFilter.length > 0 ||
    categoryFilter.length > 0 ||
    rateFilter.length > 0 ||
    behaviourFilter.length > 0 ||
    statusFilter.length > 0;

  function clearFilters() {
    setSearch("");
    setMonthFilter([]);
    setCategoryFilter([]);
    setRateFilter([]);
    setBehaviourFilter([]);
    setStatusFilter([]);
  }

  const counts = {
    total: filtered.length,
    undesired: filtered.filter((r) => r.behaviour === "undesired").length,
    desired: filtered.filter((r) => r.behaviour === "desired").length,
    major: filtered.filter((r) => r.rate === "Major").length,
    open: filtered.filter((r) => caseOf(r) === "open").length,
    closed: filtered.filter((r) => caseOf(r) === "closed").length,
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2"><Scale className="h-5 w-5" /> BOC Record</h1>
          <p className="text-muted-foreground">Client issued Balance of Consequence submissions.</p>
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
            <Button onClick={openCreate}><Plus className="h-4 w-4 mr-1" /> Record BOC</Button>
          </DialogTrigger>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader><DialogTitle>{editing ? "Edit BOC record" : "Record BOC"}</DialogTitle></DialogHeader>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5"><Label htmlFor="bocDate">Date of BOC</Label><Input id="bocDate" type="date" {...register("bocDate")} />{errors.bocDate && <p className="text-xs text-destructive">{errors.bocDate.message}</p>}</div>
                <div className="space-y-1.5"><Label htmlFor="bocTime">Time BOC</Label><Input id="bocTime" type="time" {...register("bocTime")} />{errors.bocTime && <p className="text-xs text-destructive">{errors.bocTime.message}</p>}</div>
                <div className="space-y-1.5"><Label htmlFor="workerName">Name of BOC's worker</Label><Input id="workerName" {...register("workerName")} />{errors.workerName && <p className="text-xs text-destructive">{errors.workerName.message}</p>}</div>
                <div className="space-y-1.5"><Label htmlFor="workerIc">IC number</Label><Input id="workerIc" {...register("workerIc")} />{errors.workerIc && <p className="text-xs text-destructive">{errors.workerIc.message}</p>}</div>
                <div className="space-y-1.5"><Label htmlFor="area">Area</Label><Input id="area" {...register("area")} />{errors.area && <p className="text-xs text-destructive">{errors.area.message}</p>}</div>
                <div className="space-y-1.5"><Label htmlFor="unit">Unit</Label><Input id="unit" {...register("unit")} />{errors.unit && <p className="text-xs text-destructive">{errors.unit.message}</p>}</div>
                <div className="space-y-1.5 col-span-2"><Label htmlFor="location">Location</Label><Input id="location" {...register("location")} />{errors.location && <p className="text-xs text-destructive">{errors.location.message}</p>}</div>
                <div className="space-y-1.5">
                  <Label>Behaviour</Label>
                  <Controller control={control} name="behaviour" render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="desired">Desired</SelectItem><SelectItem value="undesired">Undesired</SelectItem></SelectContent>
                    </Select>
                  )} />
                </div>
                <div className="space-y-1.5">
                  <Label>Category</Label>
                  <Controller control={control} name="category" render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{BOC_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                    </Select>
                  )} />
                </div>
                <div className="space-y-1.5">
                  <Label>Rate</Label>
                  <Controller control={control} name="rate" render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{BOC_RATES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                    </Select>
                  )} />
                </div>
                <div className="space-y-1.5 col-span-2">
                  <Label htmlFor="findings">Findings</Label>
                  <Textarea id="findings" rows={2} {...register("findings")} />
                </div>
                <div className="space-y-1.5 col-span-2">
                  <Label htmlFor="action">Action (PCM to worker / personnel)</Label>
                  <Textarea id="action" rows={2} {...register("action")} />
                </div>
              </div>
              <DialogFooter>
                <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending}>{editing ? "Save changes" : "Record BOC"}</Button>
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
            placeholder="Search worker, location, findings…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-[260px] pl-8"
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
          label="Category"
          className="h-9"
          selected={categoryFilter}
          onChange={setCategoryFilter}
          options={BOC_CATEGORIES.map((c) => ({ value: c, label: c }))}
        />
        <MultiSelectFilter
          label="Rate"
          className="h-9"
          selected={rateFilter}
          onChange={setRateFilter}
          options={BOC_RATES.map((r) => ({ value: r, label: r }))}
        />
        <MultiSelectFilter
          label="Behaviour"
          className="h-9"
          selected={behaviourFilter}
          onChange={setBehaviourFilter}
          options={[
            { value: "desired", label: "Desired" },
            { value: "undesired", label: "Undesired" },
          ]}
        />
        <MultiSelectFilter
          label="Case"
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
          label="Total BOC"
          value={counts.total}
          sub={filtersActive ? "Matching filters" : "All records"}
          accent="teal"
          icon={<Scale className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Undesired"
          value={counts.undesired}
          sub="Behaviour"
          accent="red"
          icon={<ThumbsDown className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Desired"
          value={counts.desired}
          sub="Behaviour"
          accent="green"
          icon={<ThumbsUp className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Major Rate"
          value={counts.major}
          sub="Rate"
          accent="orange"
          icon={<AlertTriangle className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Open"
          value={counts.open}
          sub="Case status"
          accent="amber"
          icon={<CircleDot className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Closed"
          value={counts.closed}
          sub="Case status"
          accent="blue"
          icon={<CheckCircle2 className="w-3.5 h-3.5" />}
        />
      </KpiRow>

      <div className="border rounded-lg overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Time</TableHead>
              <TableHead>Worker</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Rate</TableHead>
              <TableHead>Behaviour</TableHead>
              <TableHead>Location</TableHead>
              <TableHead>Findings</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Case</TableHead>
              <TableHead className="w-28"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && <TableRow><TableCell colSpan={11} className="text-center text-muted-foreground py-8">Loading...</TableCell></TableRow>}
            {!isLoading && all.length === 0 && (
              <TableRow><TableCell colSpan={11} className="text-center text-muted-foreground py-8">No BOC records yet.</TableCell></TableRow>
            )}
            {!isLoading && all.length > 0 && filtered.length === 0 && (
              <TableRow><TableCell colSpan={11} className="text-center text-muted-foreground py-8">No BOC records match these filters.</TableCell></TableRow>
            )}
            {filtered.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-nowrap">{r.bocDate}</TableCell>
                <TableCell className="whitespace-nowrap">{r.bocTime}</TableCell>
                <TableCell className="whitespace-nowrap">{r.workerName}</TableCell>
                <TableCell className="whitespace-nowrap">{r.category}</TableCell>
                <TableCell>{r.rate || "—"}</TableCell>
                <TableCell>
                  <Badge variant={r.behaviour === "undesired" ? "destructive" : "default"} className="capitalize">{r.behaviour}</Badge>
                </TableCell>
                <TableCell>{r.location}</TableCell>
                <TableCell className="max-w-[220px]">
                  {r.findings ? <span className="line-clamp-2" title={r.findings}>{r.findings}</span> : "—"}
                </TableCell>
                <TableCell className="max-w-[220px]">
                  {r.action ? <span className="line-clamp-2" title={r.action}>{r.action}</span> : "—"}
                </TableCell>
                <TableCell>
                  <Badge variant={caseOf(r) === "open" ? "secondary" : "default"} className="capitalize">{caseOf(r)}</Badge>
                </TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    <Button size="icon" variant="ghost" onClick={() => openEdit(r)}><Pencil className="h-3.5 w-3.5" /></Button>
                    <Button size="icon" variant="ghost" title="Create Open Action Item" onClick={() => { setActionItemFor(r); actionItemForm.reset(); }}>
                      <ListPlus className="h-3.5 w-3.5" />
                    </Button>
                    {caseOf(r) === "open" && (
                      <Button size="icon" variant="ghost" title="Close case" onClick={() => closeMutation.mutate(r)}>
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

      <Dialog open={!!actionItemFor} onOpenChange={(open) => !open && setActionItemFor(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create Open Action Item</DialogTitle></DialogHeader>
          <form onSubmit={actionItemForm.handleSubmit((v) => createActionItemMutation.mutate(v))} className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label>Corrective action</Label>
              <Textarea rows={2} {...actionItemForm.register("correctiveAction")} />
              {actionItemForm.formState.errors.correctiveAction && <p className="text-xs text-destructive">{actionItemForm.formState.errors.correctiveAction.message}</p>}
            </div>
            <div className="space-y-1.5">
              <Label>Corrective action due date</Label>
              <Input type="date" {...actionItemForm.register("correctiveActionDueDate")} />
              {actionItemForm.formState.errors.correctiveActionDueDate && <p className="text-xs text-destructive">{actionItemForm.formState.errors.correctiveActionDueDate.message}</p>}
            </div>
            <div className="space-y-1.5">
              <Label>Preventive action (optional)</Label>
              <Textarea rows={2} {...actionItemForm.register("preventiveAction")} />
            </div>
            <div className="space-y-1.5">
              <Label>Preventive action due date (optional)</Label>
              <Input type="date" {...actionItemForm.register("preventiveActionDueDate")} />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={createActionItemMutation.isPending}>Create</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {canImportHse(user?.role) && (
        <HseImportDialog
          title="Import BOC Records"
          description="Download the template, fill in one row per observation, then upload it here. Rows are created one by one, so a bad row is skipped and reported rather than failing the file."
          fileName="BOC_Record_Import_Template"
          columns={BOC_IMPORT_COLUMNS}
          createRow={(v) => createBocReport(v as any)}
          open={importOpen}
          onOpenChange={setImportOpen}
          onImported={() =>
            queryClient.invalidateQueries({ queryKey: ["boc-reports"] })
          }
        />
      )}
    </div>
  );
}
