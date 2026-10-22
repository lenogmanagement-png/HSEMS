import type { InspectionRecord } from "@/lib/inspection-api";

/** Saved register values remain available even when checklist retrieval fails. */
export function InspectionRecordSummary({ inspection }: { inspection: InspectionRecord }) {
  const fields = [
    ["Inspection date", inspection.inspectionDate],
    ["Inspector", inspection.ledBy || inspection.inspectedBy],
    ["Area", inspection.area],
    ["Inspection location", inspection.location],
    ["Sub-location", inspection.subLocation],
    ["Inspection findings", inspection.finding],
    ["Inspection result", inspection.result],
    ["Corrective action", inspection.correctiveActionImmediate],
    ["Corrective action due date", inspection.correctiveActionDueDate],
    ["Preventive action", inspection.preventiveAction],
    ["Preventive action due date", inspection.preventiveActionDueDate],
  ];

  return (
    <dl className="space-y-2 text-xs" aria-label="Saved inspection details">
      {fields.filter(([, value]) => value != null && value !== "").map(([label, value]) => (
        <div key={label} className="grid grid-cols-[140px_1fr] gap-2">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="whitespace-pre-wrap break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
