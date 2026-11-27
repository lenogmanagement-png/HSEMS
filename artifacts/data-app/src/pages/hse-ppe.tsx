import { PpeQrManagement } from "@/components/ppe-qr-management";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Package,
  Plus,
  AlertTriangle,
  AlertCircle,
  Boxes,
  Users,
  Wallet,
  ClipboardList,
  PackagePlus,
  UserPlus,
  Undo2,
  Pencil,
  ShieldAlert,
  Trash2,
  Share2,
  Search,
  Upload,
  ChevronDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RTooltip,
  Legend,
  ResponsiveContainer,
  Cell,
} from "recharts";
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
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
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
import { SearchableSelect } from "@/components/searchable-select";
import { useToast } from "@/hooks/use-toast";
import {
  SectionHeader,
  ReportCard,
  ChartCard,
  DataTable,
  KpiRow,
  KpiTile,
  FilterBar,
  FilterSelect,
  ReportTabsList,
  ReportTab,
  StatusBadge,
} from "@/components/report-ui";
import {
  useAccents,
  useChartPalette,
  tooltipStyle,
  gridStyle,
  axisTick,
  legendCaps,
} from "@/lib/chart-palette";
import {
  listPpeStock,
  listPpeItems,
  updatePpeItem,
  getPpeStockSnapshot,
  listPpeAdjustments,
  type PpeStockSnapshot,
  listPpeVerification,
  listPpeIssuance,
  createPpeItem,
  createPpeReceipt,
  createPpeIssuanceBatch,
  delegatePpeIssuance,
  deletePpeIssuance,
  updatePpeIssuance,
  listHseLocations,
  type PpeItem,
  type PpeIssuanceRow,
} from "@/lib/hse-ms-api";
import { useHseContractOptions, useHseContractLabels } from "@/lib/hse-contract-options";
import { PPE_PRESETS, ppeItemName } from "@/lib/ppe-catalogue";
import { SpreadsheetImportDialog } from "@/components/spreadsheet-import-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { canImportHse } from "@/lib/hse-import-columns";
import {
  makeResolvers,
  importPpeItem,
  importPpeReceipt,
  importPpeIssuance,
  PPE_ITEM_IMPORT_COLUMNS,
  PPE_RECEIPT_IMPORT_COLUMNS,
  PPE_ISSUANCE_IMPORT_COLUMNS,
} from "@/lib/ppe-import";

type PpeImportKind = "items" | "receipts" | "issuance";
import { useAuth } from "@/components/auth-provider";
import { Badge } from "@/components/ui/badge";

/** Kept in step with PPE_UNITS and PPE_CONDITIONS in the schema. */
const UNITS = [
  { value: "pcs", label: "Pcs" },
  { value: "pair", label: "Pair" },
  { value: "box", label: "Box" },
];
const CONDITIONS = ["Good", "Fair", "Poor"];
const MANUAL = "__manual__";
const NONE = "__none__";

const NUM = (n: number | string | null) =>
  n == null ? "—" : Math.round(Number(n)).toLocaleString("en-MY");


/**
 * Registering a catalogue item.
 *
 * Guided rather than free text: pick the category, then the colour or type,
 * then the size, and the name is composed for you. That is the whole point —
 * one helmet typed three ways is three items, each with a third of the stock,
 * and no reorder alert that means anything. "Other" is still there for
 * whatever the standing list does not cover.
 */
function AddItemDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const EMPTY = {
    category: "",
    variant: "",
    size: "",
    manualName: "",
    unit: "pcs",
    itemClass: "",
    unitCost: "",
    minStock: "",
    reorderLevel: "",
  };
  const [form, setForm] = useState(EMPTY);

  const preset = PPE_PRESETS.find((p) => p.category === form.category);
  const isManual = form.category === MANUAL;
  const name = isManual
    ? form.manualName.trim()
    : form.category
      ? ppeItemName({ category: form.category, variant: form.variant, size: form.size })
      : "";

  const create = useMutation({
    mutationFn: () =>
      createPpeItem({
        name,
        category: isManual ? null : form.category,
        variant: isManual ? null : form.variant || null,
        size: isManual ? null : form.size || null,
        unit: form.unit,
        itemClass: form.itemClass || null,
        unitCost: form.unitCost.trim() || null,
        minStock: Number(form.minStock) || 0,
        reorderLevel: Number(form.reorderLevel) || 0,
      } as Partial<PpeItem>),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hse-ppe-items"] });
      qc.invalidateQueries({ queryKey: ["hse-ppe-stock"] });
      setForm(EMPTY);
      onOpenChange(false);
      toast({ title: "PPE item registered" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Could not register the item",
        description: String(err instanceof Error ? err.message : err),
        variant: "destructive",
      }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Register PPE Item</DialogTitle>
          <DialogDescription>
            Adds an item to the catalogue. Stock is added separately, through
            Record Receipt.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs">Item</Label>
            <Select
              value={form.category}
              onValueChange={(v) =>
                // Variant and size belong to the category — carrying them
                // across would compose a name like "Respirator — Dark Green".
                setForm({ ...form, category: v, variant: "", size: "" })
              }
            >
              <SelectTrigger className="h-9"><SelectValue placeholder="Select an item…" /></SelectTrigger>
              <SelectContent>
                {PPE_PRESETS.map((p) => (
                  <SelectItem key={p.category} value={p.category}>{p.category}</SelectItem>
                ))}
                <SelectItem value={MANUAL}>Other — enter manually</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {isManual && (
            <div className="space-y-1">
              <Label className="text-xs">Item name</Label>
              <Input
                className="h-9"
                placeholder="e.g. Face Shield"
                value={form.manualName}
                onChange={(e) => setForm({ ...form, manualName: e.target.value })}
              />
            </div>
          )}

          {preset && preset.variants.length > 0 && (
            <div className="space-y-1">
              <Label className="text-xs">
                {preset.category === "Safety Helmet" || preset.category === "Coverall"
                  ? "Colour"
                  : "Type"}
              </Label>
              <Select
                value={form.variant}
                onValueChange={(v) => setForm({ ...form, variant: v })}
              >
                <SelectTrigger className="h-9"><SelectValue placeholder="Select…" /></SelectTrigger>
                <SelectContent>
                  {preset.variants.map((v) => (
                    <SelectItem key={v} value={v}>{v}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {preset && preset.sizes.length > 0 && (
            <div className="space-y-1">
              <Label className="text-xs">Size</Label>
              <Select
                value={form.size || NONE}
                onValueChange={(v) => setForm({ ...form, size: v === NONE ? "" : v })}
              >
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No size</SelectItem>
                  {preset.sizes.map((z) => (
                    <SelectItem key={z} value={z}>{z}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Unit</Label>
              <Select value={form.unit} onValueChange={(v) => setForm({ ...form, unit: v })}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {UNITS.map((u) => (
                    <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Class</Label>
              <Select
                value={form.itemClass || NONE}
                onValueChange={(v) =>
                  setForm({ ...form, itemClass: v === NONE ? "" : v })
                }
              >
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Unclassified</SelectItem>
                  <SelectItem value="returnable">Returnable</SelectItem>
                  <SelectItem value="consumable">Consumable</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Price per unit (RM)</Label>
              <Input
                className="h-9"
                type="number"
                step="0.01"
                min="0"
                value={form.unitCost}
                onChange={(e) => setForm({ ...form, unitCost: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Minimum stock</Label>
              <Input
                className="h-9"
                type="number"
                min="0"
                value={form.minStock}
                onChange={(e) => setForm({ ...form, minStock: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Reorder at</Label>
              <Input
                className="h-9"
                type="number"
                min="0"
                value={form.reorderLevel}
                onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })}
              />
            </div>
          </div>

          {name && (
            <p className="text-[11px] text-muted-foreground">
              Registers as <strong>{name}</strong>, counted in{" "}
              {UNITS.find((u) => u.value === form.unit)?.label.toLowerCase()}.
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!name || create.isPending} onClick={() => create.mutate()}>
            Register
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Issuing PPE to a person.
 *
 * The register has to identify the holder months later, so it takes the NRIC
 * and phone number alongside the name — most holders are site crew with no
 * account and no employee record to look any of it up from. The contract
 * comes from the same list Manpower Entry Monitoring uses, so a person's PPE
 * and their plant entry are filed against the same contract.
 */
/**
 * Edit an item already in the catalogue.
 *
 * Deliberately a flat form rather than the category/variant/size composer the
 * register dialog uses: an item's name is already settled by the time anyone
 * edits it, and recomposing it from presets would rename items that were
 * entered manually. What actually gets edited here is the part that was not
 * known at registration — most often the price.
 */
function EditItemDialog({
  item,
  locationId,
  onOpenChange,
}: {
  item: PpeItem | null;
  locationId?: number;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const canAdjust = !!user && user.id > 0 && user.status === "approved" &&
    (user.role === "hse_super_admin" || user.role === "super_admin");
  const [snapshot, setSnapshot] = useState<PpeStockSnapshot | null>(null);
  const [newQuantity, setNewQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [reviewMessage, setReviewMessage] = useState("");
  const requestId = useRef(crypto.randomUUID());
  const submitting = useRef(false);
  const { data: history = [] } = useQuery({
    queryKey: ["hse-ppe-adjustments", item?.id, locationId],
    queryFn: () => listPpeAdjustments(item!.id, locationId),
    enabled: !!item,
  });
  useEffect(() => {
    let cancelled = false;
    setSnapshot(null);
    setNewQuantity("");
    setReason("");
    setConfirming(false);
    setReviewMessage("");
    requestId.current = crypto.randomUUID();
    if (item) getPpeStockSnapshot(item.id, locationId).then(value => {
      if (!cancelled) { setSnapshot(value); setNewQuantity(String(value.quantity)); }
    }).catch(() => { if (!cancelled) setReviewMessage("Could not load current stock. Close and reopen to retry."); });
    return () => { cancelled = true; };
  }, [item?.id, locationId]);
  const quantityChanged = canAdjust && !!snapshot && (newQuantity.trim() === "" || Number(newQuantity) !== snapshot.quantity);
  const quantityValid = newQuantity.trim() !== "" && Number.isInteger(Number(newQuantity)) &&
    Number(newQuantity) >= 0 && Number(newQuantity) <= 2147483647;
  const adjustmentValid = !quantityChanged || (quantityValid && !!reason.trim() && reason.trim().length <= 500);
  const refreshSnapshot = async () => {
    const latest = await getPpeStockSnapshot(item!.id, locationId);
    setSnapshot(latest);
    setNewQuantity(String(latest.quantity));
    setConfirming(false);
    requestId.current = crypto.randomUUID();
    setReviewMessage("Stock has changed. Review the latest quantity, enter your correction again and confirm.");
  };
  const [form, setForm] = useState({
    name: "",
    unit: "pcs",
    itemClass: "",
    unitCost: "",
    minStock: "",
    reorderLevel: "",
  });

  // Re-seed whenever a different item is opened. Keyed on id so reopening the
  // same row after a cancelled edit restores the stored values.
  useEffect(() => {
    if (!item) return;
    setForm({
      name: item.name ?? "",
      unit: item.unit ?? "pcs",
      itemClass: item.itemClass ?? "",
      unitCost: item.unitCost ?? "",
      minStock: String(item.minStock ?? 0),
      reorderLevel: String(item.reorderLevel ?? 0),
    });
  }, [item?.id]);

  const save = useMutation({
    mutationFn: () =>
      updatePpeItem(item!.id, {
        name: form.name.trim(),
        unit: form.unit,
        itemClass: form.itemClass || null,
        unitCost: form.unitCost.trim() || null,
        minStock: Number(form.minStock) || 0,
        reorderLevel: Number(form.reorderLevel) || 0,
        ...(quantityChanged ? { stockAdjustment: {
          previousQuantity: snapshot!.quantity,
          newQuantity: Number(newQuantity),
          expectedRevision: snapshot!.revision,
          reason: reason.trim(),
          requestId: requestId.current,
          locationId: locationId ?? null,
        } } : {}),
      }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["hse-ppe-items"] }),
        qc.invalidateQueries({ queryKey: ["hse-ppe-stock"] }),
        qc.invalidateQueries({ queryKey: ["hse-ppe-adjustments"] }),
        qc.invalidateQueries({ queryKey: ["hse-dashboard"] }),
      ]);
      onOpenChange(false);
      toast({ title: "PPE item updated" });
    },
    onError: async (err: unknown) => {
      if ((err as { status?: number }).status === 409) {
        try { await refreshSnapshot(); } catch { setReviewMessage("Could not reload stock. Close and reopen the item."); }
      }
      toast({ title: "Could not update the item", description: String(err instanceof Error ? err.message : err), variant: "destructive" });
    },
    onSettled: () => { submitting.current = false; },
  });

  const submit = () => {
    if (submitting.current) return;
    submitting.current = true;
    save.mutate();
  };
  const reviewAdjustment = async () => {
    if (submitting.current) return;
    submitting.current = true;
    try {
      const latest = await getPpeStockSnapshot(item!.id, locationId);
      if (latest.revision !== snapshot?.revision || latest.quantity !== snapshot?.quantity) {
        await refreshSnapshot();
      } else { setConfirming(true); }
    } catch (err) {
      toast({ title: "Could not check current stock", description: String(err), variant: "destructive" });
    } finally { submitting.current = false; }
  };

  return (
    <>
    <Dialog open={!!item} onOpenChange={v => { if (!save.isPending) onOpenChange(v); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit PPE Item</DialogTitle>
          <DialogDescription>
            Edit item details and review stock for {locationId ? "the selected location" : "all locations"}.
            Authorized HSE Admins can record a physical stock correction.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs">Item name</Label>
            <Input
              className="h-9"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Unit</Label>
              <Select value={form.unit} onValueChange={(v) => setForm({ ...form, unit: v })}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {UNITS.map((u) => (
                    <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Class</Label>
              <Select
                value={form.itemClass || NONE}
                onValueChange={(v) =>
                  setForm({ ...form, itemClass: v === NONE ? "" : v })
                }
              >
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Unclassified</SelectItem>
                  <SelectItem value="returnable">Returnable</SelectItem>
                  <SelectItem value="consumable">Consumable</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Price per unit (RM)</Label>
              <Input
                className="h-9"
                type="number"
                step="0.01"
                min="0"
                placeholder="Not set"
                value={form.unitCost}
                onChange={(e) => setForm({ ...form, unitCost: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Minimum stock</Label>
              <Input
                className="h-9"
                type="number"
                min="0"
                value={form.minStock}
                onChange={(e) => setForm({ ...form, minStock: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Reorder at</Label>
              <Input
                className="h-9"
                type="number"
                min="0"
                value={form.reorderLevel}
                onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ppe-current-quantity">Current On-Hand Quantity</Label>
            <Input id="ppe-current-quantity" value={snapshot?.quantity ?? "Loading…"} readOnly />
          </div>
          {canAdjust && <>
            <div className="space-y-1">
              <Label htmlFor="ppe-new-quantity">New On-Hand Quantity</Label>
              <Input id="ppe-new-quantity" type="number" min="0" step="1" value={newQuantity}
                disabled={!snapshot || save.isPending} onChange={e => { setNewQuantity(e.target.value); requestId.current = crypto.randomUUID(); }} />
              <p className="text-xs text-muted-foreground">Whole units only. An all-locations adjustment is recorded without a location.</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ppe-adjustment-reason">Reason for Adjustment</Label>
              <Input id="ppe-adjustment-reason" list="ppe-adjustment-reasons" value={reason} maxLength={500}
                placeholder="Required when quantity changes" disabled={save.isPending}
                onChange={e => { setReason(e.target.value); requestId.current = crypto.randomUUID(); }} />
              <datalist id="ppe-adjustment-reasons">
                {["Physical Stock Count Correction", "Damaged / Lost PPE", "Initial Stock Correction", "Inventory Reconciliation", "Other"].map(r => <option key={r} value={r} />)}
              </datalist>
            </div>
            {quantityChanged && !adjustmentValid && <p role="alert" className="text-sm text-destructive">Enter a non-negative whole quantity and a reason.</p>}
          </>}
          {reviewMessage && <p role="alert" className="text-sm text-destructive">{reviewMessage}</p>}
          <section aria-label="Stock Adjustment History" className="space-y-2 border-t pt-3">
            <h3 className="font-medium">Stock Adjustment History</h3>
            {!history.length && <p className="text-xs text-muted-foreground">No stock adjustments recorded.</p>}
            {history.map(a => <div key={a.id} className="text-xs border-b pb-2">
              <p>{a.previous_quantity} → {a.new_quantity} ({a.difference > 0 ? "+" : ""}{a.difference}) · {a.location_name ?? "All locations (unassigned)"}</p>
              <p>{a.reason}</p>
              <p>{a.adjusted_by_name} · {new Date(a.adjusted_at).toLocaleString()}</p>
            </div>)}
          </section>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={save.isPending} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            disabled={!form.name.trim() || save.isPending || !adjustmentValid || (canAdjust && !snapshot)}
            onClick={() => quantityChanged ? void reviewAdjustment() : submit()}
          >
            {quantityChanged ? "Review Adjustment" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <AlertDialog open={confirming} onOpenChange={v => { if (!save.isPending) setConfirming(v); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Confirm Stock Adjustment</AlertDialogTitle>
          <AlertDialogDescription asChild><div className="space-y-2">
            <p>PPE Item Name: {form.name.trim()}</p>
            <p>Previous On-Hand Quantity: {snapshot?.quantity}</p>
            <p>New On-Hand Quantity: {newQuantity}</p>
            <p>Adjustment Difference: {Number(newQuantity) - (snapshot?.quantity ?? 0) > 0 ? "+" : ""}{Number(newQuantity) - (snapshot?.quantity ?? 0)}</p>
            <p>Reason for Adjustment: {reason.trim()}</p>
          </div></AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={save.isPending}>Cancel</AlertDialogCancel>
          <Button disabled={save.isPending} onClick={submit}>Confirm Adjustment</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}

/**
 * Issue PPE — one person, one or more items.
 *
 * The person is keyed once and the items are a list under it, because that is
 * how the hand-over actually happens: someone collects a helmet, a coverall
 * and two pairs of gloves at the same counter and signs once. The server
 * still writes one row per item under a shared batch id, so each item returns
 * and counts against stock on its own.
 */
function IssueDialog({
  open,
  onOpenChange,
  items,
  locationId,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  items: PpeItem[];
  locationId: number | null;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const contractOptions = useHseContractOptions();

  const EMPTY_LINE = {
    itemId: "",
    quantity: "1",
    size: "",
    brand: "",
    condition: "Good",
    remark: "",
  };
  type Line = typeof EMPTY_LINE;

  const EMPTY = {
    holderName: "",
    nric: "",
    phone: "",
    contractAttachedTo: "",
    issuedDate: new Date().toISOString().slice(0, 10),
    issuedBy: "",
  };
  const [form, setForm] = useState(EMPTY);
  const [lines, setLines] = useState<Line[]>([{ ...EMPTY_LINE }]);

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  // Every line needs an item; a line with none is not a half-filled loan, it
  // is a row the storekeeper has not got to yet.
  const filled = lines.filter((l) => l.itemId);
  const valid = !!form.holderName.trim() && filled.length === lines.length && lines.length > 0;

  const create = useMutation({
    mutationFn: () =>
      createPpeIssuanceBatch({
        locationId,
        holderName: form.holderName.trim(),
        nric: form.nric.trim() || null,
        phone: form.phone.trim() || null,
        contractAttachedTo: form.contractAttachedTo || null,
        issuedBy: form.issuedBy.trim() || null,
        issuedDate: form.issuedDate || null,
        lines: lines.map((l) => ({
          itemId: Number(l.itemId),
          quantity: Number(l.quantity) || 1,
          size: l.size.trim() || null,
          brand: l.brand.trim() || null,
          condition: l.condition || null,
          remark: l.remark.trim() || null,
        })),
      }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ["hse-ppe-issuance"] });
      qc.invalidateQueries({ queryKey: ["hse-ppe-stock"] });
      setForm(EMPTY);
      setLines([{ ...EMPTY_LINE }]);
      onOpenChange(false);
      toast({
        title:
          created.length > 1
            ? `${created.length} items issued to ${created[0]?.holderName ?? "holder"}`
            : "PPE issued",
      });
    },
    onError: (err: unknown) =>
      toast({
        title: "Could not record the issuance",
        description: String(err instanceof Error ? err.message : err),
        variant: "destructive",
      }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Issue PPE</DialogTitle>
          <DialogDescription>
            Records who took what. Add as many items as the person is taking —
            they are signed for as one hand-over but each item is returned, and
            counts against on-hand stock, on its own.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label className="text-xs">Name</Label>
            <Input
              className="h-9"
              value={form.holderName}
              onChange={(e) => setForm({ ...form, holderName: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">NRIC</Label>
            <Input
              className="h-9"
              placeholder="e.g. 900101-01-5555"
              value={form.nric}
              onChange={(e) => setForm({ ...form, nric: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Phone number</Label>
            <Input
              className="h-9"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Date</Label>
            <Input
              className="h-9"
              type="date"
              value={form.issuedDate}
              onChange={(e) => setForm({ ...form, issuedDate: e.target.value })}
            />
          </div>
          <div className="space-y-1 col-span-2">
            <Label className="text-xs">Contract</Label>
            <SearchableSelect
              value={form.contractAttachedTo}
              onChange={(v) => setForm({ ...form, contractAttachedTo: v })}
              options={contractOptions.map(({ value, label }) => ({ value, label }))}
              placeholder="Select a contract…"
              searchPlaceholder="Search by CTR number, reference or description…"
              emptyText="No matching contract."
            />
          </div>
          <div className="space-y-1 col-span-2">
            <Label className="text-xs">Issued by</Label>
            <Input
              className="h-9"
              placeholder="e.g. Syahmi"
              value={form.issuedBy}
              onChange={(e) => setForm({ ...form, issuedBy: e.target.value })}
            />
          </div>
        </div>

        <div className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between">
            <Label className="text-xs font-semibold">
              Items taken ({lines.length})
            </Label>
            <Button
              variant="outline"
              size="sm"
              className="h-7 gap-1 text-[11px]"
              onClick={() => setLines((ls) => [...ls, { ...EMPTY_LINE }])}
            >
              <Plus className="h-3 w-3" /> Add item
            </Button>
          </div>

          {lines.map((line, i) => (
            <div
              key={i}
              className="rounded-md border border-card-border p-3 space-y-2.5"
            >
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Item {i + 1}
                </span>
                {lines.length > 1 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 ml-auto gap-1 text-[11px] text-muted-foreground"
                    onClick={() =>
                      setLines((ls) => ls.filter((_, j) => j !== i))
                    }
                  >
                    <Trash2 className="h-3 w-3" /> Remove
                  </Button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1 col-span-2">
                  <Label className="text-xs">Item taken</Label>
                  <SearchableSelect
                    value={line.itemId}
                    onChange={(v) => setLine(i, { itemId: v })}
                    options={items.map((it) => ({
                      value: String(it.id),
                      label: it.name,
                    }))}
                    placeholder="Select an item…"
                    searchPlaceholder="Search the catalogue…"
                    emptyText="No matching item. Register it first."
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Quantity</Label>
                  <Input
                    className="h-9"
                    type="number"
                    min={1}
                    value={line.quantity}
                    onChange={(e) => setLine(i, { quantity: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Condition</Label>
                  <Select
                    value={line.condition}
                    onValueChange={(v) => setLine(i, { condition: v })}
                  >
                    <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CONDITIONS.map((c) => (
                        <SelectItem key={c} value={c}>{c}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Size</Label>
                  <Input
                    className="h-9"
                    value={line.size}
                    onChange={(e) => setLine(i, { size: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Brand</Label>
                  <Input
                    className="h-9"
                    value={line.brand}
                    onChange={(e) => setLine(i, { brand: e.target.value })}
                  />
                </div>
                <div className="space-y-1 col-span-2">
                  <Label className="text-xs">Remark</Label>
                  <Textarea
                    rows={2}
                    value={line.remark}
                    onChange={(e) => setLine(i, { remark: e.target.value })}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!valid || create.isPending} onClick={() => create.mutate()}>
            {lines.length > 1 ? `Issue ${lines.length} items` : "Issue"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Correct an issuance record.
 *
 * The register is often keyed in before the details are known — issued to a
 * crew, or under a placeholder — and the owner is filled in once someone
 * works out who actually took it. Reassigning here rewrites the same record
 * rather than closing it and opening another, because the item never moved:
 * only what is known about who holds it changed.
 *
 * The return block is left to ReturnDialog, which is the step that records it.
 */
function EditIssuanceDialog({
  row,
  onOpenChange,
}: {
  row: PpeIssuanceRow | null;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState({
    holderName: "",
    nric: "",
    phone: "",
    contractAttachedTo: "",
    issuedBy: "",
    issuedDate: "",
    quantity: "1",
    condition: "",
    remark: "",
  });

  useEffect(() => {
    if (!row) return;
    setForm({
      holderName: row.holderName ?? "",
      nric: row.nric ?? "",
      phone: row.phone ?? "",
      contractAttachedTo: row.contractAttachedTo ?? "",
      issuedBy: row.issuedBy ?? "",
      issuedDate: row.issuedDate ?? "",
      quantity: String(row.quantity ?? 1),
      condition: row.condition ?? "",
      remark: row.remark ?? "",
    });
  }, [row?.id]);

  const save = useMutation({
    mutationFn: () =>
      updatePpeIssuance(row!.id, {
        holderName: form.holderName.trim(),
        nric: form.nric.trim() || null,
        phone: form.phone.trim() || null,
        contractAttachedTo: form.contractAttachedTo.trim() || null,
        issuedBy: form.issuedBy.trim() || null,
        issuedDate: form.issuedDate || null,
        quantity: Number(form.quantity) || 1,
        condition: form.condition || null,
        remark: form.remark.trim() || null,
      } as Partial<PpeIssuanceRow>),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hse-ppe-issuance"] });
      qc.invalidateQueries({ queryKey: ["hse-ppe-stock"] });
      qc.invalidateQueries({ queryKey: ["hse-ppe-verification"] });
      onOpenChange(false);
      toast({ title: "Issuance record updated" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Could not update the record",
        description: String(err instanceof Error ? err.message : err),
        variant: "destructive",
      }),
  });

  return (
    <Dialog open={!!row} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit Issuance Record</DialogTitle>
          <DialogDescription>
            {row?.itemName ? `${row.itemName} — ` : ""}
            change who holds this item and the details recorded against it.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1 col-span-2">
            <Label className="text-xs">Name</Label>
            <Input
              className="h-9"
              value={form.holderName}
              onChange={(e) => setForm({ ...form, holderName: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">NRIC</Label>
            <Input
              className="h-9"
              value={form.nric}
              onChange={(e) => setForm({ ...form, nric: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Phone</Label>
            <Input
              className="h-9"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Contract</Label>
            <Input
              className="h-9"
              value={form.contractAttachedTo}
              onChange={(e) =>
                setForm({ ...form, contractAttachedTo: e.target.value })
              }
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Issued by</Label>
            <Input
              className="h-9"
              value={form.issuedBy}
              onChange={(e) => setForm({ ...form, issuedBy: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Issued date</Label>
            <Input
              className="h-9"
              type="date"
              value={form.issuedDate}
              onChange={(e) => setForm({ ...form, issuedDate: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Quantity</Label>
            <Input
              className="h-9"
              type="number"
              min="1"
              value={form.quantity}
              onChange={(e) => setForm({ ...form, quantity: e.target.value })}
            />
          </div>
          <div className="space-y-1 col-span-2">
            <Label className="text-xs">Condition on issue</Label>
            <Select
              value={form.condition || NONE}
              onValueChange={(v) =>
                setForm({ ...form, condition: v === NONE ? "" : v })
              }
            >
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not recorded</SelectItem>
                {CONDITIONS.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1 col-span-2">
            <Label className="text-xs">Remark</Label>
            <Input
              className="h-9"
              value={form.remark}
              onChange={(e) => setForm({ ...form, remark: e.target.value })}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            disabled={!form.holderName.trim() || save.isPending}
            onClick={() => save.mutate()}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Hand a holding on to someone else.
 *
 * Asks for the same things as issuing does, because that is what it is from
 * the delegate's side — they are now the holder and have to be identifiable
 * months later. The item is not asked for: it is the one being passed on, and
 * a delegation that could change it would be a new issue under the wrong name.
 */
function DelegateDialog({
  row,
  onOpenChange,
}: {
  row: PpeIssuanceRow | null;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const contractOptions = useHseContractOptions();
  const EMPTY = {
    holderName: "",
    nric: "",
    phone: "",
    contractAttachedTo: "",
    issuedBy: "",
    issuedDate: new Date().toISOString().slice(0, 10),
    quantity: "1",
    size: "",
    brand: "",
    condition: "Good",
    remark: "",
  };
  const [form, setForm] = useState(EMPTY);

  // Reopening for a different holding must not carry the last one's details
  // over — the fields are about the person receiving it.
  useEffect(() => {
    if (row) {
      setForm({
        ...EMPTY,
        // The delegate takes over what the holder was signed for, and the
        // item's own details travel with it rather than being re-keyed.
        quantity: String(row.quantity),
        size: row.size ?? "",
        brand: row.brand ?? "",
        // Whoever holds it now is the one handing it over.
        issuedBy: row.holderName,
        contractAttachedTo: row.contractAttachedTo ?? "",
      });
    }
  }, [row?.id]);

  const save = useMutation({
    mutationFn: () =>
      delegatePpeIssuance(row!.id, {
        holderName: form.holderName.trim(),
        nric: form.nric.trim() || null,
        phone: form.phone.trim() || null,
        contractAttachedTo: form.contractAttachedTo || null,
        issuedBy: form.issuedBy.trim() || null,
        issuedDate: form.issuedDate || null,
        quantity: Number(form.quantity) || 1,
        size: form.size.trim() || null,
        brand: form.brand.trim() || null,
        condition: form.condition || null,
        remark: form.remark.trim() || null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hse-ppe-issuance"] });
      qc.invalidateQueries({ queryKey: ["hse-ppe-verification"] });
      onOpenChange(false);
      toast({ title: "PPE delegated" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Could not delegate the holding",
        description: String(err instanceof Error ? err.message : err),
        variant: "destructive",
      }),
  });

  return (
    <Dialog open={!!row} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Delegate PPE</DialogTitle>
          <DialogDescription>
            Passes {row?.itemName ?? "this item"} from {row?.holderName} to
            someone else. The delegate becomes the holder and returns it
            themselves; the original record stays as it was, and on-hand stock
            does not change because nothing left the store.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label className="text-xs">Name</Label>
            <Input
              className="h-9"
              value={form.holderName}
              onChange={(e) => setForm({ ...form, holderName: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">NRIC</Label>
            <Input
              className="h-9"
              placeholder="e.g. 900101-01-5555"
              value={form.nric}
              onChange={(e) => setForm({ ...form, nric: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Phone number</Label>
            <Input
              className="h-9"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Date</Label>
            <Input
              className="h-9"
              type="date"
              value={form.issuedDate}
              onChange={(e) => setForm({ ...form, issuedDate: e.target.value })}
            />
          </div>
          <div className="space-y-1 col-span-2">
            <Label className="text-xs">Contract</Label>
            <SearchableSelect
              value={form.contractAttachedTo}
              onChange={(v) => setForm({ ...form, contractAttachedTo: v })}
              options={contractOptions.map(({ value, label }) => ({ value, label }))}
              placeholder="Select a contract…"
              searchPlaceholder="Search by CTR number, reference or description…"
              emptyText="No matching contract."
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Quantity</Label>
            <Input
              className="h-9"
              type="number"
              min={1}
              max={row?.quantity ?? 1}
              value={form.quantity}
              onChange={(e) => setForm({ ...form, quantity: e.target.value })}
            />
            <p className="text-[10px] text-muted-foreground">
              Held: {row?.quantity ?? 0}
              {row?.unit ? ` ${row.unit}` : ""}. Part of a holding can be
              passed on — the rest stays with {row?.holderName}.
            </p>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Delegated by</Label>
            <Input
              className="h-9"
              value={form.issuedBy}
              onChange={(e) => setForm({ ...form, issuedBy: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Size</Label>
            <Input
              className="h-9"
              value={form.size}
              onChange={(e) => setForm({ ...form, size: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Brand</Label>
            <Input
              className="h-9"
              value={form.brand}
              onChange={(e) => setForm({ ...form, brand: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Condition</Label>
            <Select
              value={form.condition}
              onValueChange={(v) => setForm({ ...form, condition: v })}
            >
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {CONDITIONS.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1 col-span-2">
            <Label className="text-xs">Remark</Label>
            <Textarea
              rows={2}
              value={form.remark}
              onChange={(e) => setForm({ ...form, remark: e.target.value })}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            disabled={
              !form.holderName.trim() ||
              !(Number(form.quantity) > 0) ||
              save.isPending
            }
            onClick={() => save.mutate()}
          >
            Delegate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReturnDialog({
  row,
  onOpenChange,
}: {
  row: PpeIssuanceRow | null;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState({
    returnedDate: new Date().toISOString().slice(0, 10),
    returnCondition: "Good",
    returnRemark: "",
  });

  const save = useMutation({
    mutationFn: () =>
      updatePpeIssuance(row!.id, {
        returned: true,
        returnedDate: form.returnedDate || null,
        returnCondition: form.returnCondition || null,
        returnRemark: form.returnRemark.trim() || null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hse-ppe-issuance"] });
      onOpenChange(false);
      toast({ title: "Return recorded" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Could not record the return",
        description: String(err instanceof Error ? err.message : err),
        variant: "destructive",
      }),
  });

  return (
    <Dialog open={row !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Record Return</DialogTitle>
          <DialogDescription>
            {row && (
              <>
                {row.itemName} held by {row.holderName}. The holding stays on
                the register; returned PPE is not added back to stock.
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs">Return date</Label>
            <Input
              className="h-9"
              type="date"
              value={form.returnedDate}
              onChange={(e) => setForm({ ...form, returnedDate: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Condition on return</Label>
            <Select
              value={form.returnCondition}
              onValueChange={(v) => setForm({ ...form, returnCondition: v })}
            >
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {CONDITIONS.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Remark</Label>
            <Textarea
              rows={2}
              placeholder="e.g. Torn at the knee, not reissuable"
              value={form.returnRemark}
              onChange={(e) => setForm({ ...form, returnRemark: e.target.value })}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            Record return
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function HsePpePage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const accents = useAccents();
  const palette = useChartPalette();
  const [locationId, setLocationId] = useState("all");
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [addItemOpen, setAddItemOpen] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [returning, setReturning] = useState<PpeIssuanceRow | null>(null);
  const [delegating, setDelegating] = useState<PpeIssuanceRow | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PpeIssuanceRow | null>(
    null,
  );
  const [editingItem, setEditingItem] = useState<PpeItem | null>(null);
  const [editingIssuance, setEditingIssuance] = useState<PpeIssuanceRow | null>(
    null,
  );
  const [showReturned, setShowReturned] = useState(false);
  const [importKind, setImportKind] = useState<PpeImportKind | null>(null);
  // Scoped to the Stock tab, and separate from the page-level location
  // filter: that one changes which movements the numbers are derived from,
  // these only narrow which of the derived rows are shown.
  const [stockSearch, setStockSearch] = useState("");
  const [stockStatus, setStockStatus] = useState("all");
  const [stockCategory, setStockCategory] = useState("all");
  const [stockClass, setStockClass] = useState("all");
  const [receipt, setReceipt] = useState({
    itemId: "",
    quantity: "",
    receivedDate: "",
    supplier: "",
  });

  const { user } = useAuth();
  const locFilter = locationId === "all" ? undefined : Number(locationId);

  const { data: locations = [] } = useQuery({
    queryKey: ["hse-locations"],
    queryFn: listHseLocations,
  });
  const { data: stock = [], isLoading } = useQuery({
    queryKey: ["hse-ppe-stock", locationId],
    queryFn: () => listPpeStock(locFilter),
  });
  const { data: items = [] } = useQuery({
    queryKey: ["hse-ppe-items"],
    queryFn: listPpeItems,
  });
  const { data: issuance = [] } = useQuery({
    queryKey: ["hse-ppe-issuance", locationId],
    queryFn: () => listPpeIssuance(locFilter),
  });

  const addReceipt = useMutation({
    mutationFn: () =>
      createPpeReceipt({
        itemId: Number(receipt.itemId),
        locationId: locFilter ?? null,
        quantity: Number(receipt.quantity),
        receivedDate: receipt.receivedDate || null,
        supplier: receipt.supplier || null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hse-ppe-stock"] });
      setReceiptOpen(false);
      setReceipt({ itemId: "", quantity: "", receivedDate: "", supplier: "" });
      toast({ title: "Stock receipt recorded" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Could not record receipt",
        description: String(err instanceof Error ? err.message : err),
        variant: "destructive",
      }),
  });

  /**
   * Remove a holding outright. For a mis-keyed entry — a holding that came to
   * an end is recorded with Return, which keeps the record that the person
   * had it. Deleting also puts the quantity back on the shelf, since on-hand
   * is received minus issued.
   */
  const removeIssuance = useMutation({
    mutationFn: (row: PpeIssuanceRow) => deletePpeIssuance(row.id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hse-ppe-issuance"] });
      qc.invalidateQueries({ queryKey: ["hse-ppe-stock"] });
      qc.invalidateQueries({ queryKey: ["hse-ppe-verification"] });
      setPendingDelete(null);
      toast({ title: "Holding deleted" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Could not delete the holding",
        description: String(err instanceof Error ? err.message : err),
        variant: "destructive",
      }),
  });

  const contractLabels = useHseContractLabels();

  // Only HSE super admins may see the verification view. The server enforces
  // this with requireHseSuperAdmin; disabling the query here just avoids a
  // guaranteed 403 for everyone else.
  const canManageQr = !!user && user.id > 0 && user.status === "approved" &&
    (user.role === "super_admin" || user.role === "hse_super_admin");
  const canVerify =
    user?.role === "super_admin" || user?.role === "hse_super_admin";

  // The same line the server draws with requireHseSuperAdmin / canDeleteHseRecord.
  // Hiding the button is a courtesy; the server is what enforces it.
  const canDelete =
    user?.role === "super_admin" || user?.role === "hse_super_admin";
  const { data: verificationData } = useQuery({
    queryKey: ["hse-ppe-verification", locationId],
    queryFn: () => listPpeVerification(locFilter),
    enabled: canVerify,
  });
  const verification = verificationData ?? [];

  // Item id -> catalogue row, so the stock table can show and edit the item
  // behind a derived stock line without a second lookup per row.
  const itemById = useMemo(
    () => new Map(items.map((i) => [i.id, i])),
    [items],
  );

  // Categories offered are the ones actually in the catalogue, so the filter
  // can never be set to something that matches nothing.
  const stockCategories = useMemo(
    () =>
      [...new Set(items.map((i) => i.category).filter(Boolean))].sort() as string[],
    [items],
  );

  /**
   * The stock rows the chart and the inventory table are drawn from.
   *
   * Both, not just the chart: they are the same rows on the same tab, and a
   * chart narrowed to four items above a table still listing forty reads as a
   * bug. The KPI tiles stay on the full set — they are the page's headline
   * counts, not a view of this tab.
   *
   * Category and class come from the catalogue rather than the derived stock
   * row, which carries only what the stock query returns.
   */
  const filteredStock = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return stock.filter((s) => {
      const item = itemById.get(s.id);
      if (q && !s.name.toLowerCase().includes(q)) return false;
      if (stockStatus !== "all" && s.status !== stockStatus) return false;
      if (stockCategory !== "all" && item?.category !== stockCategory) return false;
      // "unclassified" is a real state — items registered before the
      // consumable/returnable split — so it is selectable rather than being
      // lumped in with one of the two.
      if (stockClass === "unclassified") {
        if (item?.itemClass) return false;
      } else if (stockClass !== "all" && item?.itemClass !== stockClass) {
        return false;
      }
      return true;
    });
  }, [stock, itemById, stockSearch, stockStatus, stockCategory, stockClass]);

  const stockFiltersActive =
    stockSearch.trim() !== "" ||
    stockStatus !== "all" ||
    stockCategory !== "all" ||
    stockClass !== "all";

  const resetStockFilters = () => {
    setStockSearch("");
    setStockStatus("all");
    setStockCategory("all");
    setStockClass("all");
  };

  // Returned holdings stay on the register — they are the record that the
  // person had the item — but the list is read to answer "who is holding
  // what", so they are out of the way until asked for.
  //
  // Rows issued together are kept together and the holder is printed once: the
  // register is read as "what did this person take", and repeating the same
  // name, NRIC and contract down three lines hides that they were one
  // hand-over. Each row stays its own line because each item is returned on
  // its own.
  const visibleIssuance = useMemo(() => {
    const rows = showReturned ? issuance : issuance.filter((r) => !r.returned);

    // Order preserved from the server (newest issue first) and batch siblings
    // pulled up to the first row of their batch, so a loan reads as a block
    // wherever its date places it.
    const byBatch = new Map<string, PpeIssuanceRow[]>();
    const ordered: PpeIssuanceRow[] = [];
    // A delegation is emitted under its parent below, so it is skipped here —
    // unless the parent is filtered out of view (returned, hidden), in which
    // case it stands on its own rather than disappearing with it.
    const visibleIds = new Set(rows.map((r) => r.id));
    const parentVisible = (r: PpeIssuanceRow) =>
      r.delegatedFromId != null && visibleIds.has(r.delegatedFromId);

    for (const r of rows) {
      if (parentVisible(r)) continue;
      if (!r.batchId) {
        ordered.push(r);
        continue;
      }
      const group = byBatch.get(r.batchId);
      if (group) {
        group.push(r);
      } else {
        const fresh = [r];
        byBatch.set(r.batchId, fresh);
        ordered.push(r); // placeholder; expanded below
      }
    }

    // Delegations hang under the holding they came out of rather than
    // standing on their own line in date order — the register is read as
    // "who has this item now", and that answer is the chain, not two
    // unrelated rows that happen to name the same helmet.
    const byParent = new Map<number, PpeIssuanceRow[]>();
    for (const r of rows) {
      if (r.delegatedFromId == null) continue;
      const kids = byParent.get(r.delegatedFromId);
      if (kids) kids.push(r);
      else byParent.set(r.delegatedFromId, [r]);
    }
    const withDelegations = (
      r: PpeIssuanceRow,
      depth: number,
      firstOfBatch: boolean,
      batchSize: number,
    ): {
      row: PpeIssuanceRow;
      firstOfBatch: boolean;
      batchSize: number;
      depth: number;
      delegatedCount: number;
    }[] => {
      const kids = byParent.get(r.id) ?? [];
      return [
        { row: r, firstOfBatch, batchSize, depth, delegatedCount: kids.length },
        // Recursive: a delegate can pass the item on again, and each hand-over
        // sits under the one it came from.
        ...kids.flatMap((k) => withDelegations(k, depth + 1, true, 1)),
      ];
    };

    return ordered.flatMap((head) => {
      const group = head.batchId ? byBatch.get(head.batchId)! : [head];
      // A batch whose siblings are filtered out (returned, hidden) is no
      // longer a visible loan of many — it should not claim to be one.
      return group.flatMap((r, i) =>
        withDelegations(r, 0, i === 0, group.length),
      );
    });
  }, [issuance, showReturned]);

  // Unclassified is a real state — items registered before the consumable/
  // returnable split exists — so it reads as "—" rather than guessing one.
  const classBadge = (c: string | null) =>
    !c ? (
      <span className="text-muted-foreground">—</span>
    ) : (
      <Badge
        variant="outline"
        className={
          c === "returnable"
            ? "text-[10px] border-blue-500/40 text-blue-600"
            : "text-[10px] border-amber-500/40 text-amber-600"
        }
      >
        {c === "returnable" ? "Returnable" : "Consumable"}
      </Badge>
    );

  const statusBadge = (s: string) => (
    <StatusBadge
      status={s === "critical" ? "Critical" : s === "reorder" ? "Reorder" : "OK"}
    />
  );

  return (
    <div className="p-6 space-y-5 max-w-[1700px] mx-auto">
      <div className="flex items-center gap-2.5 flex-wrap">
        <Package className="w-5 h-5 text-primary" />
        <h1 className="font-display text-[22px] font-bold uppercase tracking-[0.16em] leading-none">
          PPE Management
        </h1>
        <div className="ml-auto flex flex-wrap gap-2">
          {canImportHse(user?.role) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="gap-1.5">
                  <Upload className="w-3.5 h-3.5" /> Import
                  <ChevronDown className="w-3 h-3 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onSelect={() => setImportKind("items")}>
                  <PackagePlus className="w-3.5 h-3.5 mr-2" /> Item catalogue
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setImportKind("receipts")}>
                  <Plus className="w-3.5 h-3.5 mr-2" /> Stock received
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setImportKind("issuance")}>
                  <UserPlus className="w-3.5 h-3.5 mr-2" /> Issuance register
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setAddItemOpen(true)}>
            <PackagePlus className="w-3.5 h-3.5" /> Register Item
          </Button>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setIssueOpen(true)}>
            <UserPlus className="w-3.5 h-3.5" /> Issue PPE
          </Button>
          <Button size="sm" className="gap-1.5" onClick={() => setReceiptOpen(true)}>
            <Plus className="w-3.5 h-3.5" /> Record Receipt
          </Button>
        </div>
      </div>

      <section aria-label="PPE dashboard summary" className="space-y-5">
        <FilterBar active={locationId !== "all"} onReset={() => setLocationId("all")}>
          <FilterSelect
            label="Location"
            value={locationId}
            onChange={setLocationId}
            allLabel="All Locations"
            options={locations.map((l) => ({ value: String(l.id), label: l.name }))}
          />
        </FilterBar>

        <KpiRow>
          <KpiTile
            label="Item Types"
            value={stock.length}
            sub="Tracked in the catalogue"
            accent="teal"
            icon={<Package className="w-3.5 h-3.5" />}
          />
          <KpiTile
            label="Critical"
            value={stock.filter((s) => s.status === "critical").length}
            sub="At or below minimum"
            accent="red"
            icon={<AlertTriangle className="w-3.5 h-3.5" />}
          />
          <KpiTile
            label="Reorder"
            value={stock.filter((s) => s.status === "reorder").length}
            sub="At reorder level"
            accent="amber"
            icon={<AlertCircle className="w-3.5 h-3.5" />}
          />
          <KpiTile
            label="Total On Hand"
            value={NUM(stock.reduce((s, r) => s + r.on_hand, 0))}
            sub="Received − issued + adjustments"
            accent="blue"
            icon={<Boxes className="w-3.5 h-3.5" />}
          />
          <KpiTile
            label="Holdings Issued"
            value={NUM(issuance.length)}
            sub="Issuance records"
            accent="purple"
            icon={<Users className="w-3.5 h-3.5" />}
          />
          <KpiTile
            label="Stock Value"
            value={`RM ${NUM(
              stock.reduce((s, r) => s + r.on_hand * Number(r.unit_cost ?? 0), 0),
            )}`}
            sub="On hand × unit cost"
            accent="green"
            icon={<Wallet className="w-3.5 h-3.5" />}
          />
        </KpiRow>
      </section>

      <Tabs defaultValue="stock">
        <ReportTabsList>
          <ReportTab value="stock" icon={<Package className="w-3.5 h-3.5" />}>
            Stock
          </ReportTab>
          {canManageQr && (
            <ReportTab value="qr" icon={<PackagePlus className="w-3.5 h-3.5" />}>
              QR PPE Collection
            </ReportTab>
          )}
          <ReportTab value="issuance" icon={<ClipboardList className="w-3.5 h-3.5" />}>
            Issuance Register
          </ReportTab>
          {canVerify && (
            <ReportTab value="verification" icon={<ShieldAlert className="w-3.5 h-3.5" />}>
              PPE Verification
            </ReportTab>
          )}
        </ReportTabsList>

        <TabsContent value="stock" className="mt-5">
          <SectionHeader>Stock on Hand</SectionHeader>

          <div className="mb-3.5">
            <FilterBar active={stockFiltersActive} onReset={resetStockFilters}>
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search items…"
                  value={stockSearch}
                  onChange={(e) => setStockSearch(e.target.value)}
                  className="h-9 pl-8 text-xs bg-surface-raised"
                />
              </div>
              <FilterSelect
                label="Status"
                value={stockStatus}
                onChange={setStockStatus}
                allLabel="Any Status"
                options={[
                  { value: "critical", label: "Critical" },
                  { value: "reorder", label: "Reorder" },
                  { value: "ok", label: "OK" },
                ]}
              />
              <FilterSelect
                label="Category"
                value={stockCategory}
                onChange={setStockCategory}
                allLabel="All Categories"
                options={stockCategories.map((c) => ({ value: c, label: c }))}
              />
              <FilterSelect
                label="Class"
                value={stockClass}
                onChange={setStockClass}
                allLabel="Any Class"
                options={[
                  { value: "returnable", label: "Returnable" },
                  { value: "consumable", label: "Consumable" },
                  { value: "unclassified", label: "Unclassified" },
                ]}
              />
            </FilterBar>
          </div>

          <div className="mb-3.5">
            <ChartCard
              title={`Stock Level Overview — Current vs Thresholds${
                stockFiltersActive
                  ? ` (${filteredStock.length} of ${stock.length})`
                  : ""
              }`}
              height={255}
              table={
                <DataTable
                  cols={["Item", "On hand", "Minimum", "Reorder at"]}
                  rows={filteredStock.map((s) => [
                    s.name, NUM(s.on_hand), NUM(s.min_stock), NUM(s.reorder_level),
                  ])}
                />
              }
            >
              {filteredStock.length === 0 ? (
                <div className="h-full grid place-items-center px-6">
                  <p className="text-xs text-muted-foreground text-center">
                    {stock.length === 0
                      ? "No PPE items registered yet."
                      : "No item matches these filters."}
                  </p>
                </div>
              ) : (
                <ResponsiveContainer>
                  <ComposedChart data={filteredStock} margin={{ top: 14, right: 8, left: -14, bottom: 4 }}>
                    <CartesianGrid {...gridStyle} vertical={false} />
                    <XAxis dataKey="name" tick={{ ...axisTick, fontSize: 9 }} interval={0} angle={-20} textAnchor="end" height={62} />
                    <YAxis tick={axisTick} allowDecimals={false} />
                    <RTooltip contentStyle={tooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                    <Legend formatter={legendCaps} iconSize={8} wrapperStyle={{ fontSize: 10 }} />
                    <Bar dataKey="on_hand" name="On hand" radius={[4, 4, 0, 0]} maxBarSize={30}>
                      {filteredStock.map((s, i) => (
                        <Cell
                          key={i}
                          fill={
                            s.status === "critical"
                              ? accents.red
                              : s.status === "reorder"
                                ? accents.amber
                                : palette[0]
                          }
                        />
                      ))}
                    </Bar>
                    <Line type="monotone" dataKey="reorder_level" name="Reorder level" stroke={accents.amber} strokeWidth={2} strokeDasharray="4 3" dot={false} />
                    <Line type="monotone" dataKey="min_stock" name="Minimum" stroke={accents.red} strokeWidth={2} dot={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              )}
            </ChartCard>
          </div>

          <ReportCard
            title={`Inventory (${filteredStock.length}${
              stockFiltersActive ? ` of ${stock.length}` : ""
            })`}
            bodyClassName="overflow-x-auto -mx-4 px-4"
          >
            {isLoading ? (
              <p className="text-xs text-muted-foreground py-6 text-center">Loading…</p>
            ) : (
              <DataTable
                cols={["Item", "Class", "Unit", "Price", "Received", "Issued", "On hand", "Minimum", "Reorder at", "Status", ""]}
                empty={
                  stock.length === 0
                    ? "No PPE items registered yet."
                    : "No item matches these filters."
                }
                rows={filteredStock.map((s) => [
                  s.name,
                  classBadge(itemById.get(s.id)?.itemClass ?? null),
                  UNITS.find((u) => u.value === s.unit)?.label ?? s.unit,
                  s.unit_cost == null ? "—" : `RM ${Number(s.unit_cost).toFixed(2)}`,
                  NUM(s.received),
                  NUM(s.issued),
                  NUM(s.on_hand),
                  NUM(s.min_stock),
                  NUM(s.reorder_level),
                  statusBadge(s.status),
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 gap-1 text-[11px]"
                    onClick={() => setEditingItem(itemById.get(s.id) ?? null)}
                  >
                    <Pencil className="h-3 w-3" /> Edit
                  </Button>,
                ])}
              />
            )}
          </ReportCard>
          <p className="text-[10px] text-muted-foreground mt-3">
            On hand is receipts minus direct issuances plus adjustments, computed on every read. Nothing
            stores a running total, so the number here can always be traced to
            the movements behind it.
          </p>
        </TabsContent>

        {canManageQr && (
          <TabsContent value="qr" className="mt-5 space-y-4">
            <SectionHeader>PPE QR Collection</SectionHeader>
            <PpeQrManagement />
          </TabsContent>
        )}

        <TabsContent value="issuance" className="mt-5">
          <SectionHeader>Issuance Register</SectionHeader>
          <label className="flex items-center gap-2 text-xs mb-3 cursor-pointer w-fit">
            <Checkbox
              checked={showReturned}
              onCheckedChange={(v) => setShowReturned(v === true)}
            />
            Show returned holdings
          </label>
          <ReportCard
            title={`Holdings (${visibleIssuance.length})`}
            bodyClassName="overflow-auto max-h-[600px] -mx-4 px-4"
          >
            <DataTable
              cols={[
                "Name", "NRIC", "Phone", "Contract", "Item taken", "Qty",
                "Issued", "Months held", "Issued by", "Condition", "Status", "",
              ]}
              empty="No PPE has been issued yet."
              rows={visibleIssuance.map((
                { row: r, firstOfBatch, batchSize, depth, delegatedCount },
              ) => [
                // A delegated row names its own holder — it is a different
                // person — and is indented under the holding it came from. A
                // batch continuation names nobody, because it is the same
                // hand-over as the line above.
                depth > 0 ? (
                  <span
                    className="flex items-center gap-1.5"
                    style={{ paddingLeft: depth * 16 }}
                  >
                    <span className="text-muted-foreground">↳</span>
                    {r.holderName}
                    <Badge
                      variant="outline"
                      className="text-[10px] border-violet-500/40 text-violet-600"
                    >
                      Delegated
                    </Badge>
                  </span>
                ) : firstOfBatch ? (
                  <span className="flex items-center gap-1.5">
                    {r.holderName}
                    {r.issuanceReference && <span className="text-[10px] text-muted-foreground">QR · {r.issuanceReference}</span>}
                    {batchSize > 1 && (
                      <Badge
                        variant="outline"
                        className="text-[10px] border-primary/40 text-primary"
                      >
                        {batchSize} items
                      </Badge>
                    )}
                    {delegatedCount > 0 && (
                      <Badge
                        variant="outline"
                        className="text-[10px] border-violet-500/40 text-violet-600"
                      >
                        {delegatedCount} delegated
                      </Badge>
                    )}
                  </span>
                ) : (
                  // Continuation of the loan above — the holder is not
                  // repeated, so the block reads as one hand-over.
                  <span className="text-muted-foreground pl-3">↳</span>
                ),
                depth > 0 || firstOfBatch ? r.nric ?? "—" : "",
                depth > 0 || firstOfBatch ? r.phone ?? "—" : "",
                depth > 0 || firstOfBatch
                  ? contractLabels.label(r.contractAttachedTo) || "—"
                  : "",
                r.itemName ?? "—",
                r.quantity,
                r.issuedDate ?? "—",
                r.monthsHeld ?? "—",
                r.issuedBy ?? "—",
                r.condition ?? "—",
                // Where the item is, as a state rather than a control. The
                // Return button in the actions column is what records a
                // return — it collects the date and condition, which is the
                // half of the record worth having.
                r.returned ? (
                  <span className="inline-flex items-center gap-1.5 justify-end">
                    <StatusBadge status="Returned" />
                    {(r.returnedDate || r.returnCondition) && (
                      <span className="text-[10px] text-muted-foreground">
                        {r.returnedDate ?? ""}
                        {r.returnedDate && r.returnCondition ? " · " : ""}
                        {r.returnCondition ?? ""}
                      </span>
                    )}
                  </span>
                ) : (
                  <StatusBadge status="On Loan" />
                ),
                <div className="flex items-center gap-1">
                  {!r.qrRequestId && <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 gap-1 text-[11px]"
                    onClick={() => setEditingIssuance(r)}
                  >
                    <Pencil className="h-3 w-3" /> Edit
                  </Button>}
                  {!r.returned && (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 gap-1 text-[11px]"
                        onClick={() => setDelegating(r)}
                      >
                        <Share2 className="h-3 w-3" /> Delegate
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 gap-1 text-[11px]"
                        onClick={() => setReturning(r)}
                      >
                        <Undo2 className="h-3 w-3" /> Return
                      </Button>
                    </>
                  )}
                  {canDelete && !r.qrRequestId && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 gap-1 text-[11px] text-destructive hover:text-destructive"
                      onClick={() => setPendingDelete(r)}
                    >
                      <Trash2 className="h-3 w-3" /> Delete
                    </Button>
                  )}
                </div>,
              ])}
            />
          </ReportCard>
          <p className="text-[10px] text-muted-foreground mt-3">
            Items handed over together are grouped under one holder and
            marked with an item count, but stay separate lines — each is
            returned, and counts against stock, on its own. A delegated
            holding sits under the one it came out of: the delegate is the
            holder now and returns it themselves, the original line stays as
            the record that the first person signed for it, and on-hand stock
            is unchanged because nothing left the store. Months held is
            derived from the issue date on every read, so it cannot go stale
            the way a written-in figure would. Returned holdings stay on the
            register, and returned PPE is not added back to on-hand stock.
          </p>
        </TabsContent>

        {canVerify && (
          <TabsContent value="verification" className="mt-5">
            <SectionHeader>PPE Verification</SectionHeader>
            <p className="text-xs text-muted-foreground mb-3.5">
              Every holding recorded in Poor condition — either issued that way
              or come back that way. The holder is the person it was issued to,
              so nothing here is keyed in twice. Restricted to HSE super admins.
            </p>

            <div className="mb-3.5">
            <KpiRow>
              <KpiTile
                label="Damaged Records"
                value={NUM(verification.length)}
                sub="Poor on issue or return"
                accent="amber"
                icon={<ShieldAlert className="w-3.5 h-3.5" />}
              />
              <KpiTile
                label="Needs Replacement"
                value={NUM(verification.filter((r) => r.needsReplacement).length)}
                sub="Damaged and still out"
                accent="red"
                icon={<AlertCircle className="w-3.5 h-3.5" />}
              />
              <KpiTile
                label="People Affected"
                value={NUM(
                  new Set(verification.map((r) => r.holderName).filter(Boolean)).size,
                )}
                sub="Distinct holders"
                accent="blue"
                icon={<Users className="w-3.5 h-3.5" />}
              />
            </KpiRow>
            </div>

            <ReportCard
              title={`Damaged PPE (${verification.length})`}
              bodyClassName="overflow-auto max-h-[600px] -mx-4 px-4"
            >
              <DataTable
                cols={[
                  "Holder", "NRIC", "Phone", "Contract", "Item", "Class", "Qty",
                  "Issued", "Damaged at", "Condition", "Remark", "Replacement", "",
                ]}
                empty="No damaged PPE recorded."
                rows={verification.map((r) => [
                  r.holderName,
                  r.nric ?? "—",
                  r.phone ?? "—",
                  contractLabels.label(r.contractAttachedTo) || "—",
                  r.itemName ?? "—",
                  classBadge(r.itemClass),
                  r.quantity,
                  r.issuedDate ?? "—",
                  r.damagedAt === "return" ? "On return" : "On issue",
                  (r.damagedAt === "return" ? r.returnCondition : r.condition) ?? "—",
                  (r.damagedAt === "return" ? r.returnRemark : r.remark) ?? "—",
                  r.needsReplacement ? (
                    <Badge variant="outline" className="text-[10px] border-red-500/40 text-red-600">
                      Needed
                    </Badge>
                  ) : (
                    <span className="text-muted-foreground">Returned</span>
                  ),
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 gap-1 text-[11px]"
                    onClick={() => setEditingIssuance(r)}
                  >
                    <Pencil className="h-3 w-3" /> Edit
                  </Button>,
                ])}
              />
            </ReportCard>
            <p className="text-[10px] text-muted-foreground mt-3">
              Derived from the issuance register on every read, the same way
              on-hand stock is — there is no separate damage record to fall out
              of step with the holding it describes. Replacement is needed
              while damaged PPE is still out with someone.
            </p>
          </TabsContent>
        )}
      </Tabs>

      <AddItemDialog open={addItemOpen} onOpenChange={setAddItemOpen} />
      <IssueDialog
        open={issueOpen}
        onOpenChange={setIssueOpen}
        items={items}
        locationId={locFilter ?? null}
      />
      <ReturnDialog row={returning} onOpenChange={() => setReturning(null)} />
      <DelegateDialog
        row={delegating}
        onOpenChange={() => setDelegating(null)}
      />

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(o) => {
          if (!o) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this holding?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete && (
                <>
                  <strong>{pendingDelete.itemName ?? "This item"}</strong> issued
                  to <strong>{pendingDelete.holderName}</strong>
                  {pendingDelete.issuedDate ? ` on ${pendingDelete.issuedDate}` : ""}
                  . This erases the record that they ever had it and puts{" "}
                  {pendingDelete.quantity} back on hand. It cannot be undone —
                  if the item was handed back, record a return instead, which
                  keeps the history.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removeIssuance.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (pendingDelete) removeIssuance.mutate(pendingDelete);
              }}
              disabled={removeIssuance.isPending}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <EditItemDialog item={editingItem} locationId={locFilter} onOpenChange={() => setEditingItem(null)} />
      <EditIssuanceDialog
        row={editingIssuance}
        onOpenChange={() => setEditingIssuance(null)}
      />

      <Dialog open={receiptOpen} onOpenChange={setReceiptOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Stock Receipt</DialogTitle>
            <DialogDescription>
              Adds to on-hand stock for
              {locationId === "all"
                ? " no particular location"
                : ` ${locations.find((l) => String(l.id) === locationId)?.name}`}
              .
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">Item</Label>
              <Select
                value={receipt.itemId}
                onValueChange={(v) => setReceipt({ ...receipt, itemId: v })}
              >
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Select an item…" />
                </SelectTrigger>
                <SelectContent>
                  {items.map((i) => (
                    <SelectItem key={i.id} value={String(i.id)}>
                      {i.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Quantity</Label>
              <Input
                type="number"
                min={1}
                value={receipt.quantity}
                onChange={(e) => setReceipt({ ...receipt, quantity: e.target.value })}
                className="h-9"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Received date</Label>
              <Input
                type="date"
                value={receipt.receivedDate}
                onChange={(e) => setReceipt({ ...receipt, receivedDate: e.target.value })}
                className="h-9"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Supplier</Label>
              <Input
                value={receipt.supplier}
                onChange={(e) => setReceipt({ ...receipt, supplier: e.target.value })}
                className="h-9"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReceiptOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={
                addReceipt.isPending ||
                !receipt.itemId ||
                !(Number(receipt.quantity) > 0)
              }
              onClick={() => addReceipt.mutate()}
            >
              Record
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {importKind && (
        <SpreadsheetImportDialog
          key={importKind}
          open
          onOpenChange={(o) => !o && setImportKind(null)}
          {...PPE_IMPORTS[importKind]}
          createRow={(v) => {
            const resolve = makeResolvers(items, locations);
            return importKind === "items"
              ? importPpeItem(v)
              : importKind === "receipts"
                ? importPpeReceipt(v, resolve)
                : importPpeIssuance(v, resolve);
          }}
          onImported={() => {
            qc.invalidateQueries({ queryKey: ["hse-ppe-items"] });
            qc.invalidateQueries({ queryKey: ["hse-ppe-stock"] });
            qc.invalidateQueries({ queryKey: ["hse-ppe-issuance"] });
            qc.invalidateQueries({ queryKey: ["hse-ppe-verification"] });
          }}
        />
      )}
    </div>
  );
}

/**
 * Import templates. Receipts and holdings name their item exactly as the
 * catalogue does, so the catalogue has to be in first — see lib/ppe-import.ts.
 */
const PPE_IMPORTS = {
  items: {
    title: "Import PPE Item Catalogue",
    description:
      "One row per item type. Leave Item Name blank to build it from Category — Variant (Size), the same way Register Item does. Class is consumable or returnable; Unit is pcs, pair or box. A name already in the catalogue is skipped and reported.",
    fileName: "PPE_Item_Catalogue_Import_Template",
    columns: PPE_ITEM_IMPORT_COLUMNS,
  },
  receipts: {
    title: "Import Stock Received",
    description:
      "One row per delivery. Item must match a catalogue item name exactly (case doesn't matter); Location is a name or short code from the Location Register, or blank. Each row adds to on-hand stock.",
    fileName: "PPE_Stock_Received_Import_Template",
    columns: PPE_RECEIPT_IMPORT_COLUMNS,
  },
  issuance: {
    title: "Import Issuance Register",
    description:
      "One row per item handed to a person. Item must match a catalogue item name; Condition is Good, Fair or Poor. Each row counts against on-hand stock. Rows import as separate holdings — they are not grouped into multi-item loans.",
    fileName: "PPE_Issuance_Import_Template",
    columns: PPE_ISSUANCE_IMPORT_COLUMNS,
  },
} as const;
