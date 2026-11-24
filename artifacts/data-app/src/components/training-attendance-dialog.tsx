import { TrainingAttendanceImport } from "./training-attendance-import";
import { useRef, useState, type FormEvent } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { AttendanceQrCode } from "@/components/attendance-qr-code";
import {
  TrainingParticipantFields,
  emptyTrainingParticipant,
} from "@/pages/training-attendance";
import {
  trainingAttendanceApi,
  type AttendanceFilters,
} from "@/lib/training-attendance-api";
import {
  TRAINING_ATTENDANCE_STATUSES,
  TRAINING_PARTICIPANT_TYPES,
  TRAINING_RECORDED_PARTICIPANT_TYPES,
  type TrainingSession,
  type TrainingAttendee,
} from "@workspace/db/hse-training";
import { useToast } from "@/hooks/use-toast";

const selectStyle =
  "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm";
export function TrainingAttendanceDialog({
  session,
  canWrite,
  onClose,
}: {
  session: TrainingSession;
  canWrite: boolean;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const { toast } = useToast();
  const [filters, setFilters] = useState<AttendanceFilters>({});
  const [showQr, setShowQr] = useState(false);
  const [qrReady, setQrReady] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [importing, setImporting] = useState(false);
  const [manual, setManual] = useState(false);
  const [form, setForm] = useState(emptyTrainingParticipant);
  const [manualStatus, setManualStatus] = useState("Present");
  const [actionError, setActionError] = useState("");
  const [linkTarget, setLinkTarget] = useState<TrainingAttendee | null>(null);
  const data = useQuery({
    queryKey: ["hse-training", "attendance", session.id, filters],
    queryFn: () => trainingAttendanceApi.list(session.id, filters),
    refetchInterval: 5000,
  });
  const matches = useQuery({
    queryKey: ["hse-training", "manpower-matches", session.id, linkTarget?.id],
    queryFn: () => trainingAttendanceApi.matches(session.id, linkTarget!.id),
    enabled: !!linkTarget,
    retry: false,
  });
  const invalidate = () =>
    client.invalidateQueries({ queryKey: ["hse-training"] });
  const generate = useMutation({
    mutationFn: () => trainingAttendanceApi.generate(session.id),
    onSuccess: () => {
      setShowQr(true);
      void invalidate();
    },
  });
  const toggle = useMutation({
    mutationFn: (open: boolean) => trainingAttendanceApi.open(session.id, open),
    onSuccess: () => void invalidate(),
  });
  const add = useMutation({
    mutationFn: () => trainingAttendanceApi.add(session.id, form, manualStatus),
    onSuccess: () => {
      setManual(false);
      setForm(emptyTrainingParticipant());
      void invalidate();
      toast({ title: "Attendance recorded" });
    },
  });
  const status = useMutation({
    mutationFn: ({
      attendee,
      value,
    }: {
      attendee: TrainingAttendee;
      value: string;
    }) =>
      trainingAttendanceApi.status(
        session.id,
        attendee.id,
        value,
        attendee.status,
      ),
    onSuccess: () => void invalidate(),
  });
  const participantType = useMutation({
    mutationFn: ({
      attendee,
      value,
    }: {
      attendee: TrainingAttendee;
      value: string;
    }) =>
      trainingAttendanceApi.participantType(
        session.id,
        attendee.id,
        value,
        attendee.participantType,
      ),
    onSuccess: () => void invalidate(),
  });
  const link = useMutation({
    mutationFn: (manpowerId: number | null) =>
      trainingAttendanceApi.link(session.id, linkTarget!.id, manpowerId),
    onSuccess: () => {
      setLinkTarget(null);
      void invalidate();
    },
  });
  const exp = useMutation({
    mutationFn: () =>
      trainingAttendanceApi.export(
        session.id,
        `${session.referenceNo}-attendance.csv`,
        filters,
      ),
  });
  const error =
    actionError ||
    generate.error?.message ||
    toggle.error?.message ||
    add.error?.message ||
    status.error?.message ||
    participantType.error?.message ||
    link.error?.message ||
    exp.error?.message;
  const config = data.data?.registration;
  const writable = canWrite && !config?.blockedReason;
  const url = config?.attendanceUrl;
  const download = () => {
    if (!qrReady || !canvasRef.current) return;
    const a = document.createElement("a");
    a.href = canvasRef.current.toDataURL("image/png");
    a.download = `${session.referenceNo}-attendance-qr.png`;
    a.click();
  };
  const print = () => {
    if (!qrReady || !canvasRef.current) return;
    const popup = window.open("", "_blank", "width=650,height=800");
    if (!popup) {
      setActionError("Allow the print window to open, then try again.");
      return;
    }
    popup.opener = null;
    popup.document.title = `${session.referenceNo} Attendance QR`;
    const title = popup.document.createElement("h1");
    title.textContent = session.title;
    const details = popup.document.createElement("p");
    details.textContent = `${session.trainingDate} · ${session.venue}`;
    const image = popup.document.createElement("img");
    image.alt = "Training attendance QR code";
    image.width = 320;
    image.onload = () => {
      popup.focus();
      popup.print();
    };
    const caption = popup.document.createElement("p");
    caption.textContent = "Scan to record your HSE Training attendance.";
    popup.document.body.append(title, details, image, caption);
    image.src = canvasRef.current.toDataURL("image/png");
  };
  const submitManual = (event: FormEvent) => {
    event.preventDefault();
    add.mutate();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-6xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Attendance & QR · {session.title}</DialogTitle>
          <DialogDescription>
            {session.referenceNo} · {session.trainingDate} · {session.venue}
          </DialogDescription>
        </DialogHeader>
        {data.isError ? (
          <p role="alert" className="text-destructive">
            {data.error.message}
          </p>
        ) : !data.data ? (
          <p>Loading attendance…</p>
        ) : (
          <>
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="rounded-xl border p-4">
                <p className="text-sm text-muted-foreground">
                  Total registered attendees
                </p>
                <p
                  className="text-2xl font-bold"
                  data-testid="training-registered-count"
                >
                  {data.data.summary.registered}
                </p>
              </div>
              <div className="rounded-xl border p-4">
                <p className="text-sm text-muted-foreground">
                  Total confirmed attendees
                </p>
                <p
                  className="text-2xl font-bold text-[#03715A] dark:text-[#6DC6B0]"
                  data-testid="training-confirmed-count"
                >
                  {data.data.summary.confirmed}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3 text-sm">
              {TRAINING_RECORDED_PARTICIPANT_TYPES.filter(
                (type) =>
                  type !== "External Participant" ||
                  !!data.data.summary.byType[type],
              ).map((type) => (
                <span key={type} className="rounded-lg bg-muted px-3 py-2">
                  {type}: {data.data.summary.byType[type] || 0}
                </span>
              ))}
            </div>
            <section
              className="rounded-xl border p-4 space-y-4"
              aria-label="QR attendance controls"
            >
              <div className="flex flex-wrap justify-between gap-3">
                <div>
                  <h2 className="font-semibold">QR Attendance</h2>
                  <p className="text-sm text-muted-foreground">
                    {config?.attendanceOpen
                      ? "Registration is open"
                      : "Registration is closed"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {!config?.generated ? (
                    <Button
                      disabled={
                        !writable ||
                        !!config?.configurationError ||
                        generate.isPending
                      }
                      onClick={() => generate.mutate()}
                    >
                      Generate QR Code
                    </Button>
                  ) : (
                    <>
                      <Button
                        variant="outline"
                        onClick={() => setShowQr((value) => !value)}
                        disabled={!url}
                      >
                        {showQr ? "Hide QR Code" : "View QR Code"}
                      </Button>
                      <Button
                        disabled={
                          !canWrite ||
                          toggle.isPending ||
                          (!config.attendanceOpen &&
                            (!writable || !!config.configurationError))
                        }
                        onClick={() => toggle.mutate(!config.attendanceOpen)}
                      >
                        {config.attendanceOpen
                          ? "Close Attendance"
                          : "Open Attendance"}
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {config?.configurationError && (
                <p
                  role="alert"
                  className="text-sm text-amber-700 dark:text-amber-300"
                >
                  {config.configurationError}
                </p>
              )}
              {config?.blockedReason && (
                <p className="text-sm text-muted-foreground">
                  {config.blockedReason} History is retained and excluded from
                  attendance totals.
                </p>
              )}
              {showQr && url && (
                <div className="flex flex-col items-center gap-4">
                  <AttendanceQrCode
                    url={url}
                    canvasRef={canvasRef}
                    width={300}
                    margin={4}
                    onReady={setQrReady}
                  />
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button
                      variant="outline"
                      disabled={!qrReady}
                      onClick={download}
                    >
                      Download QR Code
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!qrReady}
                      onClick={print}
                    >
                      Print QR Code
                    </Button>
                    <Button
                      variant="outline"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(url);
                          setActionError("");
                          toast({ title: "Attendance link copied" });
                        } catch {
                          setActionError(
                            "Could not copy. Select and copy the attendance link displayed above.",
                          );
                        }
                      }}
                    >
                      Copy Attendance Link
                    </Button>
                    <Button variant="outline" asChild>
                      <a href={url} target="_blank" rel="noopener noreferrer">
                        Open attendance page
                      </a>
                    </Button>
                  </div>
                </div>
              )}
            </section>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <Label htmlFor="attendance-status-filter">
                  Attendance status
                </Label>
                <select
                  className={selectStyle}
                  id="attendance-status-filter"
                  value={filters.status || ""}
                  onChange={(e) =>
                    setFilters({ ...filters, status: e.target.value })
                  }
                >
                  <option value="">All statuses</option>
                  {TRAINING_ATTENDANCE_STATUSES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="attendance-type-filter">
                  Participant type filter
                </Label>
                <select
                  className={selectStyle}
                  id="attendance-type-filter"
                  value={filters.participantType || ""}
                  onChange={(e) =>
                    setFilters({ ...filters, participantType: e.target.value })
                  }
                >
                  <option value="">All types</option>
                  {TRAINING_RECORDED_PARTICIPANT_TYPES.map((s) => (
                    <option key={s} value={s}>
                      {s === "External Participant" ? `${s} (historical)` : s}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                variant="outline"
                onClick={() => exp.mutate()}
                disabled={exp.isPending}
              >
                Export Attendance (CSV)
              </Button>
              <Button
                disabled={!writable}
                onClick={() => {
                  setManual((value) => !value);
                  add.reset();
                }}
              >
                Add Manual Attendance
              </Button>
              <Button
                variant="outline"
                disabled={!writable}
                onClick={() => setImporting((v) => !v)}
              >
                Import Attendance
              </Button>
              <Button variant="ghost" onClick={() => void invalidate()}>
                Refresh attendance
              </Button>
            </div>
            {importing && (
              <TrainingAttendanceImport
                sessionId={session.id}
                onImported={() => void invalidate()}
                onClose={() => setImporting(false)}
              />
            )}
            {manual && (
              <form
                onSubmit={submitManual}
                className="rounded-xl border p-5 max-w-lg space-y-4"
              >
                <h3 className="font-semibold">Manual attendance</h3>
                <fieldset disabled={add.isPending}>
                  <TrainingParticipantFields
                    form={form}
                    setForm={setForm}
                    prefix="manual-participant"
                  />
                  <div className="mt-4">
                    <Label htmlFor="manual-attendance-status">
                      Confirmation status
                    </Label>
                    <select
                      className={selectStyle}
                      id="manual-attendance-status"
                      value={manualStatus}
                      onChange={(e) => setManualStatus(e.target.value)}
                    >
                      {["Present", "Absent", "Pending"].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                </fieldset>
                <Button type="submit" disabled={add.isPending}>
                  Save attendance
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setManual(false)}
                >
                  Cancel
                </Button>
              </form>
            )}
            <div className="overflow-x-auto border rounded-xl">
              <table className="w-full text-sm text-left">
                <thead className="bg-muted">
                  <tr>
                    {[
                      "Participant",
                      "NRIC / Passport",
                      "Company / Position",
                      "Type",
                      "Status",
                      "Registered (local time)",
                      "Manpower",
                    ].map((h) => (
                      <th className="p-3 font-medium" key={h}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.data.attendees.map((a) => (
                    <tr key={a.id} className="border-t">
                      <td className="p-3 font-medium">
                        {a.name}
                        <p className="text-xs text-muted-foreground">
                          {a.source}
                        </p>
                      </td>
                      <td className="p-3 font-mono whitespace-nowrap">
                        {a.identification}
                      </td>
                      <td className="p-3">
                        {a.company}
                        <p className="text-muted-foreground text-xs">
                          {a.position}
                        </p>
                      </td>
                      <td className="p-3">
                        <select
                          aria-label={`Participant type for ${a.name}`}
                          className={selectStyle}
                          disabled={!writable || participantType.isPending}
                          value={a.participantType}
                          onChange={(e) =>
                            participantType.mutate({
                              attendee: a,
                              value: e.target.value,
                            })
                          }
                        >
                          {a.participantType === "External Participant" && (
                            <option value="External Participant" disabled>
                              External Participant (historical)
                            </option>
                          )}
                          {TRAINING_PARTICIPANT_TYPES.map((type) => (
                            <option key={type}>{type}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-3">
                        <select
                          aria-label={`Attendance status for ${a.name}`}
                          className={selectStyle}
                          disabled={!writable || status.isPending}
                          value={a.status}
                          onChange={(e) =>
                            status.mutate({
                              attendee: a,
                              value: e.target.value,
                            })
                          }
                        >
                          {TRAINING_ATTENDANCE_STATUSES.map((s) => (
                            <option key={s}>{s}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-3 whitespace-nowrap text-xs">
                        {new Date(a.registeredAt).toLocaleString()}
                      </td>
                      <td className="p-3">
                        {a.manpowerId ? (
                          <span>Linked #{a.manpowerId}</span>
                        ) : (
                          <span className="text-muted-foreground">
                            Unlinked
                          </span>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!writable}
                          onClick={() => {
                            setLinkTarget(a);
                            link.reset();
                          }}
                        >
                          Match manpower
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!data.data.attendees.length && (
                <p className="text-center text-muted-foreground p-8">
                  No attendance submissions match these filters.
                </p>
              )}
            </div>
            {linkTarget && (
              <section className="rounded-xl border p-4 space-y-3">
                <h3 className="font-semibold">
                  Manpower matches for {linkTarget.name}
                </h3>
                <p className="text-sm text-muted-foreground">
                  Only active profiles with the same NRIC/passport are shown.
                  Verify the participant before linking.
                </p>
                {matches.isLoading ? (
                  <p>Finding matches…</p>
                ) : matches.error ? (
                  <p role="alert" className="text-destructive">
                    {matches.error.message}
                  </p>
                ) : !matches.data?.length ? (
                  <p>
                    No matching manpower record found. External participants may
                    remain unlinked.
                  </p>
                ) : (
                  matches.data.map((m) => (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center gap-3"
                    >
                      <span>
                        {m.name} · {m.position}
                      </span>
                      <Button
                        variant="outline"
                        disabled={link.isPending}
                        onClick={() => link.mutate(m.id)}
                      >
                        Link #{m.id}
                      </Button>
                    </div>
                  ))
                )}
                {linkTarget.manpowerId && (
                  <Button
                    variant="outline"
                    disabled={link.isPending}
                    onClick={() => link.mutate(null)}
                  >
                    Remove link
                  </Button>
                )}
                <Button variant="ghost" onClick={() => setLinkTarget(null)}>
                  Close matches
                </Button>
              </section>
            )}
            <p className="text-xs text-muted-foreground">
              Updates every 5 seconds. Confirmed totals count Present attendees;
              cancelled entries and cancelled/archived sessions are excluded. QR
              self-registration records Present attendance; authorized HSE
              personnel can correct its status. Export uses the selected
              attendance filters. Planned participants remain separate
              estimates.
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
