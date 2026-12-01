import { useState, type CSSProperties, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Download,
  Settings2,
  Pencil,
  Archive,
  Grid3X3,
  Minus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  matrixApi,
  matrixFrequency,
  type MatrixKind,
  type MatrixEntity,
  type MatrixPosition,
  type MatrixTraining,
  type HseMatrixData,
} from "@/lib/hse-matrix-api";
import "./hse-matrix.css";

const zoomKey = "hse-matrix-zoom";
const defaultZoom = 100;
const minZoom = 50;
const maxZoom = 150;
const zoomStep = 10;
const trainingGroups = [
  "External Competencies and/or Accreditation by Malaysian Authority",
  "Induction",
  "Industrial Hygiene",
];
const groupColors = [
  "bg-sky-100 text-sky-950 dark:bg-sky-950 dark:text-sky-100",
  "bg-emerald-100 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100",
  "bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100",
  "bg-violet-100 text-violet-950 dark:bg-violet-950 dark:text-violet-100",
  "bg-rose-100 text-rose-950 dark:bg-rose-950 dark:text-rose-100",
  "bg-teal-100 text-teal-950 dark:bg-teal-950 dark:text-teal-100",
];

function readZoom() {
  try {
    const zoom = Number(window.localStorage.getItem(zoomKey));
    if (zoom >= minZoom && zoom <= maxZoom && zoom % zoomStep === 0) {
      return zoom;
    }
  } catch {
    // The controls still work if browser storage is unavailable.
  }
  return defaultZoom;
}

function groupTrainingTypes(trainingTypes: MatrixTraining[]) {
  const groups = new Map<
    string,
    { label: string; courses: MatrixTraining[] }
  >();
  for (const training of trainingTypes) {
    const label = training.category.trim();
    const key = label.toLowerCase();
    const group = groups.get(key);
    if (group) {
      group.courses.push(training);
    } else {
      groups.set(key, { label, courses: [training] });
    }
  }

  // Put the named groups first and keep the remaining groups in display order.
  return [
    ...trainingGroups.flatMap((label, i) => {
      const key = label.toLowerCase();
      const group = groups.get(key);
      groups.delete(key);
      return group
        ? [{ key, label, courses: group.courses, color: groupColors[i] }]
        : [];
    }),
    ...Array.from(groups, ([key, group], i) => ({
      key,
      label: group.label || "Uncategorized",
      courses: group.courses,
      color: key ? groupColors[3 + (i % 3)] : "bg-muted text-foreground",
    })),
  ];
}

const green = "bg-[#03715A] text-white hover:bg-[#025b48]";
const select =
  "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm";
const titles: Record<MatrixKind, string> = {
  categories: "Job Category",
  positions: "Position",
  "training-types": "Training Type",
};
const lists: Record<MatrixKind, string> = {
  categories: "Job Categories",
  positions: "Positions",
  "training-types": "Training Types",
};
type Editor = {
  kind: MatrixKind;
  existing?: MatrixEntity | MatrixPosition | MatrixTraining;
};
export default function HseMatrix() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["hse-matrix"],
    queryFn: matrixApi.get,
    refetchInterval: 15000,
  });
  const [manager, setManager] = useState<MatrixKind | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [archive, setArchive] = useState<{
    kind: MatrixKind;
    record: MatrixEntity;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const [zoom, setZoom] = useState(readZoom);
  const changeZoom = (next: number) => {
    setZoom(next);
    try {
      window.localStorage.setItem(zoomKey, String(next));
    } catch {
      // The current zoom is still applied.
    }
  };
  const refresh = () => client.invalidateQueries({ queryKey: ["hse-matrix"] });
  const toggle = useMutation({
    mutationFn: ({
      p,
      t,
      required,
    }: {
      p: string;
      t: string;
      required: boolean;
    }) => matrixApi.requirement(p, t, required),
    onSuccess: async () => {
      setNotice("Requirement saved");
      await refresh();
    },
    onError: () => {
      void refresh();
    },
  });
  const archiveMutation = useMutation({
    mutationFn: () =>
      matrixApi.archive(
        archive!.kind,
        archive!.record,
        // Supply the name from the selected record to preserve API safeguards.
        archive!.record.name,
      ),
    onSuccess: () => {
      setArchive(null);
      setNotice("Record archived");
      void refresh();
    },
    onError: () => {
      void refresh();
    },
  });
  const download = useMutation({ mutationFn: matrixApi.export });
  const data = query.data;
  const groups = groupTrainingTypes(data?.trainingTypes ?? []);
  const courses = groups.flatMap((group) => group.courses);
  const admin = data?.canManage ?? false;
  const required = new Set(
    data?.requirements.map((r) => `${r.positionId}:${r.trainingTypeId}`),
  );
  const records =
    manager === "categories"
      ? data?.categories
      : manager === "positions"
        ? data?.positions
        : data?.trainingTypes;
  let rowNumber = 0;
  return (
    <section className="space-y-5 min-w-0" aria-label="HSE Matrix">
      <div className="flex flex-wrap justify-between items-start gap-4">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2">
            <Grid3X3 className="h-5 w-5 text-[#03715A] dark:text-[#6DC6B0]" />
            HSE Matrix
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Training requirements by job category and position.
          </p>
        </div>
        <Button
          variant="outline"
          className="text-foreground"
          onClick={() => download.mutate()}
          disabled={!data || download.isPending}
        >
          <Download className="h-4 w-4 mr-2" />
          {download.isPending ? "Exporting…" : "Export Excel"}
        </Button>
      </div>
      {admin && (
        <Card className="p-4 flex flex-wrap gap-2 items-center">
          <Button
            className={green}
            onClick={() => setEditor({ kind: "categories" })}
          >
            <Plus className="h-4 w-4 mr-2" />
            Add Job Category
          </Button>
          <Button
            variant="outline"
            className="text-foreground"
            disabled={!data?.categories.length}
            onClick={() => setEditor({ kind: "positions" })}
          >
            <Plus className="h-4 w-4 mr-2" />
            Add Position
          </Button>
          <Button
            variant="outline"
            className="text-foreground"
            onClick={() => setManager("training-types")}
          >
            <Settings2 className="h-4 w-4 mr-2" />
            Manage Training Types
          </Button>
          <Button
            variant="ghost"
            className="text-foreground"
            onClick={() => setManager("categories")}
          >
            Manage Job Categories
          </Button>
          <Button
            variant="ghost"
            className="text-foreground"
            onClick={() => setManager("positions")}
          >
            Manage Positions
          </Button>
        </Card>
      )}
      {!admin && data && (
        <p className="text-sm text-muted-foreground">
          View only. HSE administrators manage job categories, positions and
          training requirements.
        </p>
      )}
      {(query.error || toggle.error || download.error) && (
        <div
          role="alert"
          className="border border-destructive rounded-lg p-3 text-sm text-destructive"
        >
          {(query.error || toggle.error || download.error)?.message}
          <Button
            variant="ghost"
            className="text-foreground"
            size="sm"
            onClick={() => {
              toggle.reset();
              download.reset();
              void query.refetch();
            }}
          >
            Refresh matrix
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
        <div className="grow space-y-1">
          <p>
            <span className="font-bold text-[#03715A] dark:text-[#6DC6B0]">
              X
            </span>{" "}
            = Required training · Blank = No requirement assigned
          </p>
          <p role="status" aria-live="polite">
            {toggle.isPending ? "Saving requirement…" : notice}
          </p>
        </div>
        {data && (
          <div
            role="group"
            aria-label="Matrix zoom"
            className="ml-auto flex items-center gap-2"
          >
            <div className="flex items-center rounded-md border bg-card text-foreground">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label="Zoom out"
                disabled={zoom === minZoom}
                onClick={() => changeZoom(zoom - zoomStep)}
              >
                <Minus aria-hidden="true" />
              </Button>
              <output
                aria-label="Zoom percentage"
                className="w-12 text-center tabular-nums"
              >
                {zoom}%
              </output>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label="Zoom in"
                disabled={zoom === maxZoom}
                onClick={() => changeZoom(zoom + zoomStep)}
              >
                <Plus aria-hidden="true" />
              </Button>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-foreground"
              disabled={zoom === defaultZoom}
              onClick={() => changeZoom(defaultZoom)}
            >
              Reset zoom
            </Button>
          </div>
        )}
      </div>
      {query.isLoading ? (
        <Card className="p-8 text-center">Loading matrix…</Card>
      ) : (
        data && (
          <>
            <div
              className="hse-matrix-scroll rounded-xl border overflow-auto max-h-[65vh] isolate"
              data-testid="matrix-scroll"
              role="region"
              aria-label="Scrollable training requirements"
              tabIndex={0}
            >
              <table
                className="hse-matrix-table text-sm text-left border-separate border-spacing-0 table-fixed"
                style={
                  {
                    "--matrix-zoom": zoom / 100,
                    "--matrix-course-count": courses.length,
                  } as CSSProperties
                }
              >
                <caption className="sr-only">
                  HSE training requirements. X indicates required training.
                  Frequencies apply to each training type.
                </caption>
                <colgroup>
                  <col className="hse-matrix-category" />
                  <col className="hse-matrix-position" />
                </colgroup>
                {groups.map((group) => (
                  <colgroup key={group.key}>
                    <col
                      span={group.courses.length}
                      className="hse-matrix-course"
                    />
                  </colgroup>
                ))}
                <thead className="sticky top-0 z-30">
                  <tr>
                    <th
                      scope="col"
                      rowSpan={courses.length ? 3 : 1}
                      className="sticky left-0 z-40 p-3 bg-muted border-b border-r wrap-anywhere"
                    >
                      Category
                    </th>
                    <th
                      scope="col"
                      rowSpan={courses.length ? 3 : 1}
                      className="hse-matrix-position-cell sticky z-40 p-3 bg-muted border-b border-r wrap-anywhere"
                    >
                      Position
                    </th>
                    {groups.map((group) => (
                      <th
                        scope="colgroup"
                        key={group.key}
                        colSpan={group.courses.length}
                        className={`px-3 py-2 border-b border-r wrap-anywhere ${group.color}`}
                      >
                        {group.label}
                      </th>
                    ))}
                  </tr>
                  {courses.length > 0 && (
                    <>
                      <tr>
                        {courses.map((t) => (
                          <th
                            scope="col"
                            key={t.id}
                            className="h-16 p-3 bg-card border-b border-r text-center wrap-anywhere"
                            title={t.remarks || undefined}
                          >
                            {t.name}
                          </th>
                        ))}
                      </tr>
                      <tr>
                        {courses.map((t) => (
                          <th
                            scope="col"
                            key={t.id}
                            className="px-2 py-2 bg-muted border-b border-r text-center text-xs font-medium wrap-anywhere"
                          >
                            {matrixFrequency(t)}
                          </th>
                        ))}
                      </tr>
                    </>
                  )}
                </thead>
                {data.categories.map((c) => {
                  const positions = data.positions.filter(
                    (p) => p.categoryId === c.id,
                  );
                  return (
                    <tbody key={c.id}>
                      {(positions.length ? positions : [null]).map((p, i) => {
                        const alternate = rowNumber++ % 2 === 1;
                        const bg = alternate ? "bg-muted" : "bg-card";
                        return (
                          <tr key={p?.id || c.id}>
                            {i === 0 && (
                              <th
                                scope="rowgroup"
                                rowSpan={Math.max(1, positions.length)}
                                className="sticky left-0 z-20 p-3 bg-card border-b border-r align-top wrap-anywhere"
                              >
                                {c.name}
                              </th>
                            )}
                            <th
                              scope="row"
                              className={`hse-matrix-position-cell sticky z-10 p-3 border-b border-r font-medium wrap-anywhere ${bg}`}
                            >
                              {p ? (
                                p.name
                              ) : (
                                <span className="text-muted-foreground font-normal">
                                  No positions yet
                                </span>
                              )}
                            </th>
                            {courses.map((t) => {
                              const checked =
                                !!p && required.has(`${p.id}:${t.id}`);
                              return (
                                <td
                                  key={t.id}
                                  className={`p-1 text-center border-r border-b ${bg}`}
                                >
                                  {p && (
                                    <button
                                      type="button"
                                      role="checkbox"
                                      aria-checked={checked}
                                      aria-label={`${p.name} — ${t.name}`}
                                      disabled={!admin || toggle.isPending}
                                      onClick={() =>
                                        toggle.mutate({
                                          p: p.id,
                                          t: t.id,
                                          required: !checked,
                                        })
                                      }
                                      className={`w-full min-h-12 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default ${checked ? "text-[#03715A] dark:text-[#6DC6B0] font-bold bg-emerald-500/10" : "text-muted-foreground"} ${admin ? "hover:bg-emerald-500/15" : ""}`}
                                    >
                                      <span aria-hidden="true">
                                        {checked ? "X" : "\u00a0"}
                                      </span>
                                    </button>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  );
                })}
              </table>
            </div>
            {(!data.categories.length ||
              !data.positions.length ||
              !data.trainingTypes.length) && (
              <Card className="p-8 text-center space-y-2">
                <h3 className="font-semibold">
                  {!data.categories.length
                    ? "Your training matrix is ready to set up"
                    : "Complete your matrix setup"}
                </h3>
                <p className="text-sm text-muted-foreground">
                  {admin
                    ? "Add job categories, positions and training types, then select cells to mark required training."
                    : "No requirements have been configured yet."}
                </p>
                {admin && !data.trainingTypes.length && (
                  <Button
                    variant="outline"
                    className="text-foreground"
                    onClick={() => setEditor({ kind: "training-types" })}
                  >
                    <Plus className="h-4 w-4 mr-2" />
                    Add Training Type
                  </Button>
                )}
              </Card>
            )}
            <p className="text-xs text-muted-foreground">
              Frequencies are managed per training type. “Not set” means no
              frequency has been chosen. Changes save automatically after
              confirmation by the server.
            </p>
          </>
        )
      )}
      <Dialog
        open={!!manager}
        onOpenChange={(open) => {
          if (!open) setManager(null);
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Manage {manager ? lists[manager] : ""}</DialogTitle>
            <DialogDescription>
              Edit names and details, or archive unused entries. Archived
              entries are retained in the database.
            </DialogDescription>
          </DialogHeader>
          {manager && (
            <>
              <Button
                className={`${green} justify-self-start`}
                onClick={() => setEditor({ kind: manager })}
              >
                <Plus className="h-4 w-4 mr-2" />
                Add {titles[manager]}
              </Button>
              <div className="max-h-[55vh] overflow-auto space-y-2">
                {records?.length ? (
                  records.map((r) => (
                    <div
                      key={r.id}
                      className="border rounded-lg p-3 flex gap-3 items-center justify-between"
                    >
                      <div className="min-w-0">
                        <p className="font-medium break-words">{r.name}</p>
                        {"categoryId" in r && (
                          <p className="text-xs text-muted-foreground">
                            {
                              data?.categories.find(
                                (c) => c.id === r.categoryId,
                              )?.name
                            }
                          </p>
                        )}
                        {"frequencyUnit" in r && (
                          <>
                            <p className="text-xs text-muted-foreground">
                              {matrixFrequency(r as MatrixTraining)}
                              {(r as MatrixTraining).category &&
                                ` · ${(r as MatrixTraining).category}`}
                            </p>
                            <p className="text-xs text-muted-foreground whitespace-pre-wrap break-words">
                              {(r as MatrixTraining).remarks}
                            </p>
                          </>
                        )}
                      </div>
                      <div className="flex gap-1 shrink-0">
                        <Button
                          variant="ghost"
                          className="text-foreground"
                          size="icon"
                          aria-label={`Edit ${r.name}`}
                          onClick={() =>
                            setEditor({ kind: manager, existing: r })
                          }
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          className="text-foreground"
                          size="icon"
                          aria-label={`Archive ${r.name}`}
                          onClick={() => {
                            setArchive({ kind: manager, record: r });
                            archiveMutation.reset();
                          }}
                        >
                          <Archive className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="p-5 text-sm text-muted-foreground">
                    No {lists[manager].toLowerCase()} yet.
                  </p>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      {editor && data && (
        <MatrixEditor
          key={`${editor.kind}:${editor.existing?.id || "new"}`}
          editor={editor}
          data={data}
          close={() => setEditor(null)}
          saved={() => {
            setEditor(null);
            setNotice("Changes saved");
            void refresh();
          }}
        />
      )}
      <Dialog
        open={!!archive}
        onOpenChange={(open) => {
          if (!open && !archiveMutation.isPending) setArchive(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Archive {archive?.record.name}?</DialogTitle>
            <DialogDescription>
              {archive?.kind === "training-types"
                ? "Are you sure you want to archive this training type?"
                : archive?.kind === "positions"
                  ? "Are you sure you want to archive this position?"
                  : "Are you sure you want to archive this category?"}
            </DialogDescription>
          </DialogHeader>
          {archiveMutation.error && (
            <p role="alert" className="text-sm text-destructive">
              {archiveMutation.error.message}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              className="text-foreground"
              disabled={archiveMutation.isPending}
              onClick={() => setArchive(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={archiveMutation.isPending}
              onClick={() => archiveMutation.mutate()}
            >
              {archiveMutation.isPending ? "Archiving…" : "Archive"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
function MatrixEditor({
  editor,
  data,
  close,
  saved,
}: {
  editor: Editor;
  data: HseMatrixData;
  close: () => void;
  saved: () => void;
}) {
  const r = editor.existing;
  const t = r && "frequencyUnit" in r ? (r as MatrixTraining) : undefined;
  const [name, setName] = useState(r?.name || "");
  const [categoryId, setCategoryId] = useState(
    r && "categoryId" in r ? r.categoryId : data.categories[0]?.id || "",
  );
  const [category, setCategory] = useState(t?.category || "");
  const [unit, setUnit] = useState(t?.frequencyUnit || "");
  const [value, setValue] = useState(t?.frequencyValue?.toString() || "");
  const [remarks, setRemarks] = useState(t?.remarks || "");
  const mutation = useMutation({
    mutationFn: () =>
      matrixApi.save(
        editor.kind,
        {
          name,
          ...(editor.kind === "positions" ? { categoryId } : {}),
          ...(editor.kind === "training-types"
            ? {
                category,
                frequencyUnit: unit || null,
                frequencyValue:
                  unit === "months" || unit === "years" ? Number(value) : null,
                remarks,
              }
            : {}),
        },
        r,
      ),
    onSuccess: saved,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    mutation.mutate();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) close();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-auto">
        <DialogHeader>
          <DialogTitle>
            {r ? "Edit" : "Add"} {titles[editor.kind]}
          </DialogTitle>
          <DialogDescription>
            {editor.kind === "training-types"
              ? "Set the frequency only when known. It applies to this training type across the matrix."
              : "Enter LENOG job structure manually."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {editor.kind === "positions" && (
            <div>
              <Label htmlFor="matrix-job-category">Job Category</Label>
              <select
                id="matrix-job-category"
                className={select}
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                required
              >
                <option value="" disabled>
                  Select category
                </option>
                {data.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <Label htmlFor="matrix-name">
              {editor.kind === "training-types"
                ? "Training Name"
                : `${titles[editor.kind]} Name`}
            </Label>
            <Input
              autoFocus
              id="matrix-name"
              value={name}
              maxLength={160}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          {editor.kind === "training-types" && (
            <>
              <div>
                <Label htmlFor="matrix-training-category">
                  Training Category (optional)
                </Label>
                <Input
                  id="matrix-training-category"
                  value={category}
                  maxLength={160}
                  onChange={(e) => setCategory(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="matrix-frequency-unit">Frequency Unit</Label>
                  <select
                    id="matrix-frequency-unit"
                    className={select}
                    value={unit}
                    onChange={(e) => {
                      setUnit(e.target.value);
                      setValue("");
                    }}
                  >
                    <option value="">Not set</option>
                    <option value="no_expiry">No Expiry</option>
                    <option value="months">Months</option>
                    <option value="years">Years</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="matrix-frequency-value">
                    Frequency Value
                  </Label>
                  <Input
                    id="matrix-frequency-value"
                    type="number"
                    min="0.000001"
                    max="1000000"
                    step="any"
                    required={unit === "months" || unit === "years"}
                    disabled={unit !== "months" && unit !== "years"}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="matrix-remarks">Remarks</Label>
                <Textarea
                  id="matrix-remarks"
                  value={remarks}
                  maxLength={4000}
                  onChange={(e) => setRemarks(e.target.value)}
                />
              </div>
            </>
          )}
          {mutation.error && (
            <p role="alert" className="text-sm text-destructive">
              {mutation.error.message}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className="text-foreground"
              onClick={close}
              disabled={mutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className={green}
              disabled={
                mutation.isPending ||
                !name.trim() ||
                (editor.kind === "positions" && !categoryId)
              }
            >
              {mutation.isPending ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
