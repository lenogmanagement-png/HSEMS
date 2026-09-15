import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, FolderKanban, Search, X, Lock } from "lucide-react";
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
  listExternalProjects,
  createExternalProject,
  updateExternalProject,
  deleteExternalProject,
  isExternalProjectActive,
  externalProjectValue,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  type ExternalProject,
} from "@/lib/hse-external-projects-api";

/**
 * External Project Register.
 *
 * HSE works on jobs that Contract Management has no record of — HQ and shared
 * facilities, and client projects run outside Operation's contracts. Manhours
 * and plant entries still have to be reported against them, so HSE needs its
 * own list of projects that behaves like the contract list: registered here,
 * then offered wherever the module asks "which contract?".
 *
 * Registering and editing is restricted to HSE super admins (mirrored by
 * `mayEditRegister` on the server). Everyone holding the module reads it,
 * because the two screens that consume it are unusable without it.
 */

// Every field the user listed is required. A register entry stands in for a
// contract, and one with no client or no term cannot: it would show up on the
// Safe Manhours grid with no way to tell whose work it is or when it ran.
const formSchema = z.object({
  name: z.string().trim().min(1, "Project description is required"),
  plant: z.string().trim().min(1, "Plant is required"),
  client: z.string().trim().min(1, "Client is required"),
  projectReference: z.string().trim().min(1, "Project reference is required"),
  contractStartDate: z.string().trim().min(1, "Contract start date is required"),
  contractEndDate: z.string().trim().min(1, "Contract end date is required"),
  projectStatus: z.enum(PROJECT_STATUSES),
  remark: z.string().optional(),
});

type FormValues = z.infer<typeof formSchema>;

const EMPTY_FORM: FormValues = {
  name: "",
  plant: "",
  client: "",
  projectReference: "",
  contractStartDate: "",
  contractEndDate: "",
  projectStatus: "ongoing",
  remark: "",
};

function toFormValues(p: ExternalProject): FormValues {
  return {
    name: p.name ?? "",
    plant: p.plant ?? "",
    client: p.client ?? "",
    projectReference: p.projectReference ?? "",
    contractStartDate: p.contractStartDate ?? "",
    contractEndDate: p.contractEndDate ?? "",
    projectStatus: p.projectStatus,
    remark: p.remark ?? "",
  };
}

export default function HseExternalProjectsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ExternalProject | null>(null);
  const [search, setSearch] = useState("");

  // Same pair of roles the server's gate accepts. The controls are hidden
  // rather than disabled for everyone else, as elsewhere in HSE.
  const canEdit =
    user?.role === "super_admin" || user?.role === "hse_super_admin";

  const { data: projects, isLoading } = useQuery({
    queryKey: ["hse-external-projects"],
    queryFn: listExternalProjects,
  });

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: EMPTY_FORM,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["hse-external-projects"] });
    // The two screens that read the register through their own queries.
    queryClient.invalidateQueries({ queryKey: ["safe-manhours-projects"] });
    queryClient.invalidateQueries({ queryKey: ["hse-manpower-contract-options"] });
  };

  const toPayload = (v: FormValues) => ({
    ...v,
    remark: v.remark?.trim() || null,
  });

  const createMutation = useMutation({
    mutationFn: (values: FormValues) => createExternalProject(toPayload(values)),
    onSuccess: () => {
      invalidate();
      setDialogOpen(false);
      toast({ title: "Project registered" });
    },
    onError: (err: unknown) =>
      toast({ title: "Failed to register", description: String(err), variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: (values: FormValues) =>
      updateExternalProject(editing!.id, toPayload(values)),
    onSuccess: () => {
      invalidate();
      setDialogOpen(false);
      toast({ title: "Project updated" });
    },
    onError: (err: unknown) =>
      toast({ title: "Failed to update", description: String(err), variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteExternalProject(id),
    onSuccess: () => {
      invalidate();
      toast({ title: "Project removed" });
    },
    // The server refuses with 409 while manhours are recorded against the
    // project, and says so — surface its reason rather than a generic failure.
    onError: (err: unknown) =>
      toast({
        title: "Failed to remove",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  function openCreate() {
    setEditing(null);
    reset(EMPTY_FORM);
    setDialogOpen(true);
  }

  function openEdit(p: ExternalProject) {
    setEditing(p);
    reset(toFormValues(p));
    setDialogOpen(true);
  }

  function onSubmit(values: FormValues) {
    if (editing) updateMutation.mutate(values);
    else createMutation.mutate(values);
  }

  const all = projects ?? [];
  const needle = search.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      all.filter((p) =>
        !needle
          ? true
          : [p.name, p.projectReference, p.plant, p.client, p.remark]
              .filter(Boolean)
              .some((v) => String(v).toLowerCase().includes(needle)),
      ),
    [all, needle],
  );

  const counts = {
    total: all.length,
    active: all.filter(isExternalProjectActive).length,
    ended: all.filter((p) => !isExternalProjectActive(p)).length,
  };

  const status = watch("projectStatus");

  return (
    <div className="p-6 space-y-5 max-w-[1700px] mx-auto">
      <div className="flex items-center gap-2.5 flex-wrap">
        <FolderKanban className="w-5 h-5 text-primary" />
        <h1 className="font-display text-[22px] font-bold uppercase tracking-[0.16em] leading-none">
          External Project Register
        </h1>
        <span className="text-[11px] text-muted-foreground">
          Projects with no Contract Management record. Registered here, they act
          as contracts across HSE — Safe Manhours and Manpower Entry Monitoring
          both list them alongside the contracts.
        </span>
        <div className="ml-auto">
          {canEdit ? (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4 mr-1" /> Register project
            </Button>
          ) : (
            <Badge variant="outline" className="gap-1.5 text-[10px]">
              <Lock className="h-3 w-3" /> HSE super admins register projects
            </Badge>
          )}
        </div>
      </div>

      <KpiRow cols={3}>
        <KpiTile label="Registered" value={String(counts.total)} />
        <KpiTile label="Running" value={String(counts.active)} accent="teal" />
        <KpiTile label="Ended or stopped" value={String(counts.ended)} accent="orange" />
      </KpiRow>

      <label className="flex flex-col gap-1 max-w-sm">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Search
        </span>
        <span className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Description, reference, plant or client…"
            className="h-8 pl-8 text-xs"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              title="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </span>
      </label>

      <div className="border rounded-md overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-[240px]">Project Description</TableHead>
              <TableHead>Project Reference</TableHead>
              <TableHead>Plant</TableHead>
              <TableHead>Client</TableHead>
              <TableHead>Contract Start</TableHead>
              <TableHead>Contract End</TableHead>
              <TableHead>Status</TableHead>
              {canEdit && <TableHead className="w-24 text-right">Actions</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={canEdit ? 8 : 7} className="text-center text-sm text-muted-foreground py-8">
                  Loading…
                </TableCell>
              </TableRow>
            ) : filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={canEdit ? 8 : 7} className="text-center text-sm text-muted-foreground py-8">
                  {all.length === 0
                    ? "No external projects registered yet."
                    : "No project matches that search."}
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((p) => (
                <TableRow key={p.id} className={isExternalProjectActive(p) ? "" : "opacity-60"}>
                  <TableCell className="font-medium">{p.name || "—"}</TableCell>
                  <TableCell className="tabular-nums text-xs">
                    {externalProjectValue(p)}
                  </TableCell>
                  <TableCell className="text-xs">{p.plant || "—"}</TableCell>
                  <TableCell className="text-xs">{p.client || "—"}</TableCell>
                  <TableCell className="text-xs tabular-nums">{p.contractStartDate || "—"}</TableCell>
                  <TableCell className="text-xs tabular-nums">{p.contractEndDate || "—"}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="text-[10px]">
                      {PROJECT_STATUS_LABELS[p.projectStatus]}
                    </Badge>
                  </TableCell>
                  {canEdit && (
                    <TableCell className="text-right whitespace-nowrap">
                      <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(p)} title="Edit">
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-destructive"
                        title="Remove"
                        onClick={() => {
                          if (
                            confirm(
                              `Remove "${p.name}" from the register? It disappears from the Safe Manhours grid and the manpower contract picker.`,
                            )
                          )
                            deleteMutation.mutate(p.id);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit project" : "Register project"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="name">Project Description</Label>
              <Input id="name" placeholder="e.g. Plant 2 Turnaround Support" {...register("name")} />
              {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="plant">Plant</Label>
                <Input id="plant" placeholder="e.g. P1" {...register("plant")} />
                {errors.plant && <p className="text-xs text-destructive">{errors.plant.message}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="client">Client</Label>
                <Input id="client" placeholder="e.g. PETRONAS" {...register("client")} />
                {errors.client && <p className="text-xs text-destructive">{errors.client.message}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="projectReference">Project Reference</Label>
                <Input id="projectReference" placeholder="e.g. EXT-2026-014" {...register("projectReference")} />
                {errors.projectReference && (
                  <p className="text-xs text-destructive">{errors.projectReference.message}</p>
                )}
                <p className="text-[11px] text-muted-foreground">
                  Stored against manpower entries and manhours, the way a CTR
                  number is — keep it stable once work is recorded.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label>Status</Label>
                <Select
                  value={status}
                  onValueChange={(v) => setValue("projectStatus", v as FormValues["projectStatus"], { shouldDirty: true })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PROJECT_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {PROJECT_STATUS_LABELS[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="contractStartDate">Contract Start Date</Label>
                <Input id="contractStartDate" type="date" {...register("contractStartDate")} />
                {errors.contractStartDate && (
                  <p className="text-xs text-destructive">{errors.contractStartDate.message}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="contractEndDate">Contract End Date</Label>
                <Input id="contractEndDate" type="date" {...register("contractEndDate")} />
                {errors.contractEndDate && (
                  <p className="text-xs text-destructive">{errors.contractEndDate.message}</p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="remark">Remark</Label>
              <Textarea id="remark" rows={2} {...register("remark")} />
            </div>

            <DialogFooter>
              <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending}>
                {editing ? "Save changes" : "Register project"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
