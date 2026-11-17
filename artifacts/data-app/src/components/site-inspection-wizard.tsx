import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Camera,
  Trash2,
  Loader2,
  Plus,
  Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import {
  SITE_CHECKLIST,
  SITE_CHECKLIST_ITEMS,
  SITE_FINDING_STATUSES,
  MAX_FINDING_PHOTOS,
} from "@/lib/site-inspection-checklist";
import {
  PPE_COMPLIANCE_OPTIONS,
  MAX_SNAPSHOT_BYTES,
  type PpeCompliance,
} from "@/lib/ppe-checklist";
import {
  createSiteInspection,
  uploadSiteFindingPhotos,
} from "@/lib/inspection-api";

/**
 * The site inspection form: details, then the worksite checklist, then the
 * audit findings raised during the visit.
 *
 * Three pages rather than one per person — unlike the PPE form, the checklist
 * is about the site, so it is answered once. The findings are a variable
 * list, each a small case record of its own.
 *
 * Everything is held in local state until "Complete form"; pictures are
 * uploaded afterwards, once the finding ids exist to attach them to.
 */

type Answer = { compliance: PpeCompliance; remark: string };

type Finding = {
  location: string;
  findingDate: string;
  finding: string;
  issuedBy: string;
  correctiveAction: string;
  actionParty: string;
  status: string;
  findingPhotos: File[];
  correctivePhotos: File[];
};

function blankFinding(): Finding {
  return {
    location: "",
    findingDate: "",
    finding: "",
    issuedBy: "",
    correctiveAction: "",
    actionParty: "",
    status: "open",
    findingPhotos: [],
    correctivePhotos: [],
  };
}

function blankAnswers(): Record<string, Answer> {
  return Object.fromEntries(
    SITE_CHECKLIST_ITEMS.map((i) => [
      i.key,
      { compliance: "yes" as PpeCompliance, remark: "" },
    ]),
  );
}

/** i, ii, iii… as the paper form numbers its sub-items. */
function romanise(n: number): string {
  return ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"][n - 1] ?? String(n);
}

export function SiteInspectionWizard({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [step, setStep] = useState(0); // 0 details, 1 checklist, 2 findings
  const [details, setDetails] = useState({
    projectTitle: "",
    inspectionDate: "",
    inspectionTime: "",
    location: "",
    ledBy: "",
    preparedBy: "",
  });
  const [answers, setAnswers] = useState<Record<string, Answer>>(blankAnswers);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [saving, setSaving] = useState(false);

  function reset() {
    setStep(0);
    setDetails({ projectTitle: "", inspectionDate: "", inspectionTime: "", location: "", ledBy: "", preparedBy: "" });
    setAnswers(blankAnswers());
    setFindings([]);
  }

  function patchAnswer(itemKey: string, patch: Partial<Answer>) {
    setAnswers((prev) => ({ ...prev, [itemKey]: { ...prev[itemKey], ...patch } }));
  }

  function patchFinding(index: number, patch: Partial<Finding>) {
    setFindings((prev) => prev.map((f, i) => (i === index ? { ...f, ...patch } : f)));
  }

  function addPhotos(
    index: number,
    kind: "findingPhotos" | "correctivePhotos",
    files: FileList | null,
  ) {
    if (!files?.length) return;
    const picked = Array.from(files);
    const oversize = picked.find((f) => f.size > MAX_SNAPSHOT_BYTES);
    if (oversize) {
      toast({
        title: "Picture too large",
        description: "Each picture must be 5MB or smaller.",
        variant: "destructive",
      });
      return;
    }
    const current = findings[index][kind];
    const room = MAX_FINDING_PHOTOS - current.length;
    if (room <= 0) {
      toast({
        title: `Maximum ${MAX_FINDING_PHOTOS} pictures`,
        description: "Remove one before adding another.",
        variant: "destructive",
      });
      return;
    }
    patchFinding(index, { [kind]: [...current, ...picked.slice(0, room)] } as Partial<Finding>);
  }

  const submit = useMutation({
    mutationFn: async () => {
      const created = await createSiteInspection({
        projectTitle: details.projectTitle.trim(),
        inspectionDate: details.inspectionDate,
        inspectionTime: details.inspectionTime.trim() || null,
        location: details.location.trim() || null,
        ledBy: details.ledBy.trim() || null,
        preparedBy: details.preparedBy.trim() || null,
        items: SITE_CHECKLIST_ITEMS.map((i) => ({
          itemKey: i.key,
          compliance: answers[i.key].compliance,
          remark: answers[i.key].remark.trim() || null,
        })),
        findings: findings.map((f) => ({
          location: f.location.trim() || null,
          findingDate: f.findingDate || null,
          finding: f.finding.trim(),
          issuedBy: f.issuedBy.trim() || null,
          correctiveAction: f.correctiveAction.trim() || null,
          actionParty: f.actionParty.trim() || null,
          status: f.status,
        })),
      });

      // Pictures go up afterwards. A failed upload is reported but does not
      // undo the saved form — the findings are the record.
      const failures: string[] = [];
      for (const [index, savedFinding] of created.findings.entries()) {
        const local = findings[index];
        if (!local) continue;
        for (const [kind, files] of [
          ["finding", local.findingPhotos],
          ["corrective", local.correctivePhotos],
        ] as const) {
          if (files.length === 0) continue;
          try {
            await uploadSiteFindingPhotos(savedFinding.id, kind, files);
          } catch (err) {
            failures.push(
              `Finding ${index + 1} (${kind}): ${err instanceof Error ? err.message : "upload failed"}`,
            );
          }
        }
      }
      return failures;
    },
    onSuccess: (failures) => {
      queryClient.invalidateQueries({ queryKey: ["inspections"] });
      onOpenChange(false);
      reset();
      if (failures.length > 0) {
        toast({
          title: "Form saved, some pictures did not upload",
          description: failures.join("; "),
          variant: "destructive",
        });
      } else {
        toast({ title: "Site inspection saved" });
      }
    },
    onError: (err: unknown) =>
      toast({
        title: "Failed to save",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  function completeForm() {
    if (!details.projectTitle.trim()) {
      toast({ title: "Enter the Project Title", variant: "destructive" });
      setStep(0);
      return;
    }
    const blank = findings.findIndex((f) => !f.finding.trim());
    if (blank >= 0) {
      toast({
        title: `Finding ${blank + 1} has no description`,
        description: "Describe it or remove it before completing the form.",
        variant: "destructive",
      });
      setStep(2);
      return;
    }
    setSaving(true);
    submit.mutate(undefined, { onSettled: () => setSaving(false) });
  }

  const noCount = SITE_CHECKLIST_ITEMS.filter(
    (i) => answers[i.key].compliance === "no",
  ).length;

  const STEP_TITLES = ["details", "worksite checklist", "audit findings"];

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v);
        if (!v) reset();
      }}
    >
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Site Inspection — {STEP_TITLES[step]}</DialogTitle>
          <DialogDescription>
            {step === 0 && "When and where the inspection happened, and who led it."}
            {step === 1 && "Check the worksite against each item, then move to the audit findings."}
            {step === 2 && "Issues raised during the visit. Add as many as the inspection produced."}
          </DialogDescription>
        </DialogHeader>

        {step === 0 && (
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="si-date">Date</Label>
                <Input
                  id="si-date"
                  type="date"
                  value={details.inspectionDate}
                  onChange={(e) => setDetails((d) => ({ ...d, inspectionDate: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="si-time">Time</Label>
                <Input
                  id="si-time"
                  placeholder="e.g. 0800"
                  value={details.inspectionTime}
                  onChange={(e) => setDetails((d) => ({ ...d, inspectionTime: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="si-location">Location</Label>
                <Input
                  id="si-location"
                  placeholder="e.g. PCMSB Plant 1"
                  value={details.location}
                  onChange={(e) => setDetails((d) => ({ ...d, location: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="si-ledby">Led by</Label>
                <Input
                  id="si-ledby"
                  value={details.ledBy}
                  onChange={(e) => setDetails((d) => ({ ...d, ledBy: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5 col-span-2">
                <Label htmlFor="si-project-title">Project Title <span aria-hidden="true">*</span></Label>
                <Input id="si-project-title" required value={details.projectTitle}
                  placeholder="e.g. To perform site survey and measurement activity."
                  onChange={(e) => setDetails((d) => ({ ...d, projectTitle: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="si-preparedby">Prepared by</Label>
                <Input
                  id="si-preparedby"
                  value={details.preparedBy}
                  onChange={(e) => setDetails((d) => ({ ...d, preparedBy: e.target.value }))}
                />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              The finding summary and pass/fail result are worked out from the
              checklist and the audit findings, so there is nothing to type for
              them.
            </p>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4 py-2">
            {SITE_CHECKLIST.map((group, gIndex) => (
              <div key={group.key} className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground border-b pb-1">
                  {gIndex + 1}. {group.title}
                </p>
                {group.items.map((item, iIndex) => {
                  const answer = answers[item.key];
                  return (
                    <div key={item.key} className="flex items-start gap-2">
                      <span className="text-[11px] text-muted-foreground w-5 shrink-0 pt-2">
                        {romanise(iIndex + 1)}.
                      </span>
                      <p className="text-xs flex-1 pt-2">{item.label}</p>
                      <Select
                        value={answer.compliance}
                        onValueChange={(v) =>
                          patchAnswer(item.key, { compliance: v as PpeCompliance })
                        }
                      >
                        <SelectTrigger className="h-8 w-[90px] text-xs shrink-0">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {PPE_COMPLIANCE_OPTIONS.map((o) => (
                            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Input
                        className="h-8 w-[180px] text-xs shrink-0"
                        placeholder="Remark"
                        value={answer.remark}
                        onChange={(e) => patchAnswer(item.key, { remark: e.target.value })}
                      />
                    </div>
                  );
                })}
              </div>
            ))}
            <p className="text-[11px] text-muted-foreground">
              {noCount === 0
                ? "No non-compliance recorded."
                : `${noCount} non-compliance${noCount === 1 ? "" : "s"} recorded.`}
            </p>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4 py-2">
            {findings.length === 0 && (
              <p className="text-xs text-muted-foreground py-4 text-center">
                No audit findings yet. A visit with none is fine — add one only
                if something was raised.
              </p>
            )}

            {findings.map((f, index) => (
              <div key={index} className="border rounded-md p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Audit finding {index + 1}
                  </p>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-destructive"
                    title="Remove finding"
                    onClick={() => setFindings((prev) => prev.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Location</Label>
                    <Input
                      className="h-8 text-xs"
                      value={f.location}
                      onChange={(e) => patchFinding(index, { location: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Date</Label>
                    <Input
                      type="date"
                      className="h-8 text-xs"
                      value={f.findingDate}
                      onChange={(e) => patchFinding(index, { findingDate: e.target.value })}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Finding</Label>
                  <Textarea
                    rows={2}
                    className="text-xs"
                    value={f.finding}
                    onChange={(e) => patchFinding(index, { finding: e.target.value })}
                  />
                  <PhotoPicker
                    id={`finding-${index}`}
                    files={f.findingPhotos}
                    onAdd={(files) => addPhotos(index, "findingPhotos", files)}
                    onRemove={(i) =>
                      patchFinding(index, {
                        findingPhotos: f.findingPhotos.filter((_, x) => x !== i),
                      })
                    }
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Issued by</Label>
                    <Input
                      className="h-8 text-xs"
                      value={f.issuedBy}
                      onChange={(e) => patchFinding(index, { issuedBy: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Action party</Label>
                    <Input
                      className="h-8 text-xs"
                      value={f.actionParty}
                      onChange={(e) => patchFinding(index, { actionParty: e.target.value })}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Corrective action</Label>
                  <Textarea
                    rows={2}
                    className="text-xs"
                    value={f.correctiveAction}
                    onChange={(e) => patchFinding(index, { correctiveAction: e.target.value })}
                  />
                  <PhotoPicker
                    id={`corrective-${index}`}
                    files={f.correctivePhotos}
                    onAdd={(files) => addPhotos(index, "correctivePhotos", files)}
                    onRemove={(i) =>
                      patchFinding(index, {
                        correctivePhotos: f.correctivePhotos.filter((_, x) => x !== i),
                      })
                    }
                  />
                </div>

                <div className="space-y-1.5 w-[160px]">
                  <Label className="text-xs">Status</Label>
                  <Select
                    value={f.status}
                    onValueChange={(v) => patchFinding(index, { status: v })}
                  >
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {SITE_FINDING_STATUSES.map((s) => (
                        <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            ))}

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => setFindings((prev) => [...prev, blankFinding()])}
            >
              <Plus className="h-3.5 w-3.5" /> Add audit finding
            </Button>
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setStep(Math.max(0, step - 1))}
            disabled={step === 0 || saving}
            className="gap-1"
          >
            <ChevronLeft className="h-4 w-4" /> Back
          </Button>
          <div className="flex gap-2">
            {step < 2 ? (
              <Button
                type="button"
                onClick={() => {
                  if (step === 0 && !details.inspectionDate) {
                    toast({ title: "Enter the inspection date", variant: "destructive" });
                    return;
                  }
                  if (step === 0 && !details.projectTitle.trim()) {
                    toast({ title: "Enter the Project Title", variant: "destructive" });
                    return;
                  }
                  setStep(step + 1);
                }}
                className="gap-1"
              >
                Next <ChevronRight className="h-4 w-4" />
              </Button>
            ) : (
              <Button type="button" onClick={completeForm} disabled={saving} className="gap-1.5">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                Complete form
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Up to two pictures, held in memory until the form saves. */
function PhotoPicker({
  id,
  files,
  onAdd,
  onRemove,
}: {
  id: string;
  files: File[];
  onAdd: (files: FileList | null) => void;
  onRemove: (index: number) => void;
}) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <input
        id={`site-photo-${id}`}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        className="hidden"
        onChange={(e) => {
          onAdd(e.target.files);
          e.target.value = "";
        }}
      />
      <label
        htmlFor={`site-photo-${id}`}
        className="inline-flex items-center gap-1 text-[11px] text-primary cursor-pointer hover:underline"
      >
        <Camera className="h-3 w-3" />
        Add picture ({files.length}/{MAX_FINDING_PHOTOS})
      </label>
      {files.map((file, i) => (
        <span
          key={i}
          className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"
        >
          <span className="truncate max-w-[150px]">{file.name}</span>
          <button
            type="button"
            onClick={() => onRemove(i)}
            className="hover:text-destructive"
            title="Remove picture"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </span>
      ))}
    </div>
  );
}
