import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import {
  Users,
  Plus,
  Printer,
  QrCode,
  Trash2,
  Upload,
  Loader2,
  Lock,
  Unlock,
  Copy,
  ImageIcon,
  RefreshCw,
  UserPlus,
  History,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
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
import { useAuth } from "@/components/auth-provider";
import { HseImportDialog } from "@/components/hse-import-dialog";
import { TOOLBOX_IMPORT_COLUMNS, canImportHse } from "@/lib/hse-import-columns";
import { printArea } from "@/lib/print-utils";
import { RefNoEditor } from "@/components/ref-no-editor";
import { ToolboxMeetingDocument } from "@/components/toolbox-meeting-document";
import {
  listToolboxMeetings,
  createToolboxMeeting,
  updateToolboxMeeting,
  deleteToolboxMeeting,
  deleteToolboxAttendee,
  uploadToolboxPhotos,
  deleteToolboxPhoto,
  toolboxPhotoUrl,
  attendanceUrl,
  toolboxRefNo,
  updateToolboxRefNo,
  fullLocation,
  DEFAULT_TOOLBOX_TITLE,
  MANPOWER_TYPE_LABELS,
  countToolboxCategories,
  createManualToolboxMeeting,
  addToolboxAttendees,
  type ManpowerType,
  type ManualToolboxAttendee,
  type ToolboxMeeting,
} from "@/lib/toolbox-api";

/** Matches MAX_PHOTOS_PER_MEETING in routes/hseToolbox.ts. */
const MAX_PHOTOS = 3;

const EMPTY = {
  meetingDate: new Date().toISOString().slice(0, 10),
  meetingTime: "",
  location: "",
  subLocation: "",
  // Prefilled with the paper form's fixed wording, which is right for most
  // briefings and can be typed over for the rest.
  title: DEFAULT_TOOLBOX_TITLE,
  // Starts as one empty row so the field looks like a normal input; more are
  // added on demand.
  topics: [""],
  ledBy: "",
  wlWs: "",
};

type MeetingForm = typeof EMPTY;

/**
 * A participant being typed in, as the form holds it: every field a string,
 * because that is what an `<Input>` gives back. Blanks become nulls on the
 * way to the API.
 */
type ParticipantDraft = {
  name: string;
  nric: string;
  position: string;
  company: string;
  manpowerType: ManpowerType;
};

const EMPTY_PARTICIPANT: ParticipantDraft = {
  name: "",
  nric: "",
  position: "",
  company: "",
  manpowerType: "contract",
};

/**
 * Only the named rows survive: a spare blank row left open at the bottom of
 * the list is how people stop typing, not something to reject. NRIC and the
 * rest are optional — an old paper sheet often carries nothing but names.
 */
function toApiAttendees(rows: ParticipantDraft[]): ManualToolboxAttendee[] {
  return rows
    .filter((r) => r.name.trim())
    .map((r) => ({
      name: r.name.trim(),
      nric: r.nric.trim() || null,
      position: r.position.trim() || null,
      company: r.company.trim() || null,
      manpowerType: r.manpowerType,
    }));
}

/**
 * The participant list an HSE super admin types by hand, in place of the QR
 * sign-in. Laid out as one row per person rather than a table so it stays
 * usable in a dialog and on a narrow screen.
 */
function ParticipantRows({
  rows,
  onChange,
}: {
  rows: ParticipantDraft[];
  onChange: (rows: ParticipantDraft[]) => void;
}) {
  const set = (i: number, patch: Partial<ParticipantDraft>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={i} className="flex items-start gap-1.5">
          <span className="text-[11px] text-muted-foreground w-4 shrink-0 tabular-nums pt-2.5">
            {i + 1}.
          </span>
          <div className="grid grid-cols-2 gap-1.5 flex-1 min-w-0">
            <Input
              className="h-8 text-xs"
              placeholder="Name"
              value={r.name}
              onChange={(e) => set(i, { name: e.target.value })}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                // Same rule as the topic rows: Enter adds the next one.
                e.preventDefault();
                onChange([
                  ...rows.slice(0, i + 1),
                  { ...EMPTY_PARTICIPANT },
                  ...rows.slice(i + 1),
                ]);
              }}
            />
            <Input
              className="h-8 text-xs"
              placeholder="NRIC (optional)"
              value={r.nric}
              onChange={(e) => set(i, { nric: e.target.value })}
            />
            <Input
              className="h-8 text-xs"
              placeholder="Position (optional)"
              value={r.position}
              onChange={(e) => set(i, { position: e.target.value })}
            />
            <div className="flex gap-1.5">
              <Input
                className="h-8 text-xs"
                placeholder="Company (optional)"
                value={r.company}
                onChange={(e) => set(i, { company: e.target.value })}
              />
              <Select
                value={r.manpowerType}
                onValueChange={(v) =>
                  set(i, { manpowerType: v as ManpowerType })
                }
              >
                <SelectTrigger
                  aria-label="Attendee Category"
                  className="min-h-8 h-auto text-xs w-[9rem] max-w-full shrink-0 [&_span]:whitespace-normal [&_span]:text-left"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(MANPOWER_TYPE_LABELS) as ManpowerType[]).map(
                    (t) => (
                      <SelectItem key={t} value={t} className="text-xs">
                        {MANPOWER_TYPE_LABELS[t]}
                      </SelectItem>
                    ),
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>
          {rows.length > 1 && (
            <button
              type="button"
              onClick={() => onChange(rows.filter((_, j) => j !== i))}
              className="text-muted-foreground hover:text-destructive shrink-0 pt-2"
              title="Remove participant"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ))}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 text-xs gap-1"
        onClick={() => onChange([...rows, { ...EMPTY_PARTICIPANT }])}
      >
        <Plus className="w-3 h-3" /> Add participant
      </Button>
    </div>
  );
}

/**
 * How a meeting is named everywhere in the UI: Location - Date - Time - Led By.
 * Blank parts are dropped rather than left as empty gaps, so a meeting with
 * only a date still reads cleanly.
 */
function meetingTitle(m: {
  location: string | null;
  subLocation: string | null;
  meetingDate: string;
  meetingTime: string | null;
  ledBy: string | null;
}): string {
  const parts = [
    fullLocation(m),
    longDate(m.meetingDate),
    m.meetingTime,
    m.ledBy,
  ]
    .map((p) => (p ?? "").trim())
    .filter(Boolean);
  return parts.join(" - ") || "Toolbox meeting";
}

function longDate(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-MY", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/**
 * The QR the crew scans. Rendered to a canvas locally rather than fetched
 * from an image service — the URL embeds the meeting's attendance token, and
 * that should not travel to a third party.
 */
function AttendanceQr({ token }: { token: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const url = attendanceUrl(token);

  useEffect(() => {
    if (!canvasRef.current) return;
    QRCode.toCanvas(canvasRef.current, url, {
      width: 220,
      margin: 1,
      errorCorrectionLevel: "M",
    }).catch(() => {
      /* A failed render just leaves the canvas blank; the link below still works. */
    });
  }, [url]);

  return (
    <div className="flex flex-col items-center gap-2">
      <canvas ref={canvasRef} className="rounded-md border bg-white p-2" />
      <p className="text-[10px] text-muted-foreground break-all text-center max-w-[260px]">
        {url}
      </p>
    </div>
  );
}

/**
 * The meeting's own fields, shared by the two dialogs that write them: the
 * one that opens a briefing about to happen, and the one that records a
 * briefing that already did. Same fields, same order, so the backfill form is
 * the form people already know.
 */
function MeetingFields({
  form,
  setForm,
}: {
  form: MeetingForm;
  setForm: (f: MeetingForm) => void;
}) {
  // One ref per topic input, so Enter can focus the row it just created.
  const topicRefs = useRef<(HTMLInputElement | null)[]>([]);
  return (
    <div className="grid grid-cols-2 gap-3 py-1">
      <div className="space-y-1">
        <Label className="text-xs">Date</Label>
        <Input
          type="date"
          className="h-9"
          value={form.meetingDate}
          onChange={(e) => setForm({ ...form, meetingDate: e.target.value })}
        />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Time</Label>
        <Input
          className="h-9"
          placeholder="e.g. 0700"
          value={form.meetingTime}
          onChange={(e) => setForm({ ...form, meetingTime: e.target.value })}
        />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Location</Label>
        <Input
          className="h-9"
          placeholder="e.g. PCMSB Plant 1"
          value={form.location}
          onChange={(e) => setForm({ ...form, location: e.target.value })}
        />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Sub Location</Label>
        <Input
          className="h-9"
          placeholder="e.g. Workshop"
          value={form.subLocation}
          onChange={(e) =>
            setForm({ ...form, subLocation: e.target.value })
          }
        />
      </div>
      <div className="space-y-1 col-span-2">
        <Label className="text-xs">Title</Label>
        <Input
          className="h-9"
          placeholder={DEFAULT_TOOLBOX_TITLE}
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
        />
      </div>
      <div className="space-y-1.5 col-span-2">
        <Label className="text-xs">Topics</Label>
        {form.topics.map((t, i) => (
          <div key={i} className="flex items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground w-4 shrink-0 tabular-nums">
              {i + 1}.
            </span>
            <Input
              ref={(el) => {
                topicRefs.current[i] = el;
              }}
              className="h-9"
              placeholder={
                i === 0 ? "What the briefing covered" : "Another topic"
              }
              value={t}
              onChange={(e) => {
                const next = [...form.topics];
                next[i] = e.target.value;
                setForm({ ...form, topics: next });
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                // Enter is "next topic", not "submit the dialog" —
                // typing a list should never need the mouse.
                e.preventDefault();
                const next = [...form.topics];
                next.splice(i + 1, 0, "");
                setForm({ ...form, topics: next });
                // After the new row renders, put the caret in it.
                window.setTimeout(() => topicRefs.current[i + 1]?.focus(), 0);
              }}
            />
            {form.topics.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setForm({
                    ...form,
                    topics: form.topics.filter((_, j) => j !== i),
                  })
                }
                className="text-muted-foreground hover:text-destructive shrink-0"
                title="Remove topic"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ))}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs gap-1"
          onClick={() => setForm({ ...form, topics: [...form.topics, ""] })}
        >
          <Plus className="w-3 h-3" /> Add topic
        </Button>
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Led By</Label>
        <Input
          className="h-9"
          value={form.ledBy}
          onChange={(e) => setForm({ ...form, ledBy: e.target.value })}
        />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">WL / WS</Label>
        <Input
          className="h-9"
          placeholder="Work leader / supervisor"
          value={form.wlWs}
          onChange={(e) => setForm({ ...form, wlWs: e.target.value })}
        />
      </div>
    </div>
  );
}

function MeetingDetail({
  meeting,
  isRefreshing,
  onRefresh,
  onClose,
}: {
  meeting: ToolboxMeeting;
  isRefreshing: boolean;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const invalidate = () =>
    qc.invalidateQueries({ queryKey: ["toolbox-meetings"] });
  // Mirrors requireHseSuperAdmin on the manual-entry endpoints: adding names
  // by hand bypasses the sign-in that normally produces the register, so the
  // control is not offered to anyone who would only be refused.
  const canEnterByHand = canImportHse(user?.role);
  const [added, setAdded] = useState<ParticipantDraft[]>([
    { ...EMPTY_PARTICIPANT },
  ]);

  const toggleAttendance = useMutation({
    mutationFn: () =>
      updateToolboxMeeting(meeting.id, {
        attendanceOpen: !meeting.attendanceOpen,
      }),
    onSuccess: invalidate,
    onError: (e: unknown) =>
      toast({
        title: "Could not update",
        description: String(e),
        variant: "destructive",
      }),
  });

  const removeAttendee = useMutation({
    mutationFn: deleteToolboxAttendee,
    onSuccess: invalidate,
  });

  const addAttendees = useMutation({
    mutationFn: () => addToolboxAttendees(meeting.id, toApiAttendees(added)),
    onSuccess: (_data, _v) => {
      invalidate();
      setAdded([{ ...EMPTY_PARTICIPANT }]);
      toast({ title: "Participants added" });
    },
    onError: (e: unknown) =>
      toast({
        title: "Could not add participants",
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      }),
  });

  const uploadPhotos = useMutation({
    mutationFn: (files: File[]) => uploadToolboxPhotos(meeting.id, files),
    onSuccess: () => {
      invalidate();
      toast({ title: "Photos uploaded" });
    },
    onError: (e: unknown) =>
      toast({
        title: "Upload failed",
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      }),
  });

  const removePhoto = useMutation({
    mutationFn: deleteToolboxPhoto,
    onSuccess: invalidate,
  });

  // Mirrors MAX_PHOTOS_PER_MEETING on the server, which is what enforces it —
  // the printed form has room for one row of three.
  const photoRoom = MAX_PHOTOS - (meeting.photos ?? []).length;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{meetingTitle(meeting)}</DialogTitle>
          <DialogDescription>
            {(meeting.topics ?? []).length} topic
            {(meeting.topics ?? []).length === 1 ? "" : "s"}
            {meeting.wlWs ? ` · WL/WS ${meeting.wlWs}` : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2 text-xs border-b pb-2">
          <span className="text-muted-foreground">Reference No</span>
          <RefNoEditor
            value={toolboxRefNo(meeting)}
            isOverridden={!!meeting.refNo?.trim()}
            onSave={(refNo) => updateToolboxRefNo(meeting.id, refNo)}
            invalidateKey={["toolbox-meetings"]}
          />
        </div>

        {(meeting.topics ?? []).length > 1 && (
          <div className="rounded-md border bg-muted/30 px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground mb-1">
              Topics covered ({(meeting.topics ?? []).length})
            </p>
            <ol className="list-decimal list-inside space-y-0.5">
              {(meeting.topics ?? []).map((t, i) => (
                <li key={i} className="text-xs">
                  {t}
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-5 py-1">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Attendance QR
              </p>
              <Badge variant={meeting.attendanceOpen ? "default" : "secondary"}>
                {meeting.attendanceOpen ? "Open" : "Closed"}
              </Badge>
            </div>
            <AttendanceQr token={meeting.attendanceToken} />
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                className="flex-1 gap-1.5"
                onClick={() => {
                  navigator.clipboard
                    .writeText(attendanceUrl(meeting.attendanceToken))
                    .then(() => toast({ title: "Link copied" }))
                    .catch(() =>
                      toast({
                        title: "Could not copy",
                        variant: "destructive",
                      }),
                    );
                }}
              >
                <Copy className="w-3.5 h-3.5" /> Copy link
              </Button>
              <Button
                size="sm"
                variant={meeting.attendanceOpen ? "outline" : "default"}
                className="flex-1 gap-1.5"
                disabled={toggleAttendance.isPending}
                onClick={() => toggleAttendance.mutate()}
              >
                {meeting.attendanceOpen ? (
                  <>
                    <Lock className="w-3.5 h-3.5" /> Close
                  </>
                ) : (
                  <>
                    <Unlock className="w-3.5 h-3.5" /> Reopen
                  </>
                )}
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Show this to the crew before the briefing. Scanning it opens a
              form asking for name, NRIC and position — no login needed.
              Closing attendance stops further sign-ins.
            </p>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Signed in ({meeting.attendees.length})
              </p>
              <button
                onClick={onRefresh}
                title="Check for new sign-ins"
                className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
              >
                <RefreshCw
                  className={`w-3 h-3 ${isRefreshing ? "animate-spin" : ""}`}
                />
                Refresh
              </button>
            </div>
            <p className="text-[10px] text-muted-foreground -mt-1">
              Updates automatically every few seconds while this is open.
            </p>
            <dl
              aria-label="Attendance by Attendee Category"
              className="grid grid-cols-2 gap-2 text-[11px]"
            >
              {countToolboxCategories(meeting.attendees).map(
                ({ value, label, count }) => (
                  <div
                    key={value}
                    className="flex items-center justify-between gap-2 rounded-md border p-2"
                  >
                    <dt>{label}</dt>
                    <dd className="font-semibold tabular-nums">{count}</dd>
                  </div>
                ),
              )}
            </dl>
            {meeting.attendees.length === 0 ? (
              <p className="text-xs text-muted-foreground border rounded-md p-4 text-center">
                Nobody has signed in yet.
              </p>
            ) : (
              <div className="border rounded-md divide-y max-h-[260px] overflow-y-auto">
                {meeting.attendees.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center gap-2 px-2.5 py-1.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-medium truncate">{a.name}</p>
                      <p className="text-[10px] text-muted-foreground truncate">
                        {/* Joined rather than concatenated with separators
                            baked in: a hand-entered participant can have no
                            NRIC, and a leading " · " reads as a missing
                            field rather than an absent one. "recorded"
                            covers both a QR sign-in and a name typed in
                            afterwards. */}
                        {[
                          a.nric,
                          a.position,
                          a.company,
                          a.registeredAt
                            ? `recorded ${new Date(
                                a.registeredAt,
                              ).toLocaleTimeString("en-MY", {
                                hour: "2-digit",
                                minute: "2-digit",
                                hour12: false,
                              })}`
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <Badge
                      variant="secondary"
                      aria-label={`Attendee Category: ${MANPOWER_TYPE_LABELS[a.manpowerType] ?? a.manpowerType}`}
                      className="text-[9px] px-1.5 py-0 shrink-0 max-w-[8rem] whitespace-normal text-center"
                    >
                      {MANPOWER_TYPE_LABELS[a.manpowerType] ??
                        a.manpowerType ??
                        "Contract Manpower"}
                    </Badge>
                    <button
                      onClick={() => removeAttendee.mutate(a.id)}
                      title="Remove"
                      className="text-muted-foreground hover:text-destructive shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {canEnterByHand && (
          <div className="space-y-2 border-t pt-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Add participants by hand
            </p>
            <p className="text-[11px] text-muted-foreground -mt-1">
              For the paper sheet handed in after the QR was closed, or anyone
              whose phone would not scan. Only the name is required.
            </p>
            <ParticipantRows rows={added} onChange={setAdded} />
            <Button
              size="sm"
              className="gap-1.5"
              disabled={
                addAttendees.isPending || toApiAttendees(added).length === 0
              }
              onClick={() => addAttendees.mutate()}
            >
              {addAttendees.isPending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <UserPlus className="w-3.5 h-3.5" />
              )}
              Add {toApiAttendees(added).length || ""} to attendance
            </Button>
          </div>
        )}

        <div className="space-y-2 border-t pt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Photographic evidence ({(meeting.photos ?? []).length} of{" "}
            {MAX_PHOTOS})
          </p>
          {meeting.photos.length > 0 && (
            <div className="grid grid-cols-4 gap-2">
              {meeting.photos.map((p) => (
                <div key={p.id} className="relative group">
                  <img
                    src={toolboxPhotoUrl(p.id)}
                    alt={p.originalName}
                    className="w-full h-20 object-cover rounded-md border"
                  />
                  <button
                    onClick={() => removePhoto.mutate(p.id)}
                    className="absolute top-1 right-1 bg-background/90 rounded p-0.5 text-muted-foreground hover:text-destructive"
                    title="Remove photo"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                // Trimmed here as well as refused by the server, so picking
                // five images uploads the first three rather than failing.
                const files = Array.from(e.target.files).slice(0, photoRoom);
                e.target.value = "";
                if (files.length > 0) uploadPhotos.mutate(files);
              }
            }}
          />
          <Button
            variant="outline"
            size="sm"
            className="w-full gap-1.5"
            disabled={uploadPhotos.isPending || photoRoom <= 0}
            onClick={() => fileRef.current?.click()}
          >
            {uploadPhotos.isPending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            {photoRoom <= 0
              ? `Maximum ${MAX_PHOTOS} photos — remove one to add another`
              : "Upload photos"}
          </Button>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            className="gap-1.5"
            onClick={() => setTimeout(() => printArea("toolbox-meeting"), 50)}
          >
            <Printer className="w-4 h-4" /> Generate Report
          </Button>
        </DialogFooter>

        {/* Portalled to be a direct child of <body>: the print rule that
            gives this form its page break hides body's other children, and
            nesting it inside the dialog would hide it along with them. */}
        {createPortal(
          <div
            className="toolbox-meeting-print-area"
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              opacity: 0,
              pointerEvents: "none",
              zIndex: -1,
            }}
          >
            <ToolboxMeetingDocument meeting={meeting} />
          </div>,
          document.body,
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function HseToolboxPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  /**
   * Anything that adds or removes a meeting moves the HSE MS dashboard's
   * Toolbox Meetings count and its leading-indicator trend, so both caches
   * are dropped together. Attendees and photos are not on that dashboard and
   * deliberately do not invalidate it.
   */
  const invalidateMeetings = () => {
    qc.invalidateQueries({ queryKey: ["toolbox-meetings"] });
    qc.invalidateQueries({ queryKey: ["hse-dashboard"] });
  };
  const { user } = useAuth();
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [openId, setOpenId] = useState<number | null>(null);
  // Backfilling and importing both write an attendance register directly, so
  // both stop at the HSE super admins — the same pair canImportHse already
  // draws the line at for every other HSE module.
  const canBackfill = canImportHse(user?.role);
  const [backfillOpen, setBackfillOpen] = useState(false);
  const [backfill, setBackfill] = useState(EMPTY);
  const [participants, setParticipants] = useState<ParticipantDraft[]>([
    { ...EMPTY_PARTICIPANT },
  ]);
  const [importOpen, setImportOpen] = useState(false);

  const {
    data: meetings = [],
    isLoading,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ["toolbox-meetings"],
    queryFn: listToolboxMeetings,
    // Attendance arrives from other people's phones while this screen is
    // open, and the app disables refetch-on-focus globally, so a detail view
    // would otherwise sit on the snapshot it loaded with. Poll only while a
    // meeting is actually open — the list itself doesn't change on its own.
    refetchInterval: openId != null ? 5000 : false,
  });

  const create = useMutation({
    mutationFn: () =>
      createToolboxMeeting({
        meetingDate: form.meetingDate,
        meetingTime: form.meetingTime.trim() || null,
        location: form.location.trim() || null,
        subLocation: form.subLocation.trim() || null,
        title: form.title.trim() || null,
        // Blank rows are dropped rather than rejected — leaving a spare row
        // open and hitting save is normal.
        topics: form.topics.map((t) => t.trim()).filter(Boolean),
        ledBy: form.ledBy.trim() || null,
        wlWs: form.wlWs.trim() || null,
      }),
    onSuccess: (created) => {
      invalidateMeetings();
      setCreateOpen(false);
      setForm(EMPTY);
      // Straight into the detail view — the QR is the whole point of having
      // created it, and it is needed within seconds of the briefing starting.
      setOpenId(created.id);
    },
    onError: (e: unknown) =>
      toast({
        title: "Could not create",
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      }),
  });

  const recordPast = useMutation({
    mutationFn: () =>
      createManualToolboxMeeting({
        meetingDate: backfill.meetingDate,
        meetingTime: backfill.meetingTime.trim() || null,
        location: backfill.location.trim() || null,
        subLocation: backfill.subLocation.trim() || null,
        title: backfill.title.trim() || null,
        topics: backfill.topics.map((t) => t.trim()).filter(Boolean),
        ledBy: backfill.ledBy.trim() || null,
        wlWs: backfill.wlWs.trim() || null,
        attendees: toApiAttendees(participants),
      }),
    onSuccess: (created) => {
      invalidateMeetings();
      setBackfillOpen(false);
      toast({
        title: "Past meeting recorded",
        description: `${created.attendees.length} participant${
          created.attendees.length === 1 ? "" : "s"
        } recorded. Attendance is closed — reopen it only if the QR is still wanted.`,
      });
      setOpenId(created.id);
    },
    onError: (e: unknown) =>
      toast({
        title: "Could not record",
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      }),
  });

  const remove = useMutation({
    mutationFn: deleteToolboxMeeting,
    onSuccess: () => {
      invalidateMeetings();
      toast({ title: "Meeting deleted" });
    },
  });

  const openMeeting = meetings.find((m) => m.id === openId) ?? null;

  return (
    <div className="p-6 space-y-5 max-w-[1400px] mx-auto">
      <div className="flex items-center gap-2.5 flex-wrap">
        <Users className="w-5 h-5 text-primary" />
        <h1 className="font-display text-[22px] font-bold uppercase tracking-[0.16em] leading-none">
          Toolbox Meeting
        </h1>
        <div className="ml-auto flex items-center gap-2 flex-wrap">
          {canBackfill && (
            <>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => setImportOpen(true)}
              >
                <Upload className="w-3.5 h-3.5" /> Import
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => {
                  // Dated yesterday, not today: this form exists for
                  // briefings that already happened, and today's date is the
                  // one thing about it that is almost certainly wrong.
                  const d = new Date();
                  d.setDate(d.getDate() - 1);
                  setBackfill({
                    ...EMPTY,
                    meetingDate: d.toISOString().slice(0, 10),
                  });
                  setParticipants([{ ...EMPTY_PARTICIPANT }]);
                  setBackfillOpen(true);
                }}
              >
                <History className="w-3.5 h-3.5" /> Record Past Meeting
              </Button>
            </>
          )}
          <Button
            size="sm"
            className="gap-1.5"
            onClick={() => {
              setForm(EMPTY);
              setCreateOpen(true);
            }}
          >
            <Plus className="w-3.5 h-3.5" /> Register Toolbox Meeting
          </Button>
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground py-10 text-center">Loading…</p>
      ) : meetings.length === 0 ? (
        <div className="border rounded-lg p-10 text-center text-muted-foreground text-sm">
          <Users className="w-8 h-8 mx-auto mb-2 text-muted-foreground/40" />
          <p>No toolbox meetings recorded yet.</p>
        </div>
      ) : (
        <div className="border rounded-lg divide-y">
          {meetings.map((m) => (
            <div key={m.id} className="flex items-center gap-3 px-4 py-3">
              <button
                className="flex-1 text-left min-w-0"
                onClick={() => setOpenId(m.id)}
              >
                <p className="text-sm font-medium truncate">{meetingTitle(m)}</p>
                <p className="text-xs text-muted-foreground mt-0.5 truncate">
                  {(m.topics ?? []).join(" · ") || "No topics recorded"}
                </p>
              </button>
              <div className="flex items-center gap-2 shrink-0">
                <Badge variant="secondary" className="gap-1">
                  <Users className="w-3 h-3" />
                  {m.attendees.length}
                </Badge>
                {m.photos.length > 0 && (
                  <Badge variant="secondary" className="gap-1">
                    <ImageIcon className="w-3 h-3" />
                    {m.photos.length}
                  </Badge>
                )}
                {m.attendanceOpen && (
                  <Badge variant="default" className="gap-1">
                    <QrCode className="w-3 h-3" /> Open
                  </Badge>
                )}
                <button
                  onClick={() => {
                    if (
                      window.confirm(
                        `Delete "${meetingTitle(m)}"? Its attendance list and photos go with it.`,
                      )
                    ) {
                      remove.mutate(m.id);
                    }
                  }}
                  title="Delete meeting"
                  className="text-muted-foreground hover:text-destructive p-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Register Toolbox Meeting</DialogTitle>
            <DialogDescription>
              Once saved you get a QR code for the crew to sign in with.
            </DialogDescription>
          </DialogHeader>
          <MeetingFields form={form} setForm={setForm} />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={
                !form.topics.some((t) => t.trim()) ||
                !form.meetingDate ||
                create.isPending
              }
              onClick={() => create.mutate()}
            >
              {create.isPending ? "Saving…" : "Save & show QR"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {canBackfill && (
        <Dialog open={backfillOpen} onOpenChange={setBackfillOpen}>
          <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Record Past Toolbox Meeting</DialogTitle>
              <DialogDescription>
                For briefings held before this system, entered from the paper
                form. Participants are typed in here instead of scanning, and
                attendance is saved closed so no QR sign-in can be added later.
              </DialogDescription>
            </DialogHeader>
            <MeetingFields form={backfill} setForm={setBackfill} />
            <div className="space-y-1.5 border-t pt-3">
              <Label className="text-xs">
                Participants ({toApiAttendees(participants).length})
              </Label>
              <p className="text-[11px] text-muted-foreground">
                Name is all that is required — an old attendance sheet often
                carries nothing else.
              </p>
              <ParticipantRows
                rows={participants}
                onChange={setParticipants}
              />
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setBackfillOpen(false)}>
                Cancel
              </Button>
              <Button
                disabled={
                  !backfill.topics.some((t) => t.trim()) ||
                  !backfill.meetingDate ||
                  recordPast.isPending
                }
                onClick={() => recordPast.mutate()}
              >
                {recordPast.isPending ? "Saving…" : "Save meeting"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {canBackfill && (
        <HseImportDialog
          title="Import Toolbox Meetings"
          description="Download the template, fill in one row per meeting, then upload it here. Rows are created one by one, so a bad row is skipped and reported rather than failing the file. Imported meetings are saved with attendance closed."
          fileName="Toolbox_Meeting_Import_Template"
          columns={TOOLBOX_IMPORT_COLUMNS}
          createRow={(v) => createManualToolboxMeeting(v as any)}
          open={importOpen}
          onOpenChange={setImportOpen}
          onImported={invalidateMeetings}
        />
      )}

      {openMeeting && (
        <MeetingDetail
          meeting={openMeeting}
          isRefreshing={isFetching}
          onRefresh={() => refetch()}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}
