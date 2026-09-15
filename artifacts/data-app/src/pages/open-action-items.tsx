import { useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ListTodo,
  AlertOctagon,
  Search,
  X,
  CircleDot,
  User,
  ClipboardList,
  ChevronDown,
  Users,
  Trash2,
  Printer,
  CalendarDays,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { KpiRow, KpiTile } from "@/components/report-ui";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { SearchableSelect } from "@/components/searchable-select";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/components/auth-provider";
import { ParkingLotWizard } from "@/components/parking-lot-wizard";
import {
  listOpenActionItems,
  editOpenActionItem,
  deleteOpenActionItem,
  effectiveDueDate,
  initialsOf,
  ACTION_ITEM_STATUSES,
  ACTION_STATUS_LABEL,
  ACTION_PRIORITIES,
  PRIORITY_LABEL,
  type OpenActionItem,
  type AssigneeEntry,
} from "@/lib/open-action-items-api";
import {
  listMeetings,
  listMeetingPeople,
  deleteMeeting,
  updateMeetingRefNo,
  meetingRefNo,
  ATTENDANCE_LABEL,
  type HseMeeting,
} from "@/lib/hse-meetings-api";
import { MeetingReportDocument } from "@/components/meeting-report-document";
import { RefNoEditor } from "@/components/ref-no-editor";
import { printArea } from "@/lib/print-utils";

const SOURCE_LABEL: Record<OpenActionItem["sourceType"], string> = {
  inspection: "Inspection",
  boc: "BOC",
  toolbox_meeting: "Toolbox",
  parking_lot: "Parking Lot",
  manual: "Manual",
};

const STATUS_STYLE: Record<string, string> = {
  yet_to_start: "bg-slate-500/15 text-slate-700",
  in_progress: "bg-blue-500/15 text-blue-700",
  on_hold: "bg-amber-500/15 text-amber-700",
  delayed: "bg-red-500/15 text-red-700",
  complete: "bg-emerald-500/15 text-emerald-700",
};

const PRIORITY_STYLE: Record<string, string> = {
  low: "bg-slate-500/15 text-slate-700",
  medium: "bg-amber-500/15 text-amber-700",
  high: "bg-red-500/15 text-red-700",
};

/** Assignee as a symbol: initials, with the full name on hover. */
/**
 * The stored assignee list for an item, or the single assignee it had before
 * multi-assign existed. `assignees` being null is the "written earlier" case
 * — not "nobody" — so it falls back rather than reading as unassigned.
 */
function assigneeEntriesOf(item: OpenActionItem): AssigneeEntry[] {
  if (item.assignees && item.assignees.length > 0) return item.assignees;
  if (item.assigneeUserId != null)
    return [{ userId: item.assigneeUserId, name: null }];
  if (item.pic?.trim()) return [{ userId: null, name: item.pic.trim() }];
  return [];
}

/**
 * Assign an item to any number of people, by account or by typed name.
 *
 * Both kinds are supported for the same reason the meeting attendance list
 * supports both: most of a project team has no account here, and an item that
 * can only be assigned to staff records the wrong owner.
 */
function AssigneeCell({
  item,
  personOptions,
  onChange,
}: {
  item: OpenActionItem;
  personOptions: { value: string; label: string }[];
  onChange: (assignees: AssigneeEntry[]) => void;
}) {
  const [typed, setTyped] = useState("");
  const entries = assigneeEntriesOf(item);
  // Names come resolved from the server and stay index-aligned with the
  // entries, so a deleted account shows as "Unknown" rather than shifting
  // every chip after it onto the wrong person.
  const names = item.assigneeNames ?? [];

  const addUser = (id: string) => {
    if (!id) return;
    const userId = Number(id);
    if (entries.some((e) => e.userId === userId)) return;
    onChange([...entries, { userId, name: null }]);
  };
  const addTyped = () => {
    const name = typed.trim();
    if (!name) return;
    if (entries.some((e) => e.userId == null && e.name?.trim() === name)) return;
    onChange([...entries, { userId: null, name }]);
    setTyped("");
  };
  const removeAt = (index: number) =>
    onChange(entries.filter((_, n) => n !== index));

  return (
    <div className="space-y-1">
      {entries.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {entries.map((e, index) => {
            const name = names[index] ?? e.name ?? "Unknown";
            return (
              <span
                key={`${e.userId ?? "typed"}-${index}`}
                title={name}
                className="inline-flex items-center gap-1 rounded-full bg-primary/15 pl-1.5 pr-1 py-0.5 text-[10px] font-medium text-primary max-w-[130px]"
              >
                <span className="truncate">{name}</span>
                <button
                  type="button"
                  onClick={() => removeAt(index)}
                  title={`Remove ${name}`}
                  className="shrink-0 rounded-full hover:bg-primary/25"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </span>
            );
          })}
        </div>
      )}
      <SearchableSelect
        value=""
        onChange={addUser}
        options={personOptions.filter(
          (o) => !entries.some((e) => e.userId === Number(o.value)),
        )}
        placeholder={entries.length > 0 ? "Add another" : "Assign"}
        searchPlaceholder="Search names…"
        className="h-7 w-full"
      />
      <Input
        className="h-7 text-[11px] px-1.5"
        placeholder="Or type a name"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={addTyped}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            addTyped();
          }
        }}
      />
    </div>
  );
}

function AssigneeChip({ name }: { name: string | null }) {
  if (!name?.trim()) {
    return <span className="text-muted-foreground text-xs">—</span>;
  }
  return (
    <span
      title={name}
      className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary"
    >
      {initialsOf(name)}
    </span>
  );
}

export default function OpenActionItemsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const [wizardOpen, setWizardOpen] = useState(false);
  const [attendanceOpen, setAttendanceOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<OpenActionItem | null>(
    null,
  );
  const [meetingsOpen, setMeetingsOpen] = useState(false);
  const [pendingMeetingDelete, setPendingMeetingDelete] =
    useState<HseMeeting | null>(null);
  /**
   * The meeting whose report is being printed. The document is mounted only
   * while this is set, so the page carries one hidden sheet at a time rather
   * than one per meeting on record.
   */
  const [reportMeeting, setReportMeeting] = useState<HseMeeting | null>(null);

  // Mirrors requireHseSuperAdmin on the server, which is what actually
  // enforces this. Everyone holding the HSE module can complete an item;
  // removing the record of it having been raised stops here.
  const canDelete =
    user?.role === "super_admin" || user?.role === "hse_super_admin";

  const { data: items, isLoading } = useQuery({
    queryKey: ["open-action-items"],
    queryFn: listOpenActionItems,
  });
  const { data: meetings } = useQuery({
    queryKey: ["hse-meetings"],
    queryFn: listMeetings,
  });
  const { data: people } = useQuery({
    queryKey: ["meeting-people"],
    queryFn: listMeetingPeople,
  });

  /**
   * Every cell edit goes through the one endpoint, which derives Previous
   * Status from what Current Status was before the change — so the table is
   * editable without the two ever being able to disagree.
   */
  const edit = useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: Record<string, unknown> }) =>
      editOpenActionItem(id, patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["open-action-items"] }),
    onError: (err: unknown) =>
      toast({
        title: "Failed to save",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  const remove = useMutation({
    mutationFn: (item: OpenActionItem) => deleteOpenActionItem(item.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["open-action-items"] });
      setPendingDelete(null);
      toast({ title: "Action item deleted" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Failed to delete",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  const removeMeeting = useMutation({
    mutationFn: (meeting: HseMeeting) => deleteMeeting(meeting.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["hse-meetings"] });
      setPendingMeetingDelete(null);
      toast({ title: "Meeting deleted" });
    },
    // The server refuses with 409 once the meeting has produced action items,
    // and says how many — surface its reason rather than a generic failure.
    onError: (err: unknown) =>
      toast({
        title: "Failed to delete the meeting",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  /**
   * Mounts the report, then prints on the next frame — the portal has to be
   * in the DOM before the print rules can find it.
   */
  function generateReport(meeting: HseMeeting) {
    setReportMeeting(meeting);
    setTimeout(
      () =>
        printArea("meeting-report", {
          isolate: false,
          fileName: meetingRefNo(meeting),
        }),
      80,
    );
  }

  // ── Filters ──────────────────────────────────────────────────────────
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState("__all__");
  const [statusFilter, setStatusFilter] = useState("__all__");
  const [priorityFilter, setPriorityFilter] = useState("__all__");
  const [assigneeFilter, setAssigneeFilter] = useState("__all__");
  const [dueFilter, setDueFilter] = useState("__all__");

  const all = items ?? [];
  // Every assignee of every item, not just the first — an item shared between
  // two people has to be reachable from either of their names.
  const assignees = Array.from(
    new Set(all.flatMap((i) => i.assigneeNames ?? []).filter((n) => !!n?.trim())),
  ).sort();

  const needle = search.trim().toLowerCase();
  const filtered = all.filter((i) => {
    if (sourceFilter !== "__all__" && i.sourceType !== sourceFilter) return false;
    if (statusFilter !== "__all__" && i.currentStatus !== statusFilter) return false;
    if (priorityFilter !== "__all__" && i.priority !== priorityFilter) return false;
    if (
      assigneeFilter !== "__all__" &&
      !(i.assigneeNames ?? []).includes(assigneeFilter)
    )
      return false;
    if (dueFilter === "overdue" && !i.overdue) return false;
    if (dueFilter === "on_track" && (i.overdue || i.currentStatus === "complete")) return false;
    if (!needle) return true;
    return [i.description, i.title, i.itemAction, ...(i.assigneeNames ?? []), i.remark]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(needle));
  });

  const filtersActive =
    needle !== "" ||
    sourceFilter !== "__all__" ||
    statusFilter !== "__all__" ||
    priorityFilter !== "__all__" ||
    assigneeFilter !== "__all__" ||
    dueFilter !== "__all__";

  function clearFilters() {
    setSearch("");
    setSourceFilter("__all__");
    setStatusFilter("__all__");
    setPriorityFilter("__all__");
    setAssigneeFilter("__all__");
    setDueFilter("__all__");
  }

  const counts = {
    total: filtered.length,
    open: filtered.filter((i) => i.currentStatus !== "complete").length,
    complete: filtered.filter((i) => i.currentStatus === "complete").length,
    overdue: filtered.filter((i) => i.overdue).length,
    unassigned: filtered.filter(
      (i) => i.currentStatus !== "complete" && (i.assigneeNames ?? []).length === 0,
    ).length,
  };

  const personOptions = (people ?? []).map((p) => ({
    value: String(p.id),
    label: p.department ? `${p.name} — ${p.department}` : p.name,
  }));

  const closedMeetings = (meetings ?? []).filter((m) => m.attendance.length > 0);

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2">
            <ListTodo className="h-5 w-5" /> Open Action Item
          </h1>
          <p className="text-muted-foreground">
            The master list. Items arrive from a meeting's parking lot, or from
            an inspection, BOC or toolbox meeting.
          </p>
        </div>
        <Button onClick={() => setWizardOpen(true)} className="gap-1.5">
          <ClipboardList className="h-4 w-4" /> Start New Meeting
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Search description, assignee, remark…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-[260px] pl-8"
          />
        </div>
        <Select value={sourceFilter} onValueChange={setSourceFilter}>
          <SelectTrigger className="h-9 w-[150px]"><SelectValue placeholder="Source" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All sources</SelectItem>
            {(Object.keys(SOURCE_LABEL) as OpenActionItem["sourceType"][]).map((s) => (
              <SelectItem key={s} value={s}>{SOURCE_LABEL[s]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="h-9 w-[150px]"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All statuses</SelectItem>
            {ACTION_ITEM_STATUSES.map((s) => (
              <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={priorityFilter} onValueChange={setPriorityFilter}>
          <SelectTrigger className="h-9 w-[130px]"><SelectValue placeholder="Priority" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All priorities</SelectItem>
            {ACTION_PRIORITIES.map((p) => (
              <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={assigneeFilter} onValueChange={setAssigneeFilter}>
          <SelectTrigger className="h-9 w-[160px]"><SelectValue placeholder="Assignee" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All assignees</SelectItem>
            {assignees.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={dueFilter} onValueChange={setDueFilter}>
          <SelectTrigger className="h-9 w-[150px]"><SelectValue placeholder="Due" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">Any due date</SelectItem>
            <SelectItem value="overdue">Overdue</SelectItem>
            <SelectItem value="on_track">Open, on track</SelectItem>
          </SelectContent>
        </Select>
        {filtersActive && (
          <Button variant="ghost" size="sm" onClick={clearFilters} className="gap-1 h-9">
            <X className="h-3.5 w-3.5" /> Clear
          </Button>
        )}
        <span className="text-xs text-muted-foreground ml-auto">
          {filtered.length} of {all.length}
        </span>
      </div>

      <KpiRow cols={5}>
        <KpiTile
          label="Total Items"
          value={counts.total}
          sub={filtersActive ? "Matching filters" : "All records"}
          accent="teal"
          icon={<ListTodo className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Outstanding"
          value={counts.open}
          sub="Not yet complete"
          accent="amber"
          icon={<CircleDot className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Overdue"
          value={counts.overdue}
          sub="Past the due date"
          accent="red"
          icon={<AlertOctagon className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="No Assignee"
          value={counts.unassigned}
          sub="Outstanding with no owner"
          accent="orange"
          icon={<User className="w-3.5 h-3.5" />}
        />
        <KpiTile
          label="Complete"
          value={counts.complete}
          sub="Action item status"
          accent="green"
          icon={<CheckCircle2 className="w-3.5 h-3.5" />}
        />
      </KpiRow>

      {/* Every cell here is the control that edits it — no edit mode, and no
          separate save. The attendance panel below shrinks this when open. */}
      <div
        className={`border rounded-lg overflow-auto text-xs transition-[max-height] duration-200 ${
          attendanceOpen ? "max-h-[42vh]" : "max-h-none"
        }`}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[140px]">Time Stamp</TableHead>
              <TableHead className="min-w-[260px]">Description</TableHead>
              <TableHead className="w-[200px]">Assignee</TableHead>
              <TableHead className="w-[110px]">Priority</TableHead>
              <TableHead className="w-[130px]">Previous Status</TableHead>
              <TableHead className="w-[140px]">Current Status</TableHead>
              <TableHead className="w-[140px]">Due Date</TableHead>
              <TableHead className="min-w-[180px]">Remark</TableHead>
              {canDelete && <TableHead className="w-[48px]" />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow><TableCell colSpan={canDelete ? 9 : 8} className="text-center text-muted-foreground py-8">Loading...</TableCell></TableRow>
            )}
            {!isLoading && all.length === 0 && (
              <TableRow><TableCell colSpan={canDelete ? 9 : 8} className="text-center text-muted-foreground py-8">No action items yet.</TableCell></TableRow>
            )}
            {!isLoading && all.length > 0 && filtered.length === 0 && (
              <TableRow><TableCell colSpan={canDelete ? 9 : 8} className="text-center text-muted-foreground py-8">No action items match these filters.</TableCell></TableRow>
            )}
            {filtered.map((i) => (
              <TableRow key={i.id}>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  <span title={`${SOURCE_LABEL[i.sourceType]} · ${new Date(i.createdAt).toLocaleString()}`}>
                    {new Date(i.createdAt).toLocaleDateString("en-MY")}
                    <span className="block text-[10px]">
                      {new Date(i.createdAt).toLocaleTimeString("en-MY", {
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: false,
                      })}
                    </span>
                  </span>
                </TableCell>
                <TableCell>
                  <InlineText
                    value={i.description ?? i.itemAction ?? i.title}
                    onSave={(v) => edit.mutate({ id: i.id, patch: { description: v } })}
                  />
                </TableCell>
                <TableCell>
                  <AssigneeCell
                    item={i}
                    personOptions={personOptions}
                    onChange={(assignees) =>
                      edit.mutate({ id: i.id, patch: { assignees } })
                    }
                  />
                </TableCell>
                <TableCell>
                  <Select
                    value={i.priority}
                    onValueChange={(v) => edit.mutate({ id: i.id, patch: { priority: v } })}
                  >
                    <SelectTrigger className={`h-7 text-[11px] border-0 ${PRIORITY_STYLE[i.priority] ?? ""}`}>
                      <SelectValue>{PRIORITY_LABEL[i.priority] ?? i.priority}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {ACTION_PRIORITIES.map((p) => (
                        <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell>
                  {/* Read-only: filled by the server from whatever Current
                      Status held before the last change. */}
                  {i.previousStatus ? (
                    <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] ${STATUS_STYLE[i.previousStatus] ?? ""}`}>
                      {ACTION_STATUS_LABEL[i.previousStatus] ?? i.previousStatus}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell>
                  <Select
                    value={i.currentStatus}
                    onValueChange={(v) => edit.mutate({ id: i.id, patch: { currentStatus: v } })}
                  >
                    <SelectTrigger className={`h-7 text-[11px] border-0 ${STATUS_STYLE[i.currentStatus] ?? ""}`}>
                      <SelectValue>{ACTION_STATUS_LABEL[i.currentStatus] ?? i.currentStatus}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {ACTION_ITEM_STATUSES.map((s) => (
                        <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-1">
                    {i.overdue && <AlertOctagon className="h-3 w-3 text-destructive shrink-0" />}
                    <Input
                      type="date"
                      className={`h-7 text-[11px] px-1.5 ${i.overdue ? "text-destructive" : ""}`}
                      defaultValue={effectiveDueDate(i) ?? ""}
                      onBlur={(e) => {
                        const next = e.target.value || null;
                        if (next !== effectiveDueDate(i)) {
                          edit.mutate({ id: i.id, patch: { dueDate: next } });
                        }
                      }}
                    />
                  </div>
                </TableCell>
                <TableCell>
                  <InlineText
                    value={i.remark}
                    placeholder="Remark"
                    onSave={(v) => edit.mutate({ id: i.id, patch: { remark: v } })}
                  />
                </TableCell>
                {canDelete && (
                  <TableCell>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      onClick={() => setPendingDelete(i)}
                      title="Delete action item"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {/* Meetings and their reports. One meeting is one report under one
          reference number, however many items were discussed in it. */}
      <Collapsible open={meetingsOpen} onOpenChange={setMeetingsOpen}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-xs hover:bg-muted/40 transition-colors"
          >
            <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="font-medium">Meetings &amp; reports</span>
            <span className="text-muted-foreground">
              {(meetings ?? []).length} meeting{(meetings ?? []).length === 1 ? "" : "s"}
            </span>
            <ChevronDown
              className={`ml-auto h-3.5 w-3.5 text-muted-foreground transition-transform ${meetingsOpen ? "" : "-rotate-90"}`}
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="overflow-hidden">
          <div className="border border-t-0 rounded-b-lg max-h-[40vh] overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[110px]">Date</TableHead>
                  <TableHead>Title</TableHead>
                  <TableHead className="w-[180px]">Location</TableHead>
                  <TableHead className="w-[230px]">Report no.</TableHead>
                  <TableHead className="w-[90px]">Discussed</TableHead>
                  <TableHead className="w-[90px]">Status</TableHead>
                  <TableHead className="w-[120px] text-right">Report</TableHead>
                  {canDelete && <TableHead className="w-[48px]" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {(meetings ?? []).length === 0 && (
                  <TableRow>
                    <TableCell colSpan={canDelete ? 8 : 7} className="text-center text-muted-foreground py-6 text-xs">
                      No meetings recorded yet.
                    </TableCell>
                  </TableRow>
                )}
                {(meetings ?? []).map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="text-xs whitespace-nowrap">{m.meetingDate}</TableCell>
                    <TableCell className="text-xs">{m.title || "HSE Meeting"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {m.location || "—"}
                    </TableCell>
                    <TableCell className="text-[11px]">
                      {/* Overridable by an HSE super admin, like every other
                          controlled HSE form's number. */}
                      <RefNoEditor
                        value={meetingRefNo(m)}
                        isOverridden={!!m.refNo?.trim()}
                        onSave={(refNo) => updateMeetingRefNo(m.id, refNo)}
                        invalidateKey={["hse-meetings"]}
                      />
                    </TableCell>
                    <TableCell className="text-xs text-center">
                      {m.items.filter((i) => i.discussed).length}
                    </TableCell>
                    <TableCell>
                      <Badge variant={m.status === "closed" ? "secondary" : "outline"} className="text-[9px]">
                        {m.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 gap-1.5 text-[11px]"
                        onClick={() => generateReport(m)}
                      >
                        <Printer className="h-3 w-3" /> Generate
                      </Button>
                    </TableCell>
                    {canDelete && (
                      <TableCell>
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-destructive"
                          title="Delete meeting"
                          onClick={() => setPendingMeetingDelete(m)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CollapsibleContent>
      </Collapsible>

      {/* Attendance history, collapsed by default — it is a reference record,
          not something the page is read for. */}
      <Collapsible open={attendanceOpen} onOpenChange={setAttendanceOpen}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-xs hover:bg-muted/40 transition-colors"
          >
            <Users className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="font-medium">Meeting attendance</span>
            <span className="text-muted-foreground">
              {closedMeetings.length} meeting{closedMeetings.length === 1 ? "" : "s"} on record
            </span>
            <ChevronDown
              className={`ml-auto h-3.5 w-3.5 text-muted-foreground transition-transform ${attendanceOpen ? "" : "-rotate-90"}`}
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="overflow-hidden">
          <div className="border border-t-0 rounded-b-lg max-h-[32vh] overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[120px]">Meeting</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead className="w-[220px]">Position</TableHead>
                  <TableHead className="w-[110px]">Attendance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {closedMeetings.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center text-muted-foreground py-6 text-xs">
                      No attendance recorded yet.
                    </TableCell>
                  </TableRow>
                )}
                {closedMeetings.flatMap((m) =>
                  m.attendance.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {m.meetingDate}
                        {m.status === "open" && (
                          <Badge variant="secondary" className="ml-1.5 text-[9px]">open</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">{a.name}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {a.position || "—"}
                      </TableCell>
                      <TableCell className="text-xs capitalize">
                        {ATTENDANCE_LABEL[a.attendanceStatus] ?? a.attendanceStatus}
                      </TableCell>
                    </TableRow>
                  )),
                )}
              </TableBody>
            </Table>
          </div>
        </CollapsibleContent>
      </Collapsible>

      {/* Portalled to be a direct child of <body>: the print rule hides
          body's other children, and nesting the sheet inside the page would
          hide it along with them. */}
      {reportMeeting &&
        createPortal(
          <div
            className="meeting-report-print-area"
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              opacity: 0,
              pointerEvents: "none",
              zIndex: -1,
            }}
          >
            <MeetingReportDocument meeting={reportMeeting} />
          </div>,
          document.body,
        )}

      <AlertDialog
        open={pendingMeetingDelete !== null}
        onOpenChange={(o) => {
          if (!o) setPendingMeetingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this meeting?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingMeetingDelete && (
                <>
                  <strong>
                    {pendingMeetingDelete.title || "HSE Meeting"} —{" "}
                    {pendingMeetingDelete.meetingDate}
                  </strong>{" "}
                  will be removed permanently, along with its attendance and
                  its parking lot. Action items it already produced are kept,
                  and while any exist the deletion is refused — delete those
                  first if the meeting really should not exist.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removeMeeting.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (pendingMeetingDelete) removeMeeting.mutate(pendingMeetingDelete);
              }}
              disabled={removeMeeting.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {removeMeeting.isPending ? "Deleting…" : "Delete meeting"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Deletion is permanent and nothing records that the item ever
          existed afterwards, so the confirmation names the exact item and
          points at completing it as the normal way out. */}
      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(o) => {
          if (!o) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this action item?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete && (
                <>
                  <strong>
                    {pendingDelete.description ??
                      pendingDelete.itemAction ??
                      pendingDelete.title}
                  </strong>{" "}
                  ({SOURCE_LABEL[pendingDelete.sourceType]}) will be removed
                  permanently. This can't be undone, and the{" "}
                  {SOURCE_LABEL[pendingDelete.sourceType].toLowerCase()} record
                  it came from is left as it is. If the action was carried out,
                  set it to Complete instead.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                // Keep the dialog up until the request settles, so a failure
                // surfaces against the item it belongs to.
                e.preventDefault();
                if (pendingDelete) remove.mutate(pendingDelete);
              }}
              disabled={remove.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {remove.isPending ? "Deleting…" : "Delete item"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ParkingLotWizard open={wizardOpen} onOpenChange={setWizardOpen} />
    </div>
  );
}

/**
 * A text cell that saves on blur. Uncontrolled on purpose — a controlled input
 * fed by the query would fight the user's typing on every refetch.
 */
/**
 * An in-place text editor that WRAPS. A single-line input silently hides
 * everything past its width, which is what made long item titles unreadable
 * in the list; a textarea shows the whole thing over as many lines as it
 * takes and grows to fit as you type.
 *
 * Still save-on-blur, still no edit mode — the only change is that the text
 * is fully visible.
 */
function InlineText({
  value,
  placeholder,
  onSave,
}: {
  value: string | null;
  placeholder?: string;
  onSave: (value: string | null) => void;
}) {
  // Height follows content. Measured off scrollHeight rather than a row
  // count, so it is right for wrapped lines as well as typed newlines.
  const fit = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };
  return (
    <textarea
      key={value ?? ""}
      ref={fit}
      defaultValue={value ?? ""}
      placeholder={placeholder}
      rows={1}
      className="w-full min-h-7 resize-none overflow-hidden rounded-md border-0 bg-transparent px-1.5 py-1 text-[11px] leading-snug break-words hover:bg-muted/60 focus-visible:bg-background focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      onInput={(e) => fit(e.currentTarget)}
      onBlur={(e) => {
        const next = e.target.value.trim() || null;
        if (next !== value) onSave(next);
      }}
    />
  );
}
