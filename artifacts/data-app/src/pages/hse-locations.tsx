import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { MapPin, Plus, Pencil, Trash2, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  DashboardShell,
  DashboardHeader,
  SectionHeader,
  KpiRow,
  KpiTile,
  EmptyState,
  CARD_SURFACE,
} from "@/components/report-ui";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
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
import { useToast } from "@/hooks/use-toast";
import {
  listHseLocations,
  createHseLocation,
  updateHseLocation,
  deleteHseLocation,
  type HseLocation,
} from "@/lib/hse-ms-api";
import {
  listSafeManhoursProjects,
  listSafeManhoursContracts,
  isContractActive,
  type SafeManhoursProject,
  type SafeManhoursContract,
} from "@/lib/safe-manhours-api";
import { cn } from "@/lib/utils";

/**
 * The HSE Location Register — the list of sites the company works at, and the
 * thing every other HSE figure keyed to a location resolves against.
 *
 * It exists because "location" used to be free text typed per row on the Safe
 * Manhours grid: the same site spelled two ways was two sites, and the
 * dashboard's Active Sites count could not be trusted. Registering a site
 * once and attaching contracts to it is what makes that count mean something.
 */

/** A site is live if any contract or project attached to it is still running. */
function isProjectRunning(p: SafeManhoursProject): boolean {
  if (p.projectStatus === "cancelled" || p.projectStatus === "completed")
    return false;
  if (!p.contractEndDate) return true;
  return new Date(p.contractEndDate) >= new Date(new Date().toDateString());
}

type FormState = { name: string; code: string; sortOrder: string; active: boolean };

const EMPTY_FORM: FormState = { name: "", code: "", sortOrder: "0", active: true };

export default function HseLocationsPage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<HseLocation | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);

  const { data: locations = [], isLoading } = useQuery({
    queryKey: ["hse-locations"],
    queryFn: listHseLocations,
  });
  // Attachments, so the register can show what actually sits on each site
  // rather than a list of names with no consequences.
  const { data: projects = [] } = useQuery({
    queryKey: ["safe-manhours-projects"],
    queryFn: listSafeManhoursProjects,
  });
  const { data: contracts = [] } = useQuery({
    queryKey: ["safe-manhours-contracts"],
    queryFn: listSafeManhoursContracts,
  });

  const contractById = useMemo(
    () => new Map<number, SafeManhoursContract>(contracts.map((c) => [c.id, c])),
    [contracts],
  );

  /**
   * Attached and running counts per site. A contract-linked row follows
   * Contract Management's own term; a register project follows its status and
   * end date — the same two rules the Safe Manhours grid and the dashboard
   * apply, so all three agree on what "active" means.
   */
  const usage = useMemo(() => {
    const map = new Map<number, { attached: number; running: number }>();
    for (const p of projects) {
      if (p.locationId == null || p.hidden) continue;
      const entry = map.get(p.locationId) ?? { attached: 0, running: 0 };
      entry.attached += 1;
      const live =
        p.contractId != null
          ? (() => {
              const c = contractById.get(p.contractId);
              return c ? isContractActive(c) : false;
            })()
          : isProjectRunning(p);
      if (live) entry.running += 1;
      map.set(p.locationId, entry);
    }
    return map;
  }, [projects, contractById]);

  const activeSites = useMemo(
    () => Array.from(usage.values()).filter((u) => u.running > 0).length,
    [usage],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return locations;
    return locations.filter((l) =>
      [l.name, l.code].filter(Boolean).some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [locations, search]);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["hse-locations"] });
    qc.invalidateQueries({ queryKey: ["hse-dashboard"] });
  };

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        name: form.name.trim(),
        code: form.code.trim() || null,
        sortOrder: Number(form.sortOrder) || 0,
        active: form.active ? 1 : 0,
      };
      return editing
        ? updateHseLocation(editing.id, payload)
        : createHseLocation(payload);
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast({ title: editing ? "Site updated" : "Site registered" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Couldn't save",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  const remove = useMutation({
    mutationFn: (id: number) => deleteHseLocation(id),
    onSuccess: () => {
      invalidate();
      toast({ title: "Site removed" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Couldn't remove this site",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  const openNew = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setOpen(true);
  };
  const openEdit = (l: HseLocation) => {
    setEditing(l);
    setForm({
      name: l.name,
      code: l.code ?? "",
      sortOrder: String(l.sortOrder ?? 0),
      active: l.active === 1,
    });
    setOpen(true);
  };

  return (
    <DashboardShell>
      <DashboardHeader
        icon={<MapPin className="w-5 h-5" />}
        title="Location Register"
        badge={
          <Badge variant="outline" className="text-[10px]">
            HSE Admin
          </Badge>
        }
        right={
          <Button size="sm" className="h-8 gap-1.5 text-[11px]" onClick={openNew}>
            <Plus className="w-3.5 h-3.5" /> Register site
          </Button>
        }
      />

      <KpiRow cols={3}>
        <KpiTile
          label="Registered Sites"
          value={locations.length}
          sub="On the register"
          accent="blue"
          icon={<MapPin className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Active Sites"
          value={activeSites}
          sub="At least one contract or project still running"
          accent="green"
        />
        <KpiTile
          label="Unattached Sites"
          value={locations.filter((l) => (usage.get(l.id)?.attached ?? 0) === 0).length}
          sub="Registered but nothing on them yet"
          accent="amber"
        />
      </KpiRow>

      <SectionHeader subtitle="Sites are attached to contracts and projects on the Safe Manhours grid. Active Sites counts each site once, however many live contracts sit on it.">
        Sites
      </SectionHeader>

      <div className={cn(CARD_SURFACE, "p-4")}>
        <div className="relative max-w-xs mb-3">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or code…"
            className="pl-8 h-9 text-xs"
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {isLoading ? (
          <p className="text-xs text-muted-foreground py-8 text-center">Loading…</p>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<MapPin className="w-6 h-6" />}
            title={locations.length === 0 ? "No sites registered yet" : "No sites match that search"}
          >
            {locations.length === 0
              ? "Register the sites the company works at, then attach each contract or project to one on the Safe Manhours grid."
              : undefined}
          </EmptyState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Site</TableHead>
                <TableHead>Code</TableHead>
                <TableHead className="text-right">Attached</TableHead>
                <TableHead className="text-right">Running</TableHead>
                <TableHead className="text-center">Status</TableHead>
                <TableHead className="w-[90px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((l) => {
                const u = usage.get(l.id) ?? { attached: 0, running: 0 };
                return (
                  <TableRow key={l.id}>
                    <TableCell className="font-medium">{l.name}</TableCell>
                    <TableCell className="text-muted-foreground">{l.code || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{u.attached}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {u.running > 0 ? (
                        <span className="font-semibold">{u.running}</span>
                      ) : (
                        <span className="text-muted-foreground">0</span>
                      )}
                    </TableCell>
                    <TableCell className="text-center">
                      <Badge variant={l.active === 1 ? "default" : "outline"} className="text-[10px]">
                        {l.active === 1 ? "Active" : "Inactive"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          onClick={() => openEdit(l)}
                          aria-label={`Edit ${l.name}`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-red-600 hover:text-red-700"
                          disabled={remove.isPending}
                          onClick={() => remove.mutate(l.id)}
                          // The server refuses while anything is attached, so
                          // this cannot quietly detach a site's contracts.
                          title={
                            u.attached > 0
                              ? "Attached to records — mark it inactive instead"
                              : `Remove ${l.name}`
                          }
                          aria-label={`Remove ${l.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit site" : "Register a site"}</DialogTitle>
            <DialogDescription>
              The name is what appears on the Safe Manhours grid and every HSE
              figure grouped by location.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Site name</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Kertih Petrochemical Complex"
                className="h-9"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Short code</Label>
                <Input
                  value={form.code}
                  onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
                  placeholder="e.g. KPC"
                  className="h-9"
                />
                <p className="text-[10px] text-muted-foreground">
                  Used on chart axes where the full name won't fit.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Sort order</Label>
                <Input
                  type="number"
                  value={form.sortOrder}
                  onChange={(e) => setForm((f) => ({ ...f, sortOrder: e.target.value }))}
                  className="h-9"
                />
                <p className="text-[10px] text-muted-foreground">
                  Lower sorts first; ties fall back to the name.
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2.5 pt-1">
              <Switch
                checked={form.active}
                onCheckedChange={(v) => setForm((f) => ({ ...f, active: v }))}
              />
              <span className="text-xs">
                Active — offered when attaching a contract or project
              </span>
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => save.mutate()}
              disabled={!form.name.trim() || save.isPending}
            >
              {editing ? "Save changes" : "Register site"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardShell>
  );
}
