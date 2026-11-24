import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { trainingAttendanceApi } from "@/lib/training-attendance-api";
import {
  TRAINING_PARTICIPANT_TYPES,
  type AttendanceImportPreview,
} from "@workspace/db/hse-training";

export function TrainingAttendanceImport({
  sessionId,
  onImported,
  onClose,
}: {
  sessionId: string;
  onImported: () => void;
  onClose: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<AttendanceImportPreview | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const upload = useMutation({
    mutationFn: () => trainingAttendanceApi.previewImport(sessionId, file!),
    onSuccess: setPreview,
  });
  const confirm = useMutation({
    mutationFn: () =>
      trainingAttendanceApi.confirmImport(sessionId, file!, preview!.proof),
    onSuccess: (data) => {
      setResult(
        `Imported ${data.imported} attendance records. Skipped ${data.duplicates} duplicates and ${data.invalid} invalid rows.`,
      );
      setPreview(null);
      setFile(null);
      onImported();
    },
  });
  const busy = upload.isPending || confirm.isPending;
  return (
    <section
      aria-label="Import Attendance"
      className="rounded-xl border p-4 space-y-3"
    >
      <h3 className="font-semibold">Import Attendance</h3>
      <p className="text-sm text-muted-foreground">
        Import into this selected training only. Use one worksheet with up to
        1,000 participants (2 MB). Participant types:{" "}
        {TRAINING_PARTICIPANT_TYPES.join(", ")}. Status: Present, Absent,
        Pending or Cancelled. Format NRIC/passport cells as text to preserve
        leading zeros.
      </p>
      <a
        className="text-primary underline text-sm"
        href={`/api/hse/training/${sessionId}/attendance/import-template`}
        download
      >
        Download attendance import template (CSV, opens in Excel)
      </a>
      <label className="block text-sm">
        Attendance file (.xlsx or .csv)
        <input
          type="file"
          accept=".xlsx,.csv"
          disabled={busy}
          className="block mt-2"
          onChange={(e) => {
            const next = e.target.files?.[0] || null;
            setPreview(null);
            setResult("");
            upload.reset();
            confirm.reset();
            setError(
              next && next.size > 2 * 1024 * 1024
                ? "File must be 2 MB or smaller."
                : "",
            );
            setFile(next && next.size <= 2 * 1024 * 1024 ? next : null);
          }}
        />
      </label>
      <Button
        variant="outline"
        disabled={!file || busy}
        onClick={() => upload.mutate()}
      >
        Preview Attendance
      </Button>
      {preview && (
        <>
          <p>
            {preview.counts.valid} valid · {preview.counts.duplicate} duplicates
            · {preview.counts.invalid} invalid
          </p>
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr>
                  {[
                    "Row",
                    "Name",
                    "NRIC / Passport",
                    "Company / Position",
                    "Type",
                    "Status",
                    "Validation",
                  ].map((h) => (
                    <th className="p-2" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.row} className="border-t">
                    <td className="p-2">{r.row}</td>
                    <td className="p-2">{r.name}</td>
                    <td className="p-2">{r.identification}</td>
                    <td className="p-2">
                      {r.company} / {r.position}
                    </td>
                    <td className="p-2">{r.participantType}</td>
                    <td className="p-2">{r.status}</td>
                    <td className="p-2">
                      {r.state}: {r.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm">
            Confirm imports valid rows only. Existing attendance, including QR
            submissions, is preserved.
          </p>
          <Button
            disabled={!preview.counts.valid || busy}
            onClick={() => confirm.mutate()}
          >
            Confirm Import ({preview.counts.valid})
          </Button>
        </>
      )}
      {result && <p role="status">{result}</p>}
      {(error || upload.error || confirm.error) && (
        <p role="alert" className="text-destructive">
          {error || upload.error?.message || confirm.error?.message}
        </p>
      )}
      <Button variant="ghost" disabled={busy} onClick={onClose}>
        Close import
      </Button>
    </section>
  );
}
