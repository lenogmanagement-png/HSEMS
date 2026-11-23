import { useState, type FormEvent } from "react";
import { useParams } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { CheckCircle2, GraduationCap, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PublicAttendanceShell } from "@/components/public-attendance-shell";
import {
  TRAINING_PARTICIPANT_TYPES,
  type TrainingAttendeeInput,
} from "@workspace/db/hse-training";
import { trainingAttendanceApi } from "@/lib/training-attendance-api";

export function TrainingParticipantFields({
  form,
  setForm,
  prefix = "participant",
}: {
  form: TrainingAttendeeInput;
  setForm: (value: TrainingAttendeeInput) => void;
  prefix?: string;
}) {
  return (
    <div className="space-y-4">
      {(
        [
          ["name", "Full Name", true, "name"],
          ["identification", "NRIC / Passport No.", true, "off"],
          ["company", "Company", true, "organization"],
          ["position", "Position", false, "organization-title"],
        ] as const
      ).map(([key, label, required, autoComplete]) => (
        <div key={key} className="space-y-1">
          <Label htmlFor={`${prefix}-${key}`}>
            {label}
            {required && " *"}
          </Label>
          <Input
            id={`${prefix}-${key}`}
            className="h-11 text-base"
            autoComplete={autoComplete}
            autoCapitalize={key === "identification" ? "characters" : "words"}
            maxLength={
              key === "identification" ? 60 : key === "position" ? 160 : 200
            }
            required={required}
            value={form[key] || ""}
            onChange={(e) => setForm({ ...form, [key]: e.target.value })}
          />
        </div>
      ))}
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Participant Type *</legend>
        {TRAINING_PARTICIPANT_TYPES.map((type) => (
          <label
            key={type}
            className={`flex gap-3 items-center rounded-lg border p-3 min-h-12 text-sm cursor-pointer ${form.participantType === type ? "border-[#03B08C] bg-[#03B08C]/10" : ""}`}
          >
            <input
              type="radio"
              name={`${prefix}-type`}
              value={type}
              required
              checked={form.participantType === type}
              onChange={() => setForm({ ...form, participantType: type })}
            />
            {type}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
export const emptyTrainingParticipant = (): TrainingAttendeeInput => ({
  name: "",
  identification: "",
  company: "",
  position: "",
  participantType: "" as TrainingAttendeeInput["participantType"],
});
export default function TrainingAttendancePage() {
  const { token = "" } = useParams();
  const [form, setForm] = useState(emptyTrainingParticipant);
  const [done, setDone] = useState(false);
  const info = useQuery({
    queryKey: ["public-training-attendance", token],
    queryFn: () => trainingAttendanceApi.publicInfo(token),
    retry: false,
    refetchInterval: done ? false : 10000,
    refetchOnWindowFocus: true,
  });
  const submit = useMutation({
    mutationFn: () => trainingAttendanceApi.submit(token, form),
    onSuccess: () => {
      setDone(true);
      setForm(emptyTrainingParticipant());
    },
    onError: () => {
      void info.refetch();
    },
  });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (info.data?.attendanceOpen && !submit.isPending) submit.mutate();
  };
  return (
    <PublicAttendanceShell>
      {done ? (
        <div role="status" className="text-center py-5 space-y-4">
          <CheckCircle2 className="w-12 h-12 mx-auto text-[#03715A]" />
          <p className="font-semibold">
            Attendance Successfully Recorded. Thank you for attending this HSE
            Training.
          </p>
        </div>
      ) : info.isLoading ? (
        <p className="text-center py-5">Loading training…</p>
      ) : !info.data ? (
        <div role="alert" className="space-y-3">
          <p className="font-semibold">
            {info.error?.message || "This attendance link is not valid."}
          </p>
          <p className="text-sm text-muted-foreground">
            Ask the training organizer for the attendance QR code.
          </p>
          <Button variant="outline" onClick={() => void info.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          <div className="flex gap-3 mb-5">
            <GraduationCap className="h-6 w-6 shrink-0 text-[#03B08C]" />
            <div className="min-w-0">
              <h1 className="text-lg font-semibold break-words">
                {info.data.title}
              </h1>
              <p className="text-sm text-muted-foreground mt-1">
                {info.data.trainingDate} · {info.data.venue}
              </p>
              {info.data.trainer && (
                <p className="text-sm text-muted-foreground">
                  Trainer: {info.data.trainer}
                </p>
              )}
              {info.data.organizer && (
                <p className="text-sm text-muted-foreground">
                  Organizer: {info.data.organizer}
                </p>
              )}
            </div>
          </div>
          {!info.data.attendanceOpen ? (
            <p role="status" className="py-5 font-medium">
              Attendance registration for this training session is closed.
            </p>
          ) : (
            <form onSubmit={onSubmit} className="space-y-5">
              <p className="text-sm text-muted-foreground">
                Enter your details to record your attendance. Your
                identification is used to prevent duplicate registration.
              </p>
              <fieldset disabled={submit.isPending}>
                <TrainingParticipantFields form={form} setForm={setForm} />
              </fieldset>
              {submit.isError && (
                <p role="alert" className="text-sm text-destructive">
                  {submit.error.message}
                </p>
              )}
              <Button
                className="w-full h-12 bg-[#03715A] hover:bg-[#025b48] text-white"
                disabled={submit.isPending}
                type="submit"
              >
                {submit.isPending && (
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                )}
                Submit Attendance
              </Button>
              <p className="text-xs text-muted-foreground">
                Your details are available only to authorized HSE personnel.
              </p>
            </form>
          )}
        </>
      )}
    </PublicAttendanceShell>
  );
}
