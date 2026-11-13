import { useState } from "react";
import { useParams } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { CheckCircle2, ClipboardList, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  getPublicToolboxMeeting,
  submitToolboxAttendance,
  MANPOWER_TYPE_LABELS,
  type ManpowerType,
} from "@/lib/toolbox-api";
import logoUrl from "@assets/logo_lenog_1783142058982.jpeg";

/**
 * What a site worker sees after scanning the toolbox QR code.
 *
 * No login, and no app chrome — this renders outside AppLayout because the
 * people reaching it are crew with no account, on a phone, standing at a
 * muster point. Everything is sized for a thumb and one hand.
 */
export default function ToolboxAttendancePage() {
  const { token = "" } = useParams();
  const [form, setForm] = useState({
    name: "",
    nric: "",
    position: "",
    company: "",
    // Each attendee must explicitly select their category.
    manpowerType: "" as ManpowerType | "",
  });
  const [done, setDone] = useState<string | null>(null);

  const meeting = useQuery({
    queryKey: ["public-toolbox", token],
    queryFn: () => getPublicToolboxMeeting(token),
    retry: false,
  });

  const submit = useMutation({
    mutationFn: () =>
      submitToolboxAttendance(token, {
        name: form.name.trim(),
        nric: form.nric.trim(),
        position: form.position.trim() || undefined,
        company: form.company.trim() || undefined,
        manpowerType: form.manpowerType as ManpowerType,
      }),
    onSuccess: (r) => setDone(r.name),
  });

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-muted/30 flex flex-col items-center px-4 py-8">
      <img src={logoUrl} alt="Lenog" className="h-10 object-contain mb-5" />
      <div className="w-full max-w-sm bg-card border rounded-xl p-5 shadow-sm">
        {children}
      </div>
    </div>
  );

  if (meeting.isLoading) {
    return shell(
      <p className="text-sm text-muted-foreground text-center py-6">Loading…</p>,
    );
  }

  if (meeting.isError || !meeting.data) {
    return shell(
      <div className="text-center py-4 space-y-2">
        <p className="text-sm font-semibold">This attendance link is not valid</p>
        <p className="text-xs text-muted-foreground">
          Ask the person running the toolbox meeting to show the QR code again.
        </p>
      </div>,
    );
  }

  const m = meeting.data;

  if (done) {
    return shell(
      <div className="text-center py-4 space-y-2">
        <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
        <p className="text-sm font-semibold">Thank you, {done}</p>
        <p className="text-xs text-muted-foreground">
          Your attendance for “{m.topics[0] ?? "this toolbox meeting"}” has
          been recorded.
        </p>
      </div>,
    );
  }

  if (!m.attendanceOpen) {
    return shell(
      <div className="text-center py-4 space-y-2">
        <p className="text-sm font-semibold">Attendance is closed</p>
        <p className="text-xs text-muted-foreground">
          Sign-in for “{m.topics[0] ?? "this toolbox meeting"}” has already
          been closed. Speak to the person who ran the briefing.
        </p>
      </div>,
    );
  }

  return shell(
    <>
      <div className="flex items-start gap-2 mb-4">
        <ClipboardList className="w-4 h-4 mt-0.5 text-primary shrink-0" />
        <div className="min-w-0">
          {m.topics.length === 1 ? (
            <p className="text-sm font-semibold leading-tight">{m.topics[0]}</p>
          ) : (
            <ol className="list-decimal list-inside space-y-0.5">
              {m.topics.map((t, i) => (
                <li key={i} className="text-sm font-semibold leading-tight">
                  {t}
                </li>
              ))}
            </ol>
          )}
          <p className="text-[11px] text-muted-foreground mt-1">
            {m.meetingDate}
            {m.meetingTime ? ` · ${m.meetingTime}` : ""}
            {m.location ? ` · ${m.location}` : ""}
            {m.ledBy ? ` · Led by ${m.ledBy}` : ""}
          </p>
        </div>
      </div>

      <p className="text-xs text-muted-foreground mb-3">
        Fill in your details to record that you attended this toolbox meeting.
      </p>

      <div className="space-y-3">
        <div className="space-y-1">
          <Label className="text-xs">Full name</Label>
          <Input
            className="h-10"
            autoComplete="name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">NRIC / Passport No.</Label>
          <Input
            className="h-10"
            inputMode="numeric"
            value={form.nric}
            onChange={(e) => setForm({ ...form, nric: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Position</Label>
          <Input
            className="h-10"
            value={form.position}
            onChange={(e) => setForm({ ...form, position: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Company</Label>
          <Input
            className="h-10"
            value={form.company}
            onChange={(e) => setForm({ ...form, company: e.target.value })}
          />
        </div>
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium">Attendee Category</legend>
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(MANPOWER_TYPE_LABELS) as ManpowerType[]).map((t) => (
              <label key={t} className="relative min-w-0 cursor-pointer">
                <input
                  type="radio"
                  name="attendeeCategory"
                  value={t}
                  required
                  checked={form.manpowerType === t}
                  onChange={() => setForm({ ...form, manpowerType: t })}
                  className="peer sr-only"
                />
                <span
                  className={`flex min-h-16 h-full items-center gap-2 rounded-lg border p-3 text-xs font-medium transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-500 peer-focus-visible:ring-offset-2 ${
                    form.manpowerType === t
                      ? "border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "border-input hover:bg-muted"
                  }`}
                >
                  <span className="min-w-0 flex-1 break-words">
                    {MANPOWER_TYPE_LABELS[t]}
                  </span>
                  <CheckCircle2
                    aria-hidden="true"
                    className={`h-4 w-4 shrink-0 ${form.manpowerType === t ? "visible" : "invisible"}`}
                  />
                </span>
              </label>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Select one category to continue.
          </p>
        </fieldset>

        {submit.isError && (
          <p className="text-xs text-destructive">
            {submit.error instanceof Error
              ? submit.error.message
              : "Could not record your attendance."}
          </p>
        )}

        <Button
          className="w-full h-11 gap-2"
          disabled={
            !form.name.trim() ||
            !form.nric.trim() ||
            !form.manpowerType ||
            submit.isPending
          }
          onClick={() => submit.mutate()}
        >
          {submit.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
          Sign in to meeting
        </Button>
      </div>
    </>,
  );
}
