import { useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, Search, X, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DashboardShell,
  DashboardHeader,
  SectionHeader,
  EmptyState,
  CARD_SURFACE,
} from "@/components/report-ui";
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
import { useAccents } from "@/lib/chart-palette";
import { printArea, type PrintAreaKind } from "@/lib/print-utils";
import {
  listSw,
  createSw,
  updateSw,
  deleteSw,
  swQueryKey,
  STATUS_TONE,
  type SwRegisterKey,
  type SwRegisters,
  type SwContractor,
  type Tone,
} from "@/lib/sw-api";
import { cn } from "@/lib/utils";

/**
 * The shared page behind every Scheduled Waste register: KPI row, searchable
 * table, add/edit dialog. Each register is a config (fields, columns, KPIs)
 * rather than its own 400-line page, so they all behave the same and a new
 * column is one entry.
 *
 * Form values are held as strings, as the inputs produce them; `toPayload`
 * turns "" into null and integer fields into numbers. `numeric` columns stay
 * strings — the server keeps them exact.
 */

export type FormValues = Record<string, unknown>;

export type FieldDef = {
  key: string;
  label: string;
  type:
    | "text"
    | "textarea"
    | "date"
    | "int"
    | "decimal"
    | "select"
    | "contractor"
    | "custom";
  options?: { value: string; label: string }[];
  required?: boolean;
  placeholder?: string;
  hint?: string;
  /** Full width in the two-column form. */
  wide?: boolean;
  /** For type "custom": draws the input itself. */
  render?: (value: unknown, set: (v: unknown) => void, form: FormValues) => ReactNode;
};

export type Ctx = { contractors: SwContractor[] };

export type ColumnDef<T> = {
  header: string;
  cell: (row: T, ctx: Ctx) => ReactNode;
  className?: string;
};

export type RegisterConfig<K extends SwRegisterKey> = {
  register: K;
  title: string;
  /** Singular, lowercase — "batch", "contractor". */
  noun: string;
  icon: ReactNode;
  description: string;
  fields: FieldDef[];
  columns: ColumnDef<SwRegisters[K]>[];
  kpis?: (rows: SwRegisters[K][], ctx: Ctx) => ReactNode;
  /** Values searched by the search box. */
  searchText: (row: SwRegisters[K], ctx: Ctx) => (string | null | undefined)[];
  defaults?: () => FormValues;
  /**
   * A printable controlled form per record. Opens a preview; Generate Report
   * prints it — the same arrangement as the toolbox meeting's Generate Form.
   */
  rowReport?: {
    kind: PrintAreaKind;
    title: (row: SwRegisters[K]) => string;
    render: (row: SwRegisters[K], ctx: Ctx) => ReactNode;
  };
  /** Extra header controls, e.g. the logbook's Generate Logbook. */
  headerActions?: (rows: SwRegisters[K][], ctx: Ctx) => ReactNode;
  /** Explains who may delete, when that is restricted. */
  deleteNote?: string;
  dialogWidth?: string;
};

/** Pill for a derived status word. Colour is always backed by the word. */
export function ToneBadge({ label, tone }: { label: string; tone?: Tone }) {
  const accents = useAccents();
  const t = tone ?? STATUS_TONE[label] ?? "muted";
  const color = t === "muted" ? "hsl(var(--muted-foreground))" : accents[t];
  return (
    <span
      className="inline-block text-[10px] font-semibold rounded-full px-2 py-0.5 whitespace-nowrap border"
      style={{
        color,
        background: t === "muted" ? "hsl(var(--muted))" : `${color}1a`,
        borderColor: t === "muted" ? "hsl(var(--border))" : `${color}59`,
      }}
    >
      {label}
    </span>
  );
}

function toForm(fields: FieldDef[], row: Record<string, unknown>): FormValues {
  const out: FormValues = {};
  for (const f of fields) {
    const v = row[f.key];
    out[f.key] =
      f.type === "custom" ? v : v == null ? "" : String(v);
  }
  return out;
}

function toPayload(fields: FieldDef[], form: FormValues): FormValues {
  const out: FormValues = {};
  for (const f of fields) {
    const v = form[f.key];
    if (f.type === "custom") {
      out[f.key] = v;
      continue;
    }
    const s = typeof v === "string" ? v.trim() : "";
    if (s === "") out[f.key] = null;
    else if (f.type === "int" || f.type === "contractor") out[f.key] = Number(s);
    else out[f.key] = s;
  }
  return out;
}

export function SwRegisterPage<K extends SwRegisterKey>({
  config,
}: {
  config: RegisterConfig<K>;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<SwRegisters[K] | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormValues>({});
  const [previewing, setPreviewing] = useState<SwRegisters[K] | null>(null);

  const { data: rows = [], isLoading } = useQuery({
    queryKey: swQueryKey(config.register),
    queryFn: () => listSw(config.register),
  });
  const { data: contractors = [] } = useQuery({
    queryKey: swQueryKey("contractors"),
    queryFn: () => listSw("contractors"),
  });
  const ctx: Ctx = { contractors };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      config
        .searchText(r, ctx)
        .some((v) => v != null && String(v).toLowerCase().includes(q)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, search, contractors]);

  const onError = (title: string) => (err: unknown) =>
    toast({
      title,
      description: err instanceof Error ? err.message : String(err),
      variant: "destructive",
    });

  const save = useMutation({
    mutationFn: () => {
      const payload = toPayload(config.fields, form) as never;
      return editing
        ? updateSw(config.register, editing.id, payload)
        : createSw(config.register, payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hse-sw"] });
      setOpen(false);
      toast({ title: editing ? "Saved" : `${cap(config.noun)} added` });
    },
    onError: onError("Couldn't save"),
  });

  const remove = useMutation({
    mutationFn: (id: number) => deleteSw(config.register, id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hse-sw"] });
      toast({ title: `${cap(config.noun)} deleted` });
    },
    onError: onError("Couldn't delete"),
  });

  const openNew = () => {
    setEditing(null);
    setForm({ ...toForm(config.fields, {}), ...(config.defaults?.() ?? {}) });
    setOpen(true);
  };
  const openEdit = (r: SwRegisters[K]) => {
    setEditing(r);
    setForm(toForm(config.fields, r as unknown as Record<string, unknown>));
    setOpen(true);
  };

  const missing = config.fields.some(
    (f) => f.required && String(form[f.key] ?? "").trim() === "",
  );

  return (
    <DashboardShell>
      <DashboardHeader
        icon={config.icon}
        title={config.title}
        badge={
          <Badge variant="outline" className="text-[10px]">
            Scheduled Waste
          </Badge>
        }
        right={
          <>
            {config.headerActions?.(rows, ctx)}
            <Button size="sm" className="h-8 gap-1.5 text-[11px]" onClick={openNew}>
              <Plus className="w-3.5 h-3.5" /> Add {config.noun}
            </Button>
          </>
        }
      />

      {config.kpis?.(rows, ctx)}

      <SectionHeader subtitle={config.description}>Records</SectionHeader>

      <div className={cn(CARD_SURFACE, "p-4")}>
        <div className="relative max-w-xs mb-3">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search…"
            className="pl-8 h-9 text-xs"
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {isLoading ? (
          <p className="text-xs text-muted-foreground py-8 text-center">Loading…</p>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={config.icon}
            title={rows.length === 0 ? `No ${config.noun} records yet` : "Nothing matches that search"}
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {config.columns.map((c) => (
                    <TableHead key={c.header} className={c.className}>
                      {c.header}
                    </TableHead>
                  ))}
                  <TableHead className={config.rowReport ? "w-[110px]" : "w-[80px]"} />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((r) => (
                  <TableRow key={r.id}>
                    {config.columns.map((c) => (
                      <TableCell key={c.header} className={cn("text-xs", c.className)}>
                        {c.cell(r, ctx)}
                      </TableCell>
                    ))}
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        {config.rowReport && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            onClick={() => setPreviewing(r)}
                            title="Generate report"
                            aria-label="Generate report"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          onClick={() => openEdit(r)}
                          aria-label="Edit"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-red-600 hover:text-red-700"
                          disabled={remove.isPending}
                          title={config.deleteNote ?? "Delete"}
                          aria-label="Delete"
                          onClick={() => {
                            if (window.confirm(`Delete this ${config.noun}? This cannot be undone.`))
                              remove.mutate(r.id);
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {config.rowReport && previewing && (
        <ReportPreviewDialog
          kind={config.rowReport.kind}
          title={config.rowReport.title(previewing)}
          onClose={() => setPreviewing(null)}
        >
          {config.rowReport.render(previewing, ctx)}
        </ReportPreviewDialog>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className={cn("max-h-[90vh] overflow-y-auto", config.dialogWidth ?? "sm:max-w-2xl")}>
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit ${config.noun}` : `Add ${config.noun}`}
            </DialogTitle>
            <DialogDescription>{config.description}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {config.fields.map((f) => (
              <FieldInput
                key={f.key}
                field={f}
                value={form[f.key]}
                form={form}
                contractors={contractors}
                onChange={(v) => setForm((prev) => ({ ...prev, [f.key]: v }))}
              />
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => save.mutate()} disabled={missing || save.isPending}>
              {editing ? "Save changes" : `Add ${config.noun}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardShell>
  );
}

/**
 * Shows a controlled form as it will print, with the Generate Report action.
 *
 * The document is mounted twice: once in the dialog as the preview, and once
 * portalled to be a direct child of <body> as the print copy — the print rule
 * for each kind hides body's other children, which would take a copy nested
 * inside the dialog down with them. Same arrangement as the toolbox form.
 */
export function ReportPreviewDialog({
  kind,
  title,
  onClose,
  children,
  controls,
  wide,
}: {
  kind: PrintAreaKind;
  /** Dialog title, and the saved PDF's file name. */
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Options shown above the preview (the logbook's period, say). */
  controls?: ReactNode;
  /** For the landscape logbook sheet. */
  wide?: boolean;
}) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={cn("max-h-[92vh] overflow-y-auto", wide ? "max-w-[1140px]" : "max-w-[840px]")}>
        <DialogHeader>
          <DialogTitle className="font-mono text-base">{title}</DialogTitle>
          <DialogDescription className="text-xs">
            Preview of the printed form. Generate Report opens the print dialog — choose Save as PDF to keep a copy.
          </DialogDescription>
        </DialogHeader>
        {controls}
        <div className="overflow-x-auto rounded-md border bg-neutral-200 p-3">
          <div className="mx-auto w-fit shadow-sm">{children}</div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button
            className="gap-1.5"
            onClick={() => setTimeout(() => printArea(kind, { fileName: title }), 50)}
          >
            <Printer className="w-4 h-4" /> Generate Report
          </Button>
        </DialogFooter>
        {createPortal(
          <div
            className={`${kind}-print-area`}
            style={{ position: "fixed", top: 0, left: 0, opacity: 0, pointerEvents: "none", zIndex: -1 }}
          >
            {children}
          </div>,
          document.body,
        )}
      </DialogContent>
    </Dialog>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Radix Select cannot hold "" as a value, so "none" stands for an empty choice.
const NONE = "__none__";

function FieldInput({
  field: f,
  value,
  form,
  contractors,
  onChange,
}: {
  field: FieldDef;
  value: unknown;
  form: FormValues;
  contractors: SwContractor[];
  onChange: (v: unknown) => void;
}) {
  const str = typeof value === "string" ? value : "";
  const label = (
    <Label className="text-xs">
      {f.label}
      {f.required && <span className="text-red-600"> *</span>}
    </Label>
  );
  let input: ReactNode;
  switch (f.type) {
    case "custom":
      input = f.render?.(value, onChange, form);
      break;
    case "textarea":
      input = (
        <Textarea
          value={str}
          onChange={(e) => onChange(e.target.value)}
          placeholder={f.placeholder}
          className="text-sm min-h-[70px]"
        />
      );
      break;
    case "select":
    case "contractor": {
      const options =
        f.type === "contractor"
          ? contractors.map((c) => ({ value: String(c.id), label: c.name }))
          : (f.options ?? []);
      input = (
        <Select value={str || NONE} onValueChange={(v) => onChange(v === NONE ? "" : v)}>
          <SelectTrigger className="h-9 text-sm">
            <SelectValue placeholder="Select…" />
          </SelectTrigger>
          <SelectContent>
            {!f.required && <SelectItem value={NONE}>—</SelectItem>}
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
      break;
    }
    default:
      input = (
        <Input
          type={f.type === "date" ? "date" : f.type === "text" ? "text" : "number"}
          step={f.type === "decimal" ? "0.01" : f.type === "int" ? "1" : undefined}
          min={f.type === "decimal" || f.type === "int" ? "0" : undefined}
          value={str}
          onChange={(e) => onChange(e.target.value)}
          placeholder={f.placeholder}
          className="h-9 text-sm"
        />
      );
  }
  return (
    <div className={cn("space-y-1.5", (f.wide || f.type === "textarea" || f.type === "custom") && "sm:col-span-2")}>
      {label}
      {input}
      {f.hint && <p className="text-[10px] text-muted-foreground">{f.hint}</p>}
    </div>
  );
}
