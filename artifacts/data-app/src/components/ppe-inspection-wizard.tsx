import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Camera,
  Trash2,
  Loader2,
  UserPlus,
  Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  PPE_CHECKLIST,
  PPE_CHECKLIST_ITEMS,
  PPE_COMPLIANCE_OPTIONS,
  MAX_SNAPSHOT_BYTES,
  romanise,
  type PpeCompliance,
} from "@/lib/ppe-checklist";
import { createPpeInspection, uploadPpeItemPhoto } from "@/lib/inspection-api";
import { preferredPpeAnswer, isPpeNonCompliant, PPE_EVALUATION_VERSION, requiresPpeRemark, PPE_REQUIRED_REMARK_MESSAGE } from "@workspace/db/ppe-evaluation";

/**
 * The PPE inspection form: one details page, then one page per person.
 *
 * The whole form is held in local state until "Complete form" — a person's
 * answers only mean something alongside the rest of the inspection, so nothing
 * is written until the form is finished. That also makes "Next manpower" and
 * "Back" free: they are just moves through an array.
 *
 * Snapshots are kept as File objects here and uploaded after the form saves,
 * once the item ids exist to attach them to.
 */

type Answer = {
  compliance: PpeCompliance;
  remark: string;
  /** Held in memory until the form is saved; only set for a non-compliance. */
  photo: File | null;
};

type Person = {
  name: string;
  nric: string;
  position: string;
  answers: Record<string, Answer>;
};

function blankPerson(): Person {
  return {
    name: "",
    nric: "",
    position: "",
    answers: Object.fromEntries(
      PPE_CHECKLIST_ITEMS.map((i) => [
        i.key,
        { compliance: preferredPpeAnswer(i.key), remark: "", photo: null },
      ]),
    ),
  };
}

export function PpeInspectionWizard({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  // step 0 is the details page; step N is person N-1.
  const [step, setStep] = useState(0);
  const [details, setDetails] = useState({
    inspectionDate: "",
    inspectionTime: "",
    area: "",
    location: "",
    ledBy: "",
  });
  const [people, setPeople] = useState<Person[]>([blankPerson()]);
  const [saving, setSaving] = useState(false);
  const saveInFlight = useRef(false);
  const submissionId = useRef<string | null>(null);

  function reset() {
    submissionId.current = null;
    setStep(0);
    setDetails({
      inspectionDate: "",
      inspectionTime: "",
      area: "",
      location: "",
      ledBy: "",
    });
    setPeople([blankPerson()]);
  }

  const personIndex = step - 1;
  const person = people[personIndex];

  function patchPerson(patch: Partial<Person>) {
    setPeople((prev) =>
      prev.map((p, i) => (i === personIndex ? { ...p, ...patch } : p)),
    );
  }

  function patchAnswer(itemKey: string, patch: Partial<Answer>) {
    setPeople((prev) =>
      prev.map((p, i) =>
        i === personIndex
          ? {
              ...p,
              answers: {
                ...p.answers,
                [itemKey]: { ...p.answers[itemKey], ...patch },
              },
            }
          : p,
      ),
    );
  }

  function detailsValid(): boolean {
    if (!details.inspectionDate) {
      toast({ title: "Enter the inspection date", variant: "destructive" });
      return false;
    }
    return true;
  }

  function personValid(p: Person, index: number): boolean {
    if (!p.name.trim() || !p.nric.trim()) {
      toast({
        title: `Person ${index + 1} needs a name and NRIC`,
        description: "Both are recorded on the form before the checklist.",
        variant: "destructive",
      });
      return false;
    }
    const missingRemark = PPE_CHECKLIST_ITEMS.find((item) => {
      const answer = p.answers[item.key];
      return requiresPpeRemark(item.key, answer.compliance) && !answer.remark.trim();
    });
    if (missingRemark) {
      toast({
        title: `Person ${index + 1}: remark required`,
        description: `${missingRemark.label}: ${PPE_REQUIRED_REMARK_MESSAGE}`,
        variant: "destructive",
      });
      return false;
    }
    return true;
  }

  function goNextPerson() {
    if (!personValid(person, personIndex)) return;
    // Only add a blank page when we are on the last one — otherwise Next just
    // moves forward through people already entered.
    if (personIndex === people.length - 1) {
      setPeople((prev) => [...prev, blankPerson()]);
    }
    setStep(step + 1);
  }

  const submit = useMutation({
    mutationFn: async () => {
      const payload = {
        submissionId: submissionId.current ??= crypto.randomUUID(),
        inspectionDate: details.inspectionDate,
        inspectionTime: details.inspectionTime.trim() || null,
        area: details.area.trim() || null,
        location: details.location.trim() || null,
        ledBy: details.ledBy.trim() || null,
        manpower: people.map((p) => ({
          name: p.name.trim(),
          nric: p.nric.trim(),
          position: p.position.trim() || null,
          items: PPE_CHECKLIST_ITEMS.map((i) => ({
            itemKey: i.key,
            compliance: p.answers[i.key].compliance,
            remark: p.answers[i.key].remark.trim() || null,
          })),
        })),
      };

      const created = await createPpeInspection(payload);

      // Snapshots go up afterwards, against the ids just returned. A failed
      // upload is reported but does not undo the saved form — the answers and
      // remarks are the record, the photo is supporting evidence.
      const failures: string[] = [];
      for (const [pIndex, savedPerson] of created.manpower.entries()) {
        for (const item of savedPerson.items) {
          const file = people[pIndex]?.answers[item.itemKey]?.photo;
          if (!file) continue;
          try {
            await uploadPpeItemPhoto(item.id, file);
          } catch (err) {
            failures.push(
              `${savedPerson.name}: ${err instanceof Error ? err.message : "upload failed"}`,
            );
          }
        }
      }
      return { created, failures };
    },
    onSuccess: ({ failures }) => {
      queryClient.invalidateQueries({ queryKey: ["inspections"] });
      queryClient.invalidateQueries({ queryKey: ["hse-dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["open-action-items"] });
      onOpenChange(false);
      reset();
      if (failures.length > 0) {
        toast({
          title: "Form saved, some snapshots did not upload",
          description: failures.join("; "),
          variant: "destructive",
        });
      } else {
        toast({ title: "PPE inspection saved" });
      }
    },
    onError: (err: unknown) =>
      toast({
        title: "Failed to save",
        description: `${err instanceof Error ? err.message : String(err)} Your answers and remarks have been retained.`,
        variant: "destructive",
      }),
  });

  function completeForm() {
    if (saveInFlight.current) return;
    for (const [i, p] of people.entries()) {
      if (!personValid(p, i)) {
        setStep(i + 1);
        return;
      }
    }
    setSaving(true);
    saveInFlight.current = true;
    submit.mutate(undefined, { onSettled: () => {
      saveInFlight.current = false;
      setSaving(false);
    } });
  }

  function pickPhoto(itemKey: string, file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_SNAPSHOT_BYTES) {
      toast({
        title: "Snapshot too large",
        description: "Each snapshot must be 5MB or smaller.",
        variant: "destructive",
      });
      return;
    }
    patchAnswer(itemKey, { photo: file });
  }

  const noCount = person
    ? PPE_CHECKLIST_ITEMS.filter((i) => isPpeNonCompliant(i.key, person.answers[i.key].compliance, PPE_EVALUATION_VERSION)).length
    : 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (saveInFlight.current) return;
        onOpenChange(v);
        if (!v) reset();
      }}
    >
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {step === 0
              ? "PPE Inspection — details"
              : `PPE Inspection — person ${personIndex + 1} of ${people.length}`}
          </DialogTitle>
          <DialogDescription>
            {step === 0
              ? "When and where the inspection happened, and who led it."
              : "Check this person's PPE, then move to the next person or complete the form."}
          </DialogDescription>
        </DialogHeader>

        {step === 0 && (
          <fieldset disabled={saving} className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="ppe-date">Date</Label>
                <Input
                  id="ppe-date"
                  type="date"
                  value={details.inspectionDate}
                  onChange={(e) => setDetails((d) => ({ ...d, inspectionDate: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ppe-time">Time</Label>
                <Input
                  id="ppe-time"
                  placeholder="e.g. 0800"
                  value={details.inspectionTime}
                  onChange={(e) => setDetails((d) => ({ ...d, inspectionTime: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ppe-area">Area</Label>
                <Input
                  id="ppe-area"
                  placeholder="e.g. Jetty"
                  value={details.area}
                  onChange={(e) => setDetails((d) => ({ ...d, area: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ppe-location">Location</Label>
                <Input
                  id="ppe-location"
                  placeholder="e.g. PCMSB Plant 1"
                  value={details.location}
                  onChange={(e) => setDetails((d) => ({ ...d, location: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ppe-ledby">Led by</Label>
                <Input
                  id="ppe-ledby"
                  value={details.ledBy}
                  onChange={(e) => setDetails((d) => ({ ...d, ledBy: e.target.value }))}
                />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              The finding and pass/fail result are worked out from the checklist
              answers, so there is nothing to type for them.
            </p>
          </fieldset>
        )}

        {step > 0 && person && (
          <fieldset disabled={saving} className="space-y-4 py-2">
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="ppe-name">Full name</Label>
                <Input
                  id="ppe-name"
                  value={person.name}
                  onChange={(e) => patchPerson({ name: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ppe-nric">NRIC</Label>
                <Input
                  id="ppe-nric"
                  value={person.nric}
                  onChange={(e) => patchPerson({ nric: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ppe-position">Position</Label>
                <Input
                  id="ppe-position"
                  value={person.position}
                  onChange={(e) => patchPerson({ position: e.target.value })}
                />
              </div>
            </div>

            {PPE_CHECKLIST.map((group, gIndex) => (
              <div key={group.key} className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground border-b pb-1">
                  {gIndex + 1}. {group.title}
                </p>
                {group.items.map((item, iIndex) => {
                  const answer = person.answers[item.key];
                  const remarkRequired = requiresPpeRemark(item.key, answer.compliance);
                  const remarkMissing = remarkRequired && !answer.remark.trim();
                  const remarkId = `ppe-remark-${personIndex}-${item.key}`;
                  return (
                    <div key={item.key} data-ppe-item={item.key} className="space-y-1.5">
                      <div className="flex items-start gap-2">
                        <span className="text-[11px] text-muted-foreground w-5 shrink-0 pt-2">
                          {romanise(iIndex + 1)}.
                        </span>
                        <p className="text-xs flex-1 pt-2">{item.label}</p>
                        <Select
                          value={answer.compliance}
                          onValueChange={(v) =>
                            patchAnswer(item.key, {
                              compliance: v as PpeCompliance,
                              // Keep evidence only while this answer is an issue.
                              ...(isPpeNonCompliant(item.key, v, PPE_EVALUATION_VERSION) ? {} : { photo: null }),
                            })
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
                        <div className="w-[180px] shrink-0 space-y-1">
                          <Label htmlFor={remarkId} className={remarkRequired ? "text-[11px] text-destructive" : "sr-only"}>
                            Remark{remarkRequired ? " (required)" : ""}
                          </Label>
                          <Input
                            id={remarkId}
                            className={`h-8 w-full text-xs ${remarkRequired ? "border-destructive" : ""}`}
                            placeholder="Remark"
                            required={remarkRequired}
                            aria-invalid={remarkMissing}
                            aria-describedby={remarkMissing ? `${remarkId}-error` : undefined}
                            value={answer.remark}
                            onChange={(e) => patchAnswer(item.key, { remark: e.target.value })}
                          />
                          {remarkMissing && (
                            <p id={`${remarkId}-error`} role="alert" className="text-[11px] text-destructive">
                              {PPE_REQUIRED_REMARK_MESSAGE}
                            </p>
                          )}
                        </div>
                      </div>
                      {isPpeNonCompliant(item.key, answer.compliance, PPE_EVALUATION_VERSION) && (
                        <div className="flex items-center gap-2 pl-7">
                          <input
                            id={`snap-${item.key}`}
                            type="file"
                            accept="image/*"
                            capture="environment"
                            className="hidden"
                            onChange={(e) => {
                              pickPhoto(item.key, e.target.files?.[0]);
                              e.target.value = "";
                            }}
                          />
                          <label
                            htmlFor={`snap-${item.key}`}
                            className="inline-flex items-center gap-1 text-[11px] text-primary cursor-pointer hover:underline"
                          >
                            <Camera className="h-3 w-3" />
                            {answer.photo ? "Replace snapshot" : "Take snapshot"}
                          </label>
                          {answer.photo && (
                            <>
                              <span className="text-[11px] text-muted-foreground truncate max-w-[220px]">
                                {answer.photo.name} ({Math.round(answer.photo.size / 1024)} KB)
                              </span>
                              <button
                                type="button"
                                onClick={() => patchAnswer(item.key, { photo: null })}
                                className="text-muted-foreground hover:text-destructive"
                                title="Remove snapshot"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}

            <p className="text-[11px] text-muted-foreground">
              {noCount === 0
                ? "No non-compliance recorded for this person."
                : `${noCount} non-compliance${noCount === 1 ? "" : "s"} recorded — a snapshot can be attached to each.`}
            </p>
          </fieldset>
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
            {step === 0 ? (
              <Button
                type="button"
                onClick={() => detailsValid() && setStep(1)}
                className="gap-1"
              >
                Next <ChevronRight className="h-4 w-4" />
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={goNextPerson}
                  disabled={saving}
                  className="gap-1.5"
                >
                  <UserPlus className="h-4 w-4" /> Next manpower
                </Button>
                <Button
                  type="button"
                  onClick={completeForm}
                  disabled={saving}
                  className="gap-1.5"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  Complete form
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
