import { useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Pencil,
  Trash2,
  Megaphone,
  Search,
  X,
  CheckCircle2,
  CircleDot,
  Wallet,
  Users,
  FileClock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { KpiRow, KpiTile } from "@/components/report-ui";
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
import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/hooks/use-toast";
import {
  listAwarenessPrograms,
  createAwarenessProgram,
  updateAwarenessProgram,
  deleteAwarenessProgram,
  formatBudget,
  AWARENESS_DOCUMENT_STATUSES,
  AWARENESS_PROGRAM_STATUSES,
  type HseAwarenessProgram,
} from "@/lib/hse-awareness-api";

const formSchema = z.object({
  programDate: z.string().min(1, "Required"),
  programTime: z.string().optional().nullable(),
  location: z.string().optional().nullable(),
  subLocation: z.string().optional().nullable(),
  programTitle: z.string().min(1, "Required"),
  // Kept as strings in the form and converted on submit — a number input
  // left blank yields "", which z.coerce.number() would silently turn into 0.
  budgetValue: z.string().optional().nullable(),
  targetParticipants: z.string().optional().nullable(),
  pic: z.string().optional().nullable(),
  proposalStatus: z.string().min(1),
  closureReportStatus: z.string().min(1),
  programStatus: z.string().min(1),
  remark: z.string().optional().nullable(),
});
type FormValues = z.infer<typeof formSchema>;

const EMPTY_FORM: FormValues = {
  programDate: "",
  programTime: "",
  location: "",
  subLocation: "",
  programTitle: "",
  budgetValue: "",
  targetParticipants: "",
  pic: "",
  proposalStatus: "Pending",
  closureReportStatus: "Pending",
  programStatus: "Preparation",
  remark: "",
};

function toFormValues(p: HseAwarenessProgram): FormValues {
  return {
    programDate: p.programDate,
    programTime: p.programTime ?? "",
    location: p.location ?? "",
    subLocation: p.subLocation ?? "",
    programTitle: p.programTitle,
    budgetValue: p.budgetValue ?? "",
    targetParticipants:
      p.targetParticipants != null ? String(p.targetParticipants) : "",
    pic: p.pic ?? "",
    proposalStatus: p.proposalStatus,
    closureReportStatus: p.closureReportStatus,
    programStatus: p.programStatus,
    remark: p.remark ?? "",
  };
}

const PROGRAM_STATUS_STYLES: Record<string, string> = {
  Preparation: "bg-slate-500/15 text-slate-700",
  Ongoing: "bg-blue-500/15 text-blue-700",
  "Pending Proposal": "bg-amber-500/15 text-amber-700",
  "Pending Program Closure Report": "bg-orange-500/15 text-orange-700",
  Completed: "bg-emerald-500/15 text-emerald-700",
};

const DOC_STATUS_STYLES: Record<string, string> = {
  Pending: "bg-amber-500/15 text-amber-700",
  Submitted: "bg-blue-500/15 text-blue-700",
  Approved: "bg-emerald-500/15 text-emerald-700",
};

function StatusChip({ value, styles }: { value: string; styles: Record<string, string> }) {
  return (
    <span
      className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${styles[value] ?? "bg-muted text-muted-foreground"}`}
    >
      {value}
    </span>
  );
}

export default function HseAwarenessPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<HseAwarenessProgram | null>(null);

  const canDelete =
    user?.role === "super_admin" || user?.role === "hse_super_admin";

  const { data: programs, isLoading } = useQuery({
    queryKey: ["hse-awareness-programs"],
    queryFn: listAwarenessPrograms,
  });

  const { register, control, handleSubmit, reset, formState: { errors } } =
    useForm<FormValues>({
      resolver: zodResolver(formSchema),
      defaultValues: EMPTY_FORM,
    });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["hse-awareness-programs"] });

  // Blank numbers become null rather than 0 — "no budget recorded" and
  // "budgeted at zero" are different answers and the summary totals both.
  const toPayload = (v: FormValues) => ({
    ...v,
    programTime: v.programTime?.trim() || null,
    location: v.location?.trim() || null,
    subLocation: v.subLocation?.trim() || null,
    pic: v.pic?.trim() || null,
    remark: v.remark?.trim() || null,
    budgetValue: v.budgetValue?.trim() ? Number(v.budgetValue) : null,
    targetParticipants: v.targetParticipants?.trim()
      ? Number(v.targetParticipants)
      : null,
  });

  const createMutation = useMutation({
    mutationFn: (values: FormValues) => createAwarenessProgram(toPayload(values) as any),
    onSuccess: () => { invalidate(); setDialogOpen(false); toast({ title: "Program recorded" }); },
    onError: (err: unknown) => toast({ title: "Failed to save", description: String(err), variant: "destructive" }),
  });
  const updateMutation = useMutation({
    mutationFn: (values: FormValues) => updateAwarenessProgram(editing!.id, toPayload(values) as any),
    onSuccess: () => { invalidate(); setDialogOpen(false); toast({ title: "Program updated" }); },
    onError: (err: unknown) => toast({ title: "Failed to update", description: String(err), variant: "destructive" }),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteAwarenessProgram(id),
    onSuccess: () => { invalidate(); toast({ title: "Program removed" }); },
    onError: (err: unknown) => toast({ title: "Failed to remove", description: String(err), variant: "destructive" }),
  });

  function openCreate() {
    setEditing(null);
    reset(EMPTY_FORM);
    setDialogOpen(true);
  }
  function openEdit(p: HseAwarenessProgram) {
    setEditing(p);
    reset(toFormValues(p));
    setDialogOpen(true);
  }
  function onSubmit(values: FormValues) {
    if (editing) updateMutation.mutate(values);
    else createMutation.mutate(values);
  }

  // ── Filters ──────────────────────────────────────────────────────────
  const [search, setSearch] = useState("");
  const [monthFilter, setMonthFilter] = useState("__all__");
  const [statusFilter, setStatusFilter] = useState("__all__");
  const [proposalFilter, setProposalFilter] = useState("__all__");
  const [closureFilter, setClosureFilter] = useState("__all__");
  const [picFilter, setPicFilter] = useState("__all__");

  const all = programs ?? [];
  const months = Array.from(
    new Set(all.map((p) => p.programDate.slice(0, 7))),
  ).sort((a, b) => b.localeCompare(a));
  const pics = Array.from(
    new Set(all.map((p) => p.pic).filter((p): p is string => !!p?.trim())),
  ).sort();

  const needle = search.trim().toLowerCase();
  const filtered = all.filter((p) => {
    if (monthFilter !== "__all__" && !p.programDate.startsWith(monthFilter)) return false;
    if (statusFilter !== "__all__" && p.programStatus !== statusFilter) return false;
    if (proposalFilter !== "__all__" && p.proposalStatus !== proposalFilter) return false;
    if (closureFilter !== "__all__" && p.closureReportStatus !== closureFilter) return false;
    if (picFilter !== "__all__" && p.pic !== picFilter) return false;
    if (!needle) return true;
    return [p.programTitle, p.location, p.subLocation, p.pic, p.remark]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(needle));
  });

  const filtersActive =
    needle !== "" ||
    monthFilter !== "__all__" ||
    statusFilter !== "__all__" ||
    proposalFilter !== "__all__" ||
    closureFilter !== "__all__" ||
    picFilter !== "__all__";

  function clearFilters() {
    setSearch("");
    setMonthFilter("__all__");
    setStatusFilter("__all__");
    setProposalFilter("__all__");
    setClosureFilter("__all__");
    setPicFilter("__all__");
  }

  const counts = {
    total: filtered.length,
    ongoing: filtered.filter((p) => p.programStatus === "Ongoing").length,
    completed: filtered.filter((p) => p.programStatus === "Completed").length,
    // Either document still outstanding — the two things that hold a program
    // open regardless of whether the event itself has run.
    pendingDocs: filtered.filter(
      (p) => p.proposalStatus !== "Approved" || p.closureReportStatus !== "Approved",
    ).length,
    budget: filtered.reduce((sum, p) => sum + Number(p.budgetValue ?? 0), 0),
    participants: filtered.reduce((sum, p) => sum + (p.targetParticipants ?? 0), 0),
  };

  return (
    <div className="p-6 space-y-5 max-w-[1700px] mx-auto">
      <div className="flex items-center gap-2.5 flex-wrap">
        <Megaphone className="w-5 h-5 text-primary" />
        <h1 className="font-display text-[22px] font-bold uppercase tracking-[0.16em] leading-none">
          HSE Awareness Program Summary
        </h1>
        <span className="text-[11px] text-muted-foreground">
          Campaigns and briefings, tracked from proposal through to closure report.
        </span>
        <div className="ml-auto">
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button onClick={openCreate}><Plus className="h-4 w-4 mr-1" /> Add program</Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{editing ? "Edit program" : "Add program"}</DialogTitle>
              </DialogHeader>
              <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 py-2">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="programDate">Date</Label>
                    <Input id="programDate" type="date" {...register("programDate")} />
                    {errors.programDate && <p className="text-xs text-destructive">{errors.programDate.message}</p>}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="programTime">Time</Label>
                    <Input id="programTime" placeholder="e.g. 0800 – 1200" {...register("programTime")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="location">Location</Label>
                    <Input id="location" placeholder="e.g. PCMSB Plant 1" {...register("location")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="subLocation">Sub location</Label>
                    <Input id="subLocation" placeholder="e.g. Workshop" {...register("subLocation")} />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="programTitle">Program title</Label>
                  <Input id="programTitle" {...register("programTitle")} />
                  {errors.programTitle && <p className="text-xs text-destructive">{errors.programTitle.message}</p>}
                </div>

                <div className="grid grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="budgetValue">Budget value (RM)</Label>
                    <Input id="budgetValue" type="number" step="0.01" min="0" {...register("budgetValue")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="targetParticipants">Target participants</Label>
                    <Input id="targetParticipants" type="number" min="0" {...register("targetParticipants")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pic">PIC</Label>
                    <Input id="pic" {...register("pic")} />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <Label>Proposal status</Label>
                    <Controller control={control} name="proposalStatus" render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {AWARENESS_DOCUMENT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    )} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Closure report status</Label>
                    <Controller control={control} name="closureReportStatus" render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {AWARENESS_DOCUMENT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    )} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Program status</Label>
                    <Controller control={control} name="programStatus" render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {AWARENESS_PROGRAM_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    )} />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="remark">Remark</Label>
                  <Textarea id="remark" rows={2} {...register("remark")} />
                </div>

                <DialogFooter>
                  <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending}>
                    {editing ? "Save changes" : "Add program"}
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
            placeholder="Search title, location, PIC…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-[260px] pl-8"
          />
        </div>
        <Select value={monthFilter} onValueChange={setMonthFilter}>
          <SelectTrigger className="h-9 w-[140px]"><SelectValue placeholder="Month" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All months</SelectItem>
            {months.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="h-9 w-[230px]"><SelectValue placeholder="Program status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All program statuses</SelectItem>
            {AWARENESS_PROGRAM_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={proposalFilter} onValueChange={setProposalFilter}>
          <SelectTrigger className="h-9 w-[160px]"><SelectValue placeholder="Proposal" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">Any proposal</SelectItem>
            {AWARENESS_DOCUMENT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={closureFilter} onValueChange={setClosureFilter}>
          <SelectTrigger className="h-9 w-[180px]"><SelectValue placeholder="Closure report" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">Any closure report</SelectItem>
            {AWARENESS_DOCUMENT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={picFilter} onValueChange={setPicFilter}>
          <SelectTrigger className="h-9 w-[150px]"><SelectValue placeholder="PIC" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All PICs</SelectItem>
            {pics.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
          </SelectContent>
        </Select>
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
          label="Total Programs"
          value={counts.total}
          sub={filtersActive ? "Matching filters" : "All records"}
          accent="teal"
          icon={<Megaphone className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Ongoing"
          value={counts.ongoing}
          sub="Program status"
          accent="blue"
          icon={<CircleDot className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Completed"
          value={counts.completed}
          sub="Program status"
          accent="green"
          icon={<CheckCircle2 className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Pending Documents"
          value={counts.pendingDocs}
          sub="Proposal or closure not approved"
          accent="amber"
          icon={<FileClock className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Total Budget"
          value={`RM ${counts.budget.toLocaleString("en-MY", { maximumFractionDigits: 0 })}`}
          sub="Across the filtered set"
          accent="purple"
          icon={<Wallet className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Target Participants"
          value={counts.participants.toLocaleString()}
          sub="Across the filtered set"
          accent="orange"
          icon={<Users className="w-3.5 h-3.5" />}
        />
      </KpiRow>

      <div className="border rounded-lg overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Time</TableHead>
              <TableHead>Program title</TableHead>
              <TableHead>Location</TableHead>
              <TableHead>Sub location</TableHead>
              <TableHead className="text-right">Budget</TableHead>
              <TableHead className="text-right">Target pax</TableHead>
              <TableHead>PIC</TableHead>
              <TableHead>Proposal</TableHead>
              <TableHead>Closure report</TableHead>
              <TableHead>Program status</TableHead>
              <TableHead>Remark</TableHead>
              <TableHead className="w-20"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow><TableCell colSpan={13} className="text-center text-muted-foreground py-8">Loading...</TableCell></TableRow>
            )}
            {!isLoading && all.length === 0 && (
              <TableRow><TableCell colSpan={13} className="text-center text-muted-foreground py-8">No programs recorded yet.</TableCell></TableRow>
            )}
            {!isLoading && all.length > 0 && filtered.length === 0 && (
              <TableRow><TableCell colSpan={13} className="text-center text-muted-foreground py-8">No programs match these filters.</TableCell></TableRow>
            )}
            {filtered.map((p) => (
              <TableRow key={p.id}>
                <TableCell className="whitespace-nowrap">{p.programDate}</TableCell>
                <TableCell className="whitespace-nowrap">{p.programTime || "—"}</TableCell>
                <TableCell className="font-medium">{p.programTitle}</TableCell>
                <TableCell>{p.location || "—"}</TableCell>
                <TableCell>{p.subLocation || "—"}</TableCell>
                <TableCell className="text-right tabular-nums whitespace-nowrap">{formatBudget(p.budgetValue)}</TableCell>
                <TableCell className="text-right tabular-nums">{p.targetParticipants ?? "—"}</TableCell>
                <TableCell className="whitespace-nowrap">{p.pic || "—"}</TableCell>
                <TableCell><StatusChip value={p.proposalStatus} styles={DOC_STATUS_STYLES} /></TableCell>
                <TableCell><StatusChip value={p.closureReportStatus} styles={DOC_STATUS_STYLES} /></TableCell>
                <TableCell><StatusChip value={p.programStatus} styles={PROGRAM_STATUS_STYLES} /></TableCell>
                <TableCell className="max-w-[200px]">
                  {p.remark ? <span className="line-clamp-2" title={p.remark}>{p.remark}</span> : "—"}
                </TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    <Button size="icon" variant="ghost" onClick={() => openEdit(p)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    {canDelete && (
                      <Button size="icon" variant="ghost" onClick={() => deleteMutation.mutate(p.id)} title="Remove program">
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

      <p className="text-[10px] text-muted-foreground">
        Proposal and closure report track their own paperwork; program status is
        where the program itself stands. A program planned on the Monthly
        Activity Schedule as an HSE Awareness Program links through to here.
      </p>
      <Badge variant="outline" className="text-[10px]">
        {counts.total} program{counts.total === 1 ? "" : "s"} shown
      </Badge>
    </div>
  );
}
