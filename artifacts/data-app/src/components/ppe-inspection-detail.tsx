import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { printArea } from "@/lib/print-utils";
import { PpeInspectionDocument } from "@/components/ppe-inspection-document";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { PPE_CHECKLIST, PPE_ITEM_LABELS, ppeItemLabel } from "@/lib/ppe-checklist";
import { RefNoEditor } from "@/components/ref-no-editor";
import {
  getPpeInspection,
  ppeItemPhotoUrl,
  ppeRefNo,
  updateInspectionRefNo,
  type InspectionRecord,
} from "@/lib/inspection-api";

const COMPLIANCE_LABEL: Record<string, string> = { yes: "Yes", no: "No", na: "N/A" };
const COMPLIANCE_STYLE: Record<string, string> = {
  yes: "text-emerald-700",
  no: "text-destructive font-medium",
  na: "text-muted-foreground",
};

/**
 * A saved PPE form, read back. Grouped by person and then by checklist
 * section, in the order the form was filled — `sortOrder` on the manpower rows
 * exists for exactly this.
 */
export function PpeInspectionDetail({
  inspection,
  onOpenChange,
}: {
  inspection: InspectionRecord | null;
  onOpenChange: (v: boolean) => void;
}) {
  const { data: people, isLoading } = useQuery({
    queryKey: ["ppe-inspection", inspection?.id],
    queryFn: () => getPpeInspection(inspection!.id),
    enabled: inspection != null,
  });

  return (
    <Dialog open={inspection != null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>PPE Inspection Checklist</DialogTitle>
          <DialogDescription>
            {inspection && (
              <>
                {inspection.inspectionDate}
                {inspection.inspectionTime ? ` · ${inspection.inspectionTime}` : ""}
                {inspection.location ? ` · ${inspection.location}` : ""}
                {inspection.ledBy ? ` · led by ${inspection.ledBy}` : ""}
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {inspection && (
          <div className="flex items-center gap-2 text-xs border-b pb-2">
            <span className="text-muted-foreground">Reference No</span>
            <RefNoEditor
              value={ppeRefNo(inspection)}
              isOverridden={!!inspection.refNo?.trim()}
              onSave={(refNo) => updateInspectionRefNo(inspection.id, refNo)}
              invalidateKey={["inspections"]}
            />
          </div>
        )}

        {isLoading && <p className="text-sm text-muted-foreground py-6 text-center">Loading…</p>}
        {!isLoading && (people?.length ?? 0) === 0 && (
          <p className="text-sm text-muted-foreground py-6 text-center">
            No checklist was recorded against this inspection.
          </p>
        )}

        <div className="space-y-6">
          {people?.map((person, pIndex) => {
            const byKey = new Map(person.items.map((i) => [i.itemKey, i]));
            const noCount = person.items.filter((i) => i.compliance === "no").length;
            return (
              <div key={person.id} className="space-y-3">
                <div className="border-b pb-1.5">
                  <p className="font-medium text-sm">
                    {pIndex + 1}. {person.name}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {person.nric}
                    {person.position ? ` · ${person.position}` : ""} ·{" "}
                    {noCount === 0
                      ? "fully compliant"
                      : `${noCount} non-compliance${noCount === 1 ? "" : "s"}`}
                  </p>
                </div>

                {PPE_CHECKLIST.map((group) => (
                  <div key={group.key} className="space-y-1">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {group.title}
                    </p>
                    {group.items.map((item) => {
                      const answer = byKey.get(item.key);
                      if (!answer) return null;
                      return (
                        <div key={item.key} className="flex items-start gap-2 text-xs">
                          <span className="flex-1">{item.label}</span>
                          <span className={`w-12 shrink-0 ${COMPLIANCE_STYLE[answer.compliance]}`}>
                            {COMPLIANCE_LABEL[answer.compliance] ?? answer.compliance}
                          </span>
                          <span className="w-[160px] shrink-0 text-muted-foreground truncate" title={answer.remark ?? ""}>
                            {answer.remark || "—"}
                          </span>
                          <span className="w-[70px] shrink-0 text-right">
                            {answer.photoFileName ? (
                              <a
                                href={ppeItemPhotoUrl(answer.id)}
                                target="_blank"
                                rel="noreferrer"
                                className="text-primary hover:underline"
                              >
                                snapshot
                              </a>
                            ) : (
                              ""
                            )}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ))}

                {/* Answers filed under a question the form no longer asks
                    still have to be readable — the checklist is append-only by
                    convention, not by constraint. ppeItemLabel keeps the
                    wording of the retired question rather than showing a bare
                    key, which would tell a reader nothing. */}
                {person.items
                  .filter((i) => !PPE_ITEM_LABELS[i.itemKey])
                  .map((answer) => (
                    <div key={answer.id} className="flex items-start gap-2 text-xs">
                      <span className="flex-1 italic text-muted-foreground">
                        {ppeItemLabel(answer.itemKey)} (no longer on the form)
                      </span>
                      <span className={`w-12 shrink-0 ${COMPLIANCE_STYLE[answer.compliance]}`}>
                        {COMPLIANCE_LABEL[answer.compliance] ?? answer.compliance}
                      </span>
                      <span className="w-[160px] shrink-0 text-muted-foreground truncate">
                        {answer.remark || "—"}
                      </span>
                      <span className="w-[70px] shrink-0" />
                    </div>
                  ))}
              </div>
            );
          })}
        </div>

        {inspection && (people?.length ?? 0) > 0 && (
          <DialogFooter>
            <Button
              variant="outline"
              className="gap-1.5"
              onClick={() => setTimeout(() => printArea("ppe-inspection"), 50)}
            >
              <Printer className="w-4 h-4" /> Generate Report
            </Button>
          </DialogFooter>
        )}

        {/* Portalled to be a direct child of <body>: the print rule that lets
            this form paginate hides body's other children, and nesting it
            inside the dialog would hide it along with them. */}
        {inspection &&
          people &&
          people.length > 0 &&
          createPortal(
            <div
              className="ppe-inspection-print-area"
              style={{
                position: "fixed",
                top: 0,
                left: 0,
                opacity: 0,
                pointerEvents: "none",
                zIndex: -1,
              }}
            >
              <PpeInspectionDocument inspection={inspection} people={people} />
            </div>,
            document.body,
          )}
      </DialogContent>
    </Dialog>
  );
}
