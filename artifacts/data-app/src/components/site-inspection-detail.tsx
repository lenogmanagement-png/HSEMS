import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { printArea } from "@/lib/print-utils";
import { SiteInspectionDocument } from "@/components/site-inspection-document";
import { SITE_CHECKLIST, SITE_ITEM_LABELS } from "@/lib/site-inspection-checklist";
import { InspectionRecordSummary } from "@/components/inspection-record-summary";
import {
  getSiteInspection,
  siteFindingPhotoUrl,
  siteRefNo,
  type InspectionRecord,
} from "@/lib/inspection-api";

const COMPLIANCE_LABEL: Record<string, string> = { yes: "Yes", no: "No", na: "N/A" };
const COMPLIANCE_STYLE: Record<string, string> = {
  yes: "text-emerald-700",
  no: "text-destructive font-medium",
  na: "text-muted-foreground",
};

/** A saved site inspection, read back: worksite checklist then audit findings. */
export function SiteInspectionDetail({
  inspection,
  onOpenChange,
}: {
  inspection: InspectionRecord | null;
  onOpenChange: (v: boolean) => void;
}) {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["site-inspection", inspection?.id],
    queryFn: () => getSiteInspection(inspection!.id),
    enabled: inspection != null,
    retry: false,
  });

  const items = data?.items ?? [];
  const findings = data?.findings ?? [];
  const byKey = new Map(items.map((i) => [i.itemKey, i]));
  const orphans = items.filter((i) => !SITE_ITEM_LABELS[i.itemKey]);

  return (
    <Dialog open={inspection != null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Site Inspection</DialogTitle>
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
            <span className="font-medium tabular-nums">{siteRefNo(inspection)}</span>
          </div>
        )}

        {inspection && <InspectionRecordSummary inspection={inspection} />}
        {inspection && <div className="text-sm whitespace-pre-wrap break-words">
          <span className="font-medium">Project Title: </span>{inspection.projectTitle?.trim() || "—"}
        </div>}
        {isLoading && (
          <p className="text-sm text-muted-foreground py-6 text-center">Loading…</p>
        )}
        {isError && (
          <div role="alert" className="text-sm text-destructive py-4 space-y-2">
            <p>Unable to load the checklist. This does not establish whether historical responses exist.</p>
            <p>{error instanceof Error ? error.message : "Checklist request failed."}</p>
            <Button variant="outline" onClick={() => refetch()}>Retry checklist</Button>
          </div>
        )}
        {!isLoading && !isError && data && items.length === 0 && findings.length === 0 && (
          <p className="text-sm text-muted-foreground py-6 text-center">
            No checklist responses were returned for this inspection from the current data source.
            The saved inspection details are shown above.
          </p>
        )}

        {items.length > 0 && (
          <div className="space-y-3">
            {SITE_CHECKLIST.map((group) => (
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
                      <span
                        className="w-[180px] shrink-0 text-muted-foreground truncate"
                        title={answer.remark ?? ""}
                      >
                        {answer.remark || "—"}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
            {orphans.map((answer) => (
              <div key={answer.id} className="flex items-start gap-2 text-xs">
                <span className="flex-1 italic text-muted-foreground">
                  {answer.itemKey} (item no longer on the form)
                </span>
                <span className={`w-12 shrink-0 ${COMPLIANCE_STYLE[answer.compliance]}`}>
                  {COMPLIANCE_LABEL[answer.compliance] ?? answer.compliance}
                </span>
                <span className="w-[180px] shrink-0 text-muted-foreground truncate">
                  {answer.remark || "—"}
                </span>
              </div>
            ))}
          </div>
        )}

        {findings.length > 0 && (
          <div className="space-y-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground border-b pb-1">
              Audit Findings
            </p>
            {/* Two across, as the printed form lays them out. */}
            <div className="grid grid-cols-2 gap-3">
              {findings.map((f, index) => (
                <div key={f.id} className="border rounded-md p-2.5 space-y-1.5 text-xs">
                  <p className="font-medium">
                    Finding {index + 1}
                    <span className="ml-2 text-[10px] text-muted-foreground capitalize">
                      {f.status}
                    </span>
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {[f.location, f.findingDate].filter(Boolean).join(" · ") || "—"}
                  </p>
                  <p>{f.finding}</p>
                  <PhotoRow photos={f.photos} kind="finding" />
                  {f.correctiveAction && (
                    <>
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Corrective action
                      </p>
                      <p>{f.correctiveAction}</p>
                      <PhotoRow photos={f.photos} kind="corrective" />
                    </>
                  )}
                  <p className="text-[11px] text-muted-foreground">
                    Issued by {f.issuedBy || "—"} · Action party {f.actionParty || "—"}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {inspection && (items.length > 0 || findings.length > 0) && (
          <DialogFooter>
            <Button
              variant="outline"
              className="gap-1.5"
              onClick={() => setTimeout(() => printArea("site-inspection"), 50)}
            >
              <Printer className="w-4 h-4" /> Generate Report
            </Button>
          </DialogFooter>
        )}

        {/* Portalled to be a direct child of <body>: the print rule that lets
            this form paginate hides body's other children. */}
        {inspection &&
          (items.length > 0 || findings.length > 0) &&
          createPortal(
            <div
              className="site-inspection-print-area"
              style={{
                position: "fixed",
                top: 0,
                left: 0,
                opacity: 0,
                pointerEvents: "none",
                zIndex: -1,
              }}
            >
              <SiteInspectionDocument
                inspection={inspection}
                items={items}
                findings={findings}
              />
            </div>,
            document.body,
          )}
      </DialogContent>
    </Dialog>
  );
}

function PhotoRow({
  photos,
  kind,
}: {
  photos: { id: number; kind: string }[];
  kind: "finding" | "corrective";
}) {
  const list = photos.filter((p) => p.kind === kind);
  if (list.length === 0) return null;
  return (
    <div className="flex gap-1.5">
      {list.map((p) => (
        <a key={p.id} href={siteFindingPhotoUrl(p.id)} target="_blank" rel="noreferrer">
          <img
            src={siteFindingPhotoUrl(p.id)}
            alt=""
            className="h-14 w-20 object-cover rounded border"
          />
        </a>
      ))}
    </div>
  );
}
