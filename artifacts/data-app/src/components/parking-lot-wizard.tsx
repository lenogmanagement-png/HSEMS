import { localDateKey } from "@/lib/local-date";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  Loader2,
  GavelIcon,
  Users,
  ClipboardList,
  ListChecks,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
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
import { SearchableSelect } from "@/components/searchable-select";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  listMeetingPeople,
  createMeeting,
  saveAttendance,
  addParkingLotItem,
  updateParkingLotItem,
  deleteParkingLotItem,
  closeMeeting,
  ATTENDANCE_STATUSES,
  type ParkingLotItem,
} from "@/lib/hse-meetings-api";
import { ACTION_PRIORITIES, PRIORITY_LABEL } from "@/lib/open-action-items-api";

/**
 * The meeting flow: attendance, then the parking lot, then the master list it
 * will produce, then closure.
 *
 * The meeting record is created as soon as the flow starts, so attendance and
 * items can be saved as they are entered rather than held until the end — a
 * meeting is filled in live, and losing it to a closed tab would be worse
 * than a half-finished record. Closure is the step that promotes the
 * discussed items into the master Open Action Item list.
 */

type AttendanceRow = {
  userId: number | null;
  name: string;
  position: string;
  attendanceStatus: string;
};

const STEPS = [
  { key: "attendance", label: "Attendance", icon: Users },
  { key: "parking", label: "Parking Lot", icon: ClipboardList },
  { key: "master", label: "Master List", icon: ListChecks },
];

export function ParkingLotWizard({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [step, setStep] = useState(0);
  const [meetingId, setMeetingId] = useState<number | null>(null);
  const [meetingDate, setMeetingDate] = useState(() =>
    localDateKey(),
  );
  const [meetingTime, setMeetingTime] = useState("");
  const [title, setTitle] = useState("");
  const [location, setLocation] = useState("");
  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const [items, setItems] = useState<ParkingLotItem[]>([]);
  const [busy, setBusy] = useState(false);

  const { data: people } = useQuery({
    queryKey: ["meeting-people"],
    queryFn: listMeetingPeople,
  });

  function reset() {
    setStep(0);
    setMeetingId(null);
    setMeetingDate(localDateKey());
    setMeetingTime("");
    setTitle("");
    setLocation("");
    setAttendance([]);
    setItems([]);
  }

  const personOptions = (people ?? []).map((p) => ({
    value: String(p.id),
    label: p.department ? `${p.name} — ${p.department}` : p.name,
  }));

  /** Creates the meeting on first need, so later steps always have an id. */
  async function ensureMeeting(): Promise<number> {
    if (meetingId != null) return meetingId;
    const created = await createMeeting({
      meetingDate,
      meetingTime: meetingTime.trim() || null,
      title: title.trim() || null,
      location: location.trim() || null,
    });
    setMeetingId(created.id);
    queryClient.invalidateQueries({ queryKey: ["hse-meetings"] });
    return created.id;
  }

  const goToParkingLot = useMutation({
    mutationFn: async () => {
      if (!meetingDate) throw new Error("Enter the meeting date");
      const blank = attendance.findIndex((a) => !a.name.trim());
      if (blank >= 0) throw new Error(`Row ${blank + 1} has no name`);
      const id = await ensureMeeting();
      await saveAttendance(
        id,
        attendance.map((a) => ({
          userId: a.userId,
          name: a.name,
          position: a.position || null,
          attendanceStatus: a.attendanceStatus,
        })),
      );
      queryClient.invalidateQueries({ queryKey: ["hse-meetings"] });
    },
    onSuccess: () => setStep(1),
    onError: (err: unknown) =>
      toast({
        title: "Could not save attendance",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  const close = useMutation({
    mutationFn: async () => {
      if (meetingId == null) throw new Error("Nothing to close");
      return closeMeeting(meetingId);
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["hse-meetings"] });
      queryClient.invalidateQueries({ queryKey: ["open-action-items"] });
      onOpenChange(false);
      reset();
      toast({
        title: "Meeting closed",
        description:
          result.promoted === 0
            ? "No items were marked discussed, so nothing was added to the master list."
            : `${result.promoted} item${result.promoted === 1 ? "" : "s"} added to the master list.`,
      });
    },
    onError: (err: unknown) =>
      toast({
        title: "Failed to close the meeting",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  const discussed = items.filter((i) => i.discussed);

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v);
        if (!v) reset();
      }}
    >
      <DialogContent className="max-w-4xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New Meeting — {STEPS[step].label}</DialogTitle>
          <DialogDescription>
            {step === 0 && "Who is in the meeting. Pick a name and their position fills itself."}
            {step === 1 && "What was raised. Tick an item once it has been discussed."}
            {step === 2 && "What closure will add to the master Open Action Item list."}
          </DialogDescription>
        </DialogHeader>

        {/* Step rail — three named steps, so it is clear how far through the
            meeting the flow is rather than just which page it is on. */}
        <div className="flex items-center gap-1 text-[11px]">
          {STEPS.map((s, i) => (
            <div key={s.key} className="flex items-center gap-1">
              <span
                className={`inline-flex items-center gap-1 rounded px-2 py-1 ${
                  i === step
                    ? "bg-primary/10 text-primary font-medium"
                    : i < step
                      ? "text-muted-foreground"
                      : "text-muted-foreground/50"
                }`}
              >
                <s.icon className="h-3 w-3" /> {s.label}
              </span>
              {i < STEPS.length - 1 && (
                <ChevronRight className="h-3 w-3 text-muted-foreground/40" />
              )}
            </div>
          ))}
        </div>

        {step === 0 && (
          <div className="space-y-4 py-1">
            <div className="grid grid-cols-4 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="pl-date">Meeting date</Label>
                <Input
                  id="pl-date"
                  type="date"
                  value={meetingDate}
                  onChange={(e) => setMeetingDate(e.target.value)}
                  disabled={meetingId != null}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pl-time">Time</Label>
                <Input
                  id="pl-time"
                  placeholder="e.g. 0900"
                  value={meetingTime}
                  onChange={(e) => setMeetingTime(e.target.value)}
                  disabled={meetingId != null}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pl-title">Title</Label>
                <Input
                  id="pl-title"
                  placeholder="e.g. Monthly HSE meeting"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  disabled={meetingId != null}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pl-location">Location</Label>
                <Input
                  id="pl-location"
                  placeholder="e.g. Meeting Room 2, Plant 1"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  disabled={meetingId != null}
                />
              </div>
            </div>

            <div className="border rounded-md overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[220px]">From staff list</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead className="w-[190px]">Position</TableHead>
                    <TableHead className="w-[140px]">Attendance</TableHead>
                    <TableHead className="w-10" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {attendance.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-muted-foreground py-6 text-xs">
                        No one added yet.
                      </TableCell>
                    </TableRow>
                  )}
                  {attendance.map((row, index) => (
                    <TableRow key={index}>
                      <TableCell>
                        <SearchableSelect
                          value={row.userId != null ? String(row.userId) : ""}
                          onChange={(v) => {
                            const person = (people ?? []).find((p) => String(p.id) === v);
                            if (!person) return;
                            setAttendance((prev) =>
                              prev.map((r, i) =>
                                i === index
                                  ? {
                                      ...r,
                                      userId: person.id,
                                      name: person.name,
                                      // Position follows the name — it is the
                                      // person's, not a per-meeting choice.
                                      position: person.position ?? "",
                                    }
                                  : r,
                              ),
                            );
                          }}
                          options={personOptions}
                          placeholder="Pick to fill in"
                          searchPlaceholder="Search names…"
                        />
                      </TableCell>
                      <TableCell>
                        {/* The name is typed, not picked. Most of a project
                            team has no account here, and a meeting that can
                            only record staff records the wrong meeting — the
                            picker above just fills this in for the people who
                            do have one. */}
                        <Input
                          className="h-8 text-xs"
                          placeholder="Full name"
                          value={row.name}
                          onChange={(e) =>
                            setAttendance((prev) =>
                              prev.map((r, i) =>
                                // Typing over a picked name detaches it from
                                // the account, so the two can never disagree.
                                i === index
                                  ? { ...r, name: e.target.value, userId: null }
                                  : r,
                              ),
                            )
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          className="h-8 text-xs"
                          placeholder="Position"
                          value={row.position}
                          onChange={(e) =>
                            setAttendance((prev) =>
                              prev.map((r, i) =>
                                i === index ? { ...r, position: e.target.value } : r,
                              ),
                            )
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <Select
                          value={row.attendanceStatus}
                          onValueChange={(v) =>
                            setAttendance((prev) =>
                              prev.map((r, i) => (i === index ? { ...r, attendanceStatus: v } : r)),
                            )
                          }
                        >
                          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {ATTENDANCE_STATUSES.map((s) => (
                              <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => setAttendance((prev) => prev.filter((_, i) => i !== index))}
                          title="Remove"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() =>
                setAttendance((prev) => [
                  ...prev,
                  { userId: null, name: "", position: "", attendanceStatus: "present" },
                ])
              }
            >
              <Plus className="h-3.5 w-3.5" /> Add attendee
            </Button>
          </div>
        )}

        {step === 1 && meetingId != null && (
          <ParkingLotStep
            meetingId={meetingId}
            items={items}
            setItems={setItems}
            people={personOptions}
          />
        )}

        {step === 2 && (
          <div className="space-y-3 py-1">
            {discussed.length === 0 ? (
              <p className="text-xs text-muted-foreground py-6 text-center">
                Nothing is marked discussed, so closure will add nothing to the
                master list. Go back and tick the items that were covered.
              </p>
            ) : (
              <div className="border rounded-md overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[200px]">Title</TableHead>
                      <TableHead>Details</TableHead>
                      <TableHead className="w-[160px]">Assignee</TableHead>
                      <TableHead className="w-[100px]">Priority</TableHead>
                      <TableHead className="w-[120px]">Due date</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {discussed.map((i) => (
                      <TableRow key={i.id}>
                        <TableCell className="text-xs font-medium">{i.title || "—"}</TableCell>
                        <TableCell className="text-xs">{i.description}</TableCell>
                        <TableCell className="text-xs">
                          {i.assigneeName ??
                            (people ?? []).find((p) => p.id === i.assigneeUserId)?.name ??
                            "—"}
                        </TableCell>
                        <TableCell className="text-xs">{PRIORITY_LABEL[i.priority] ?? i.priority}</TableCell>
                        <TableCell className="text-xs">{i.dueDate ?? "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">
              Items left unticked stay in the parking lot as a record of what
              was raised but not reached. Closing the meeting cannot be undone
              from here.
            </p>
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setStep(Math.max(0, step - 1))}
            disabled={step === 0 || busy}
            className="gap-1"
          >
            <ChevronLeft className="h-4 w-4" /> Back
          </Button>
          <div className="flex gap-2">
            {step === 0 && (
              <Button
                type="button"
                onClick={() => goToParkingLot.mutate()}
                disabled={goToParkingLot.isPending}
                className="gap-1"
              >
                {goToParkingLot.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Next <ChevronRight className="h-4 w-4" />
              </Button>
            )}
            {step === 1 && (
              <Button type="button" onClick={() => setStep(2)} className="gap-1">
                Next <ChevronRight className="h-4 w-4" />
              </Button>
            )}
            {step === 2 && (
              <Button
                type="button"
                onClick={() => {
                  setBusy(true);
                  close.mutate(undefined, { onSettled: () => setBusy(false) });
                }}
                disabled={busy}
                className="gap-1.5"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <GavelIcon className="h-4 w-4" />}
                Meeting closure
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The parking lot itself — items are saved as they are added. */
function ParkingLotStep({
  meetingId,
  items,
  setItems,
  people,
}: {
  meetingId: number;
  items: ParkingLotItem[];
  setItems: (fn: (prev: ParkingLotItem[]) => ParkingLotItem[]) => void;
  people: { value: string; label: string }[];
}) {
  const { toast } = useToast();
  const EMPTY_DRAFT = {
    title: "",
    description: "",
    assigneeUserId: "",
    assigneeName: "",
    assignedBy: "",
    priority: "medium",
    dueDate: "",
  };
  const [draft, setDraft] = useState(EMPTY_DRAFT);

  const add = useMutation({
    mutationFn: () =>
      addParkingLotItem(meetingId, {
        title: draft.title.trim() || null,
        description: draft.description.trim(),
        assigneeUserId: draft.assigneeUserId ? Number(draft.assigneeUserId) : null,
        assigneeName: draft.assigneeName.trim() || null,
        assignedBy: draft.assignedBy.trim() || null,
        priority: draft.priority,
        dueDate: draft.dueDate || null,
      }),
    onSuccess: (created) => {
      setItems((prev) => [...prev, created]);
      setDraft(EMPTY_DRAFT);
    },
    onError: (err: unknown) =>
      toast({
        title: "Could not add the item",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  const toggle = useMutation({
    mutationFn: ({ id, discussed }: { id: number; discussed: boolean }) =>
      updateParkingLotItem(id, { discussed }),
    onSuccess: (updated) =>
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i))),
  });

  const remove = useMutation({
    mutationFn: (id: number) => deleteParkingLotItem(id),
    onSuccess: (_r, id) => setItems((prev) => prev.filter((i) => i.id !== id)),
  });

  return (
    <div className="space-y-4 py-1">
      <div className="border rounded-md p-3 space-y-3">
        <div className="space-y-1.5">
          <Label className="text-xs">Title</Label>
          <Input
            className="h-8 text-xs"
            placeholder="e.g. Scaffolding access at Tank 12"
            value={draft.title}
            onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Details (action discussed)</Label>
          <Textarea
            rows={3}
            className="text-xs"
            placeholder="What was raised, and what was agreed"
            value={draft.description}
            onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
          />
        </div>
        <div className="grid grid-cols-5 gap-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Assignee</Label>
            {/* Typed, like the attendance name: an action is just as often
                owned by someone on the project team with no account here. */}
            <Input
              className="h-8 text-xs"
              placeholder="Name"
              value={draft.assigneeName}
              onChange={(e) =>
                setDraft((d) => ({ ...d, assigneeName: e.target.value, assigneeUserId: "" }))
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">From staff list</Label>
            <SearchableSelect
              value={draft.assigneeUserId}
              onChange={(v) =>
                setDraft((d) => ({
                  ...d,
                  assigneeUserId: v,
                  // Mirrors the picked account into the typed field, so the
                  // row reads the same however the assignee was chosen.
                  assigneeName:
                    people.find((p) => p.value === v)?.label.split(" — ")[0] ?? d.assigneeName,
                }))
              }
              options={people}
              placeholder="Pick to fill in"
              searchPlaceholder="Search names…"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Assigned by</Label>
            <Input
              className="h-8 text-xs"
              value={draft.assignedBy}
              onChange={(e) => setDraft((d) => ({ ...d, assignedBy: e.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Priority</Label>
            <Select
              value={draft.priority}
              onValueChange={(v) => setDraft((d) => ({ ...d, priority: v }))}
            >
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {ACTION_PRIORITIES.map((p) => (
                  <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Due date</Label>
            <Input
              type="date"
              className="h-8 text-xs"
              value={draft.dueDate}
              onChange={(e) => setDraft((d) => ({ ...d, dueDate: e.target.value }))}
            />
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          className="gap-1.5"
          disabled={!draft.description.trim() || add.isPending}
          onClick={() => add.mutate()}
        >
          {add.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          Add to parking lot
        </Button>
      </div>

      <div className="border rounded-md overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[70px]">Discussed</TableHead>
              <TableHead className="w-[200px]">Title</TableHead>
              <TableHead>Details</TableHead>
              <TableHead className="w-[150px]">Assignee</TableHead>
              <TableHead className="w-[120px]">Assigned by</TableHead>
              <TableHead className="w-[90px]">Priority</TableHead>
              <TableHead className="w-[110px]">Due date</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-muted-foreground py-6 text-xs">
                  Nothing in the parking lot yet.
                </TableCell>
              </TableRow>
            )}
            {items.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="text-center">
                  <Checkbox
                    checked={item.discussed}
                    onCheckedChange={(v) =>
                      toggle.mutate({ id: item.id, discussed: v === true })
                    }
                  />
                </TableCell>
                <TableCell className="text-xs font-medium">{item.title || "—"}</TableCell>
                <TableCell className="text-xs">{item.description}</TableCell>
                <TableCell className="text-xs">
                  {item.assigneeName ||
                    people.find((p) => p.value === String(item.assigneeUserId))?.label ||
                    "—"}
                </TableCell>
                <TableCell className="text-xs">{item.assignedBy || "—"}</TableCell>
                <TableCell className="text-xs">{PRIORITY_LABEL[item.priority] ?? item.priority}</TableCell>
                <TableCell className="text-xs">{item.dueDate ?? "—"}</TableCell>
                <TableCell>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => remove.mutate(item.id)}
                    title="Remove"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <p className="text-[11px] text-muted-foreground">
        Only ticked items are carried into the master list when the meeting is
        closed.
      </p>
    </div>
  );
}
