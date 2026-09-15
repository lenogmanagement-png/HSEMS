import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Shield, Plus, AlertTriangle, AlertCircle, CheckCircle, Archive } from "lucide-react";
import { Button } from "@/components/ui/button";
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
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  SectionHeader,
  ReportCard,
  DataTable,
  KpiRow,
  KpiTile,
  RiskMatrix,
  StatusBadge,
} from "@/components/report-ui";
import { useAccents, type AccentKey } from "@/lib/chart-palette";
import {
  listRisks,
  createRisk,
  updateRisk,
  closeRisk,
  riskBandOf,
  listHseLocations,
  RISK_TYPE_LABELS,
  type HseRisk,
  type RiskBand,
  type RiskAssessmentType,
} from "@/lib/hse-ms-api";

const BAND_ACCENT: Record<RiskBand, AccentKey> = {
  Low: "green",
  Medium: "amber",
  High: "orange",
  Critical: "red",
};

const SCORES = [1, 2, 3, 4, 5];

interface FormState {
  ref: string;
  assessmentType: RiskAssessmentType;
  activity: string;
  hazard: string;
  affects: string;
  likelihood: number;
  severity: number;
  existingControls: string;
  additionalControls: string;
  owner: string;
  locationId: string;
}

const EMPTY: FormState = {
  ref: "",
  assessmentType: "hirarc",
  activity: "",
  hazard: "",
  affects: "",
  likelihood: 3,
  severity: 3,
  existingControls: "",
  additionalControls: "",
  owner: "",
  locationId: "none",
};

/**
 * One register, three views. Without `type` this is the Risk Register: every
 * assessment, and the form lets you pick which method you're recording.
 * With a `type` it is that method's own page — the list is filtered and new
 * entries are tagged automatically, so there is nothing to pick.
 */
export default function HseRiskRegisterPage({
  type,
}: {
  type?: RiskAssessmentType;
} = {}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const accents = useAccents();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<HseRisk | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);

  const { data: risks = [], isLoading } = useQuery({
    queryKey: ["hse-risks", type ?? "all"],
    queryFn: () => listRisks(type),
  });
  const { data: locations = [] } = useQuery({
    queryKey: ["hse-locations"],
    queryFn: listHseLocations,
  });

  // Adding a HIRARC entry changes the Risk Register's list too, so refresh
  // every view rather than only the one in front of us.
  const invalidate = () => qc.invalidateQueries({ queryKey: ["hse-risks"] });

  const save = useMutation({
    mutationFn: (f: FormState) => {
      const payload = {
        ref: f.ref.trim(),
        activity: f.activity.trim(),
        hazard: f.hazard.trim(),
        affects: f.affects.trim() || null,
        likelihood: f.likelihood,
        severity: f.severity,
        existingControls: f.existingControls.trim() || null,
        additionalControls: f.additionalControls.trim() || null,
        owner: f.owner.trim() || null,
        locationId: f.locationId === "none" ? null : Number(f.locationId),
        assessmentType: type ?? f.assessmentType,
      };
      return editing ? updateRisk(editing.id, payload) : createRisk(payload);
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      setEditing(null);
      setForm(EMPTY);
      toast({ title: editing ? "Risk updated" : "Risk added" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Could not save",
        description: String(err instanceof Error ? err.message : err),
        variant: "destructive",
      }),
  });

  const close = useMutation({
    mutationFn: (id: number) => closeRisk(id),
    onSuccess: () => {
      invalidate();
      toast({ title: "Risk closed" });
    },
  });

  const preview = riskBandOf(form.likelihood, form.severity);
  const active = risks.filter((r) => r.status === "active");
  const countOf = (band: RiskBand) =>
    active.filter((r) => r.riskLevel === band).length;

  /** Occupied matrix cells — active entries only, so closed ones don't linger. */
  const matrixCells = Object.values(
    active.reduce(
      (acc, r) => {
        const key = `${r.likelihood}-${r.severity}`;
        acc[key] ??= { likelihood: r.likelihood, severity: r.severity, count: 0 };
        acc[key].count++;
        return acc;
      },
      {} as Record<string, { likelihood: number; severity: number; count: number }>,
    ),
  );

  function startEdit(r: HseRisk) {
    setEditing(r);
    setForm({
      ref: r.ref,
      assessmentType: r.assessmentType,
      activity: r.activity,
      hazard: r.hazard,
      affects: r.affects ?? "",
      likelihood: r.likelihood,
      severity: r.severity,
      existingControls: r.existingControls ?? "",
      additionalControls: r.additionalControls ?? "",
      owner: r.owner ?? "",
      locationId: r.locationId ? String(r.locationId) : "none",
    });
    setOpen(true);
  }

  return (
    <div className="p-6 space-y-5 max-w-[1700px] mx-auto">
      <div className="flex items-center gap-2.5 flex-wrap">
        <Shield className="w-5 h-5 text-primary" />
        <h1 className="font-display text-[22px] font-bold uppercase tracking-[0.16em] leading-none">
          {type ? RISK_TYPE_LABELS[type] : "Risk Register"}
        </h1>
        <Button
          size="sm"
          className="ml-auto gap-1.5"
          onClick={() => {
            setEditing(null);
            setForm({ ...EMPTY, assessmentType: type ?? "hirarc" });
            setOpen(true);
          }}
        >
          <Plus className="w-3.5 h-3.5" />
          {type ? `Add ${RISK_TYPE_LABELS[type]}` : "Add Assessment"}
        </Button>
      </div>

      <SectionHeader>Active Assessments</SectionHeader>

      <KpiRow>
        {(["Critical", "High", "Medium", "Low"] as RiskBand[]).map((b) => (
          <KpiTile
            key={b}
            label={`${b} Risk`}
            value={countOf(b)}
            sub="Active assessments"
            accent={BAND_ACCENT[b]}
            icon={
              b === "Critical" || b === "High" ? (
                <AlertTriangle className="w-3.5 h-3.5" />
              ) : b === "Medium" ? (
                <AlertCircle className="w-3.5 h-3.5" />
              ) : (
                <CheckCircle className="w-3.5 h-3.5" />
              )
            }
          />
        ))}
        <KpiTile
          label="Active Total"
          value={active.length}
          sub="Open HIRARC entries"
          accent="teal"
          icon={<Shield className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Closed"
          value={risks.length - active.length}
          sub="Retained for audit"
          accent="blue"
          icon={<Archive className="w-3.5 h-3.5" />}
        />
      </KpiRow>

      <div className="grid grid-cols-1 lg:grid-cols-[auto_1fr] gap-3.5">
        <ReportCard title="Risk Matrix 5 × 5">
          <RiskMatrix cells={matrixCells} />
        </ReportCard>

        <ReportCard title="Register" bodyClassName="overflow-x-auto -mx-4 px-4">
        {isLoading ? (
          <p className="text-xs text-muted-foreground py-6 text-center">Loading…</p>
        ) : (
          <DataTable
            cols={["Ref", "Activity", "Hazard", "L", "S", "Score", "Band", "Location", "Status", ""]}
            empty="No risk assessments recorded yet."
            rows={risks.map((r) => [
              r.ref,
              r.activity,
              r.hazard,
              r.likelihood,
              r.severity,
              r.riskScore,
              <StatusBadge key="b" status={r.riskLevel} />,
              r.locationName ?? "—",
              <StatusBadge key="s" status={r.status === "active" ? "Open" : "Closed"} />,
              <div key="a" className="flex gap-1 justify-end">
                <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => startEdit(r)}>
                  Edit
                </Button>
                {r.status === "active" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[10px]"
                    onClick={() => {
                      if (confirm(`Close ${r.ref}? It stays in the register for audit.`))
                        close.mutate(r.id);
                    }}
                  >
                    Close
                  </Button>
                )}
              </div>,
            ])}
          />
        )}
        </ReportCard>
      </div>

      <p className="text-[10px] text-muted-foreground">
        The band is derived from likelihood × severity on every read, never
        stored — it cannot drift out of step with the two numbers it summarises.
        Risks are closed rather than deleted, so the assessment history survives.
        The matrix bands at 15 and 8 (the HIRARC convention) while the tiles
        above use the register's own thresholds, so a hazard can sit one band
        apart between the two.
      </p>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {editing
                ? `Edit ${editing.ref}`
                : `Add ${type ? RISK_TYPE_LABELS[type] : "Assessment"}`}
            </DialogTitle>
            <DialogDescription>
              Likelihood and severity are each 1–5. The band updates as you change them.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Reference</Label>
              <Input
                value={form.ref}
                onChange={(e) => setForm({ ...form, ref: e.target.value })}
                placeholder="HR-008"
                className="h-9"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Location</Label>
              <Select
                value={form.locationId}
                onValueChange={(v) => setForm({ ...form, locationId: v })}
              >
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not site-specific</SelectItem>
                  {locations.map((l) => (
                    <SelectItem key={l.id} value={String(l.id)}>{l.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {/* Only the combined Risk Register asks — on a method's own page
                the answer is already decided by which page you are on. */}
            {!type && (
              <div className="space-y-1 col-span-2">
                <Label className="text-xs">Assessment Type</Label>
                <Select
                  value={form.assessmentType}
                  onValueChange={(v) =>
                    setForm({ ...form, assessmentType: v as RiskAssessmentType })
                  }
                >
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="hirarc">HIRARC</SelectItem>
                    <SelectItem value="jhsa">JHSA</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1 col-span-2">
              <Label className="text-xs">Activity</Label>
              <Input
                value={form.activity}
                onChange={(e) => setForm({ ...form, activity: e.target.value })}
                placeholder="Working at Height"
                className="h-9"
              />
            </div>
            <div className="space-y-1 col-span-2">
              <Label className="text-xs">Hazard</Label>
              <Input
                value={form.hazard}
                onChange={(e) => setForm({ ...form, hazard: e.target.value })}
                placeholder="Fall from elevation"
                className="h-9"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Likelihood (1–5)</Label>
              <Select
                value={String(form.likelihood)}
                onValueChange={(v) => setForm({ ...form, likelihood: Number(v) })}
              >
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SCORES.map((n) => (
                    <SelectItem key={n} value={String(n)}>{n}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Severity (1–5)</Label>
              <Select
                value={String(form.severity)}
                onValueChange={(v) => setForm({ ...form, severity: Number(v) })}
              >
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SCORES.map((n) => (
                    <SelectItem key={n} value={String(n)}>{n}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="col-span-2 flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">Resulting band:</span>
              <Badge
                variant="outline"
                style={{
                  color: accents[BAND_ACCENT[preview.band]],
                  borderColor: accents[BAND_ACCENT[preview.band]],
                }}
              >
                {preview.band} ({preview.score})
              </Badge>
            </div>
            <div className="space-y-1 col-span-2">
              <Label className="text-xs">Existing controls</Label>
              <Textarea
                value={form.existingControls}
                onChange={(e) => setForm({ ...form, existingControls: e.target.value })}
                rows={2}
              />
            </div>
            <div className="space-y-1 col-span-2">
              <Label className="text-xs">Additional controls</Label>
              <Textarea
                value={form.additionalControls}
                onChange={(e) => setForm({ ...form, additionalControls: e.target.value })}
                rows={2}
              />
            </div>
            <div className="space-y-1 col-span-2">
              <Label className="text-xs">Owner</Label>
              <Input
                value={form.owner}
                onChange={(e) => setForm({ ...form, owner: e.target.value })}
                className="h-9"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              disabled={
                save.isPending || !form.ref.trim() || !form.activity.trim() || !form.hazard.trim()
              }
              onClick={() => save.mutate(form)}
            >
              {editing ? "Save" : "Add"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
