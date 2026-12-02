import { localDateKey } from "@/lib/local-date";
import { useState, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Trash2,
  Plus,
  Pencil,
  Printer,
  Upload,
  Loader2,
  Search,
  PenLine,
  Undo2,
  Recycle,
  ImageOff,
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
import { useCanWrite } from "@/components/module-scope";
import { printArea } from "@/lib/print-utils";
import { ScheduledWasteDocument } from "@/components/scheduled-waste-document";
import {
  listScheduledWaste,
  createScheduledWaste,
  updateScheduledWaste,
  deleteScheduledWaste,
  signScheduledWaste,
  unsignScheduledWaste,
  uploadScheduledWastePhotos,
  deleteScheduledWastePhoto,
  scheduledWastePhotoUrl,
  scheduledWasteRefNo,
  signatureImageUrl,
  formatAmount,
  SCHEDULED_WASTE_STATUSES,
  SCHEDULED_WASTE_STATUS_LABEL,
  SCHEDULED_WASTE_UNITS,
  MAX_WASTE_PHOTOS,
  type ScheduledWaste,
  type ScheduledWasteStatus,
} from "@/lib/scheduled-waste-api";

const STATUS_STYLE: Record<ScheduledWasteStatus, string> = {
  received: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  scheduled: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  disposed: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
};

const EMPTY = {
  disposalDate: "",
  applicantName: "",
  description: "",
  amount: "",
  amountUnit: "kg",
  receivingPic: "",
  status: "scheduled" as ScheduledWasteStatus,
  remark: "",
};

function Tile({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-card border rounded-lg p-3">
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
        {label}
      </p>
      <p className="text-xl font-bold mt-0.5 tabular-nums">{value}</p>
    </div>
  );
}

/**
 * Scheduled waste disposal register.
 *
 * Modelled on the toolbox meeting page: a register with a create/edit dialog,
 * a detail dialog carrying the evidence photographs and the print action, and
 * a controlled form that prints from a portalled document. The one thing this
 * has that the toolbox does not is signature assignment — a disposal is
 * authorised by a named person, and that is recorded here rather than only on
 * the printed paper.
 */
export default function HseScheduledWastePage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const canWrite = useCanWrite();

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ScheduledWaste | null>(null);
  const [form, setForm] = useState({ ...EMPTY });
  const [detail, setDetail] = useState<ScheduledWaste | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("__all__");

  const { data: records, isLoading } = useQuery({
    queryKey: ["hse-scheduled-waste"],
    queryFn: listScheduledWaste,
  });

  const refresh = () =>
    qc.invalidateQueries({ queryKey: ["hse-scheduled-waste"] });
  const fail = (e: Error) =>
    toast({ title: "Could not save", description: e.message, variant: "destructive" });

  function payload() {
    return {
      disposalDate: form.disposalDate,
      applicantName: form.applicantName.trim(),
      description: form.description.trim(),
      // Blank becomes null: an empty string in a numeric column is rejected
      // outright by Postgres.
      amount: form.amount.trim() || null,
      amountUnit: form.amount.trim() ? form.amountUnit : null,
      receivingPic: form.receivingPic.trim() || null,
      status: form.status,
      remark: form.remark.trim() || null,
    };
  }

  const save = useMutation({
    mutationFn: () =>
      editing
        ? updateScheduledWaste(editing.id, payload())
        : createScheduledWaste(payload()),
    onSuccess: () => {
      refresh();
      setOpen(false);
      toast({ title: editing ? "Record updated" : "Disposal recorded" });
    },
    onError: fail,
  });

  const remove = useMutation({
    mutationFn: (id: number) => deleteScheduledWaste(id),
    onSuccess: () => {
      refresh();
      setDetail(null);
      toast({ title: "Record deleted" });
    },
    onError: (e: Error) =>
      toast({ title: "Could not delete", description: e.message, variant: "destructive" }),
  });

  function openNew() {
    setEditing(null);
    setForm({ ...EMPTY, disposalDate: localDateKey() });
    setOpen(true);
  }

  function openEdit(w: ScheduledWaste) {
    setEditing(w);
    setForm({
      disposalDate: w.disposalDate,
      applicantName: w.applicantName,
      description: w.description,
      amount: w.amount ?? "",
      amountUnit: w.amountUnit ?? "kg",
      receivingPic: w.receivingPic ?? "",
      status: w.status,
      remark: w.remark ?? "",
    });
    setOpen(true);
  }

  const rows = useMemo(() => {
    let list = records ?? [];
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (r) =>
          r.applicantName.toLowerCase().includes(q) ||
          r.description.toLowerCase().includes(q) ||
          (r.receivingPic ?? "").toLowerCase().includes(q) ||
          scheduledWasteRefNo(r).toLowerCase().includes(q),
      );
    }
    if (statusFilter !== "__all__")
      list = list.filter((r) => r.status === statusFilter);
    return list;
  }, [records, search, statusFilter]);

  const counts = useMemo(() => {
    const list = records ?? [];
    const by = (s: ScheduledWasteStatus) =>
      list.filter((r) => r.status === s).length;
    return {
      total: list.length,
      received: by("received"),
      scheduled: by("scheduled"),
      disposed: by("disposed"),
    };
  }, [records]);

  // The detail dialog holds a copy from the list, so a mutation that returns a
  // fresh record has to replace it or the dialog shows stale data.
  const syncDetail = (w: ScheduledWaste) => {
    setDetail(w);
    refresh();
  };

  return (
    <div className="p-6 space-y-5 max-w-[1600px] mx-auto">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Recycle className="w-5 h-5 text-primary" />
          <h1 className="text-lg font-semibold">Scheduled Waste Disposal</h1>
          <Badge variant="outline" className="text-[10px]">
            HSE
          </Badge>
        </div>
        <Button
          size="sm"
          className="gap-1.5"
          onClick={openNew}
          disabled={!canWrite}
        >
          <Plus className="w-4 h-4" /> New Disposal
        </Button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Tile label="Total Records" value={counts.total} />
        <Tile label="Received" value={counts.received} />
        <Tile label="Scheduled" value={counts.scheduled} />
        <Tile label="Disposed" value={counts.disposed} />
      </div>

      <div className="flex gap-2 flex-wrap items-center">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search applicant, description, PIC, reference…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-9 w-80"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="h-9 w-44">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All statuses</SelectItem>
            {SCHEDULED_WASTE_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {SCHEDULED_WASTE_STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground ml-auto">
          {rows.length} of {records?.length ?? 0}
        </span>
      </div>

      <div className="border rounded-lg overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-xs">Reference No</TableHead>
              <TableHead className="text-xs text-center">Date</TableHead>
              <TableHead className="text-xs">Applicant</TableHead>
              <TableHead className="text-xs">Description</TableHead>
              <TableHead className="text-xs text-right">Amount</TableHead>
              <TableHead className="text-xs">Receiving PIC</TableHead>
              <TableHead className="text-xs text-center">Status</TableHead>
              <TableHead className="text-xs text-center">Signed</TableHead>
              <TableHead className="text-xs w-24"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-xs py-8 text-muted-foreground">
                  Loading…
                </TableCell>
              </TableRow>
            )}
            {!isLoading && rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-xs py-8 text-muted-foreground">
                  {(records?.length ?? 0) === 0
                    ? "No disposals recorded yet."
                    : "No records match these filters."}
                </TableCell>
              </TableRow>
            )}
            {rows.map((w) => (
              <TableRow
                key={w.id}
                className="cursor-pointer"
                onClick={() => setDetail(w)}
              >
                <TableCell className="text-xs font-mono">
                  {scheduledWasteRefNo(w)}
                </TableCell>
                <TableCell className="text-xs text-center">
                  {w.disposalDate}
                </TableCell>
                <TableCell className="text-xs font-medium">
                  {w.applicantName}
                </TableCell>
                <TableCell className="text-xs max-w-[280px] truncate" title={w.description}>
                  {w.description}
                </TableCell>
                <TableCell className="text-xs text-right tabular-nums">
                  {formatAmount(w)}
                </TableCell>
                <TableCell className="text-xs">{w.receivingPic ?? "—"}</TableCell>
                <TableCell className="text-center">
                  <span
                    className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-medium ${STATUS_STYLE[w.status]}`}
                  >
                    {SCHEDULED_WASTE_STATUS_LABEL[w.status]}
                  </span>
                </TableCell>
                <TableCell className="text-xs text-center">
                  {w.signedByName ? (
                    <span className="text-emerald-600" title={w.signedByName}>
                      ✓
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell onClick={(e) => e.stopPropagation()}>
                  <div className="flex gap-1 justify-end">
                    <button
                      onClick={() => openEdit(w)}
                      className="text-muted-foreground hover:text-primary transition-colors"
                      title="Edit"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => {
                        if (
                          confirm(
                            `Delete ${scheduledWasteRefNo(w)}? The photographs attached to it go too.`,
                          )
                        )
                          remove.mutate(w.id);
                      }}
                      className="text-muted-foreground hover:text-destructive transition-colors"
                      title="Delete"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {/* ── Create / edit ── */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editing
                ? `Edit ${scheduledWasteRefNo(editing)}`
                : "New Scheduled Waste Disposal"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Photographs and the signature are added after the record exists —
              open it from the register to attach them.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">
                Date of Disposal <span className="text-destructive">*</span>
              </Label>
              <Input
                type="date"
                className="h-9"
                value={form.disposalDate}
                onChange={(e) =>
                  setForm({ ...form, disposalDate: e.target.value })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Status</Label>
              <Select
                value={form.status}
                onValueChange={(v) =>
                  setForm({ ...form, status: v as ScheduledWasteStatus })
                }
              >
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SCHEDULED_WASTE_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {SCHEDULED_WASTE_STATUS_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">
                Name of Disposal Applicant{" "}
                <span className="text-destructive">*</span>
              </Label>
              <Input
                className="h-9"
                placeholder="Ahmad bin Ismail"
                value={form.applicantName}
                onChange={(e) =>
                  setForm({ ...form, applicantName: e.target.value })
                }
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">
                Description of the Disposal{" "}
                <span className="text-destructive">*</span>
              </Label>
              <Textarea
                rows={3}
                placeholder="Used hydraulic oil, drummed and labelled SW 305"
                value={form.description}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Amount</Label>
              <div className="flex gap-2">
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  className="h-9"
                  placeholder="500"
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                />
                <Select
                  value={form.amountUnit}
                  onValueChange={(v) => setForm({ ...form, amountUnit: v })}
                >
                  <SelectTrigger className="h-9 w-28">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SCHEDULED_WASTE_UNITS.map((u) => (
                      <SelectItem key={u} value={u}>
                        {u}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <p className="text-[10px] text-muted-foreground">
                Kept as a figure and a unit so quantities can be totalled for a
                monthly return.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Receiving PIC</Label>
              <Input
                className="h-9"
                placeholder="Store keeper or licensed collector"
                value={form.receivingPic}
                onChange={(e) =>
                  setForm({ ...form, receivingPic: e.target.value })
                }
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Remark</Label>
              <Input
                className="h-9"
                value={form.remark}
                onChange={(e) => setForm({ ...form, remark: e.target.value })}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={
                !form.disposalDate ||
                !form.applicantName.trim() ||
                !form.description.trim() ||
                save.isPending
              }
              onClick={() => save.mutate()}
            >
              {editing ? "Save Changes" : "Create Record"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {detail && (
        <ScheduledWasteDetailDialog
          waste={
            // Prefer the freshly-fetched row so the dialog reflects an upload
            // or a signature without being reopened.
            (records ?? []).find((r) => r.id === detail.id) ?? detail
          }
          currentUserId={user?.id}
          onOpenChange={(v) => !v && setDetail(null)}
          onChanged={syncDetail}
        />
      )}
    </div>
  );
}

/**
 * The record in full: its details, its evidence photographs, its signature and
 * the print action. Same arrangement as the toolbox meeting detail dialog.
 */
function ScheduledWasteDetailDialog({
  waste,
  currentUserId,
  onOpenChange,
  onChanged,
}: {
  waste: ScheduledWaste;
  currentUserId: number | undefined;
  onOpenChange: (v: boolean) => void;
  onChanged: (w: ScheduledWaste) => void;
}) {
  const { toast } = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const photoRoom = MAX_WASTE_PHOTOS - (waste.photos?.length ?? 0);

  const sign = useMutation({
    mutationFn: () => signScheduledWaste(waste.id),
    onSuccess: (w) => {
      onChanged(w);
      toast({ title: "Signed" });
    },
    onError: (e: Error) =>
      toast({ title: "Could not sign", description: e.message, variant: "destructive" }),
  });

  const unsign = useMutation({
    mutationFn: () => unsignScheduledWaste(waste.id),
    onSuccess: (w) => {
      onChanged(w);
      toast({ title: "Signature removed" });
    },
    onError: (e: Error) =>
      toast({ title: "Could not remove", description: e.message, variant: "destructive" }),
  });

  const removePhoto = useMutation({
    mutationFn: (id: number) => deleteScheduledWastePhoto(id),
    // The removed id comes through as the second callback argument rather
    // than off the mutation object — reading `removePhoto.variables` inside
    // its own definition makes the type circular.
    onSuccess: (_res, id: number) => {
      onChanged({
        ...waste,
        photos: waste.photos.filter((p) => p.id !== id),
      });
    },
    onError: (e: Error) =>
      toast({ title: "Could not remove photo", description: e.message, variant: "destructive" }),
  });

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const added = await uploadScheduledWastePhotos(waste.id, [...files]);
      onChanged({ ...waste, photos: [...waste.photos, ...added] });
    } catch (e) {
      toast({
        title: "Upload failed",
        description: e instanceof Error ? e.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      setUploading(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-mono text-base">
            {scheduledWasteRefNo(waste)}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {waste.disposalDate} · {waste.applicantName} ·{" "}
            {SCHEDULED_WASTE_STATUS_LABEL[waste.status]}
          </DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs">
          <div>
            <dt className="text-muted-foreground">Amount</dt>
            <dd className="font-medium">{formatAmount(waste)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Receiving PIC</dt>
            <dd className="font-medium">{waste.receivingPic ?? "—"}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">Description</dt>
            <dd className="whitespace-pre-wrap">{waste.description}</dd>
          </div>
          {waste.remark && (
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Remark</dt>
              <dd className="whitespace-pre-wrap">{waste.remark}</dd>
            </div>
          )}
        </dl>

        {/* ── Signature ── */}
        <div className="rounded-lg border p-3 space-y-2">
          <p className="text-xs font-medium">Signature</p>
          {waste.signedByUserId != null ? (
            <div className="flex items-start gap-3">
              <img
                src={signatureImageUrl(waste.signedByUserId)}
                alt=""
                className="h-12 object-contain bg-white rounded border px-2"
                // A signer who has never uploaded a signature image still has
                // a valid, recorded signature — the name and timestamp beside
                // this are the record. Hide the broken image rather than
                // showing a torn-paper icon on a signed form.
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = "none";
                }}
              />
              <div className="text-xs">
                <p className="font-medium">{waste.signedByName}</p>
                {waste.signedByPosition && (
                  <p className="text-muted-foreground">
                    {waste.signedByPosition}
                  </p>
                )}
                <p className="text-muted-foreground">
                  {waste.signedAt
                    ? new Date(waste.signedAt).toLocaleString("en-MY")
                    : ""}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="ml-auto gap-1.5"
                disabled={unsign.isPending}
                onClick={() => unsign.mutate()}
              >
                <Undo2 className="w-3.5 h-3.5" /> Remove
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <p className="text-xs text-muted-foreground">
                Not signed. Signing records your name and position as they are
                now, so the form keeps saying what it said when it was signed.
              </p>
              <Button
                size="sm"
                className="ml-auto gap-1.5 shrink-0"
                disabled={sign.isPending || currentUserId == null}
                onClick={() => sign.mutate()}
              >
                <PenLine className="w-3.5 h-3.5" /> Sign
              </Button>
            </div>
          )}
        </div>

        {/* ── Photographs ── */}
        <div className="space-y-2">
          <p className="text-xs font-medium">
            Pictures of the disposal
            <span className="text-muted-foreground font-normal">
              {" "}
              · {waste.photos.length} of {MAX_WASTE_PHOTOS}
            </span>
          </p>
          {waste.photos.length === 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-dashed p-4 text-xs text-muted-foreground">
              <ImageOff className="w-4 h-4" />
              No photographs attached yet.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {waste.photos.map((p) => (
                <div key={p.id} className="relative group">
                  <img
                    src={scheduledWastePhotoUrl(p.id)}
                    alt={p.originalName}
                    className="w-full h-28 object-cover rounded border"
                  />
                  <button
                    onClick={() => removePhoto.mutate(p.id)}
                    className="absolute top-1 right-1 bg-background/90 border rounded p-1 opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Remove photo"
                  >
                    <Trash2 className="w-3 h-3 text-destructive" />
                  </button>
                </div>
              ))}
            </div>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={uploading || photoRoom <= 0}
            onClick={() => fileInput.current?.click()}
          >
            {uploading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            {photoRoom <= 0
              ? `Maximum ${MAX_WASTE_PHOTOS} photos — remove one to add another`
              : "Upload photos"}
          </Button>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            className="gap-1.5"
            onClick={() => setTimeout(() => printArea("scheduled-waste"), 50)}
          >
            <Printer className="w-4 h-4" /> Generate Form
          </Button>
        </DialogFooter>

        {/* Portalled to be a direct child of <body>: the print rule that gives
            this form its page hides body's other children, and nesting it
            inside the dialog would hide it along with them. */}
        {createPortal(
          <div
            className="scheduled-waste-print-area"
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              opacity: 0,
              pointerEvents: "none",
              zIndex: -1,
            }}
          >
            <ScheduledWasteDocument waste={waste} />
          </div>,
          document.body,
        )}
      </DialogContent>
    </Dialog>
  );
}
