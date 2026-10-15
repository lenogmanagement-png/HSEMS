import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, FileText, Loader2, Search, Printer, Download, Eye } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { RELEASE_STATUSES, getReleaseConfig, listReleaseLetters, getReleaseLetter, searchReleaseManpower, saveReleaseLetter, changeReleaseStatus, releasePdf, releaseExpiry, type ReleaseLetter, type ReleaseInput, type ReleasePerson } from "@/lib/release-letters-api";

const blankPerson = (): ReleasePerson => ({ sourceId: null, fullName: "", icNumber: "", position: "" });
const localDate = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
const empty = (): ReleaseInput => ({ runningNumber: "", approverName: "", approverPosition: "", letterDate: localDate(), effectiveDate: localDate(), effectivePeriodDays: 1, manpower: [blankPerson()] });
const dateLabel = (date: string | null) => date ? date.slice(0, 10).split("-").reverse().join("/") : "—";

export default function ReleaseLettersPage() {
  const { user } = useAuth(); const { toast } = useToast(); const qc = useQueryClient();
  const [search, setSearch] = useState(""); const [status, setStatus] = useState(""); const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false); const [letter, setLetter] = useState<ReleaseLetter | null>(null);
  const [form, setForm] = useState<ReleaseInput>(empty); const [busy, setBusy] = useState(false);
  const [personSearch, setPersonSearch] = useState(""); const [people, setPeople] = useState<(Omit<ReleasePerson, "sourceId"> & { id: number })[]>([]);
  const [personIndex, setPersonIndex] = useState<number | null>(null); const [personLoading, setPersonLoading] = useState(false); const [personError, setPersonError] = useState("");
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ letter: ReleaseLetter; action: "submit" | "approve" | "issue" | "return" | "void" } | null>(null);
  const [reason, setReason] = useState(""); const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);
  const config = useQuery({ queryKey: ["release-config", user?.id], queryFn: getReleaseConfig });
  const register = useQuery({ queryKey: ["release-letters", user?.id, search, status, page], queryFn: () => listReleaseLetters(search, status, page), enabled: config.data?.databaseReady === true });
  const canWrite = config.data?.permissions.write === true; const canApprove = config.data?.permissions.approve === true;
  const editable = canWrite && (!letter || letter.status === "Draft");
  const reportError = (error: unknown) => toast({ title: "Release Letter", description: error instanceof Error ? error.message : "Request failed", variant: "destructive" });
  const invalidate = () => qc.invalidateQueries({ queryKey: ["release-letters"] });
  const close = () => { if (busy) return; setOpen(false); setLetter(null); setForm(empty()); setPeople([]); setPersonIndex(null); };
  const detail = async (item: ReleaseLetter) => {
    setBusy(true);
    try { const value = await getReleaseLetter(item.id); if (!mounted.current) return; setLetter(value); const { validityExpiry: _, template: __, ...input } = value.document; setForm(input); setOpen(true); }
    catch (error) { reportError(error); } finally { setBusy(false); }
  };
  useEffect(() => {
    if (!open || personIndex == null || !canWrite) return;
    let active = true; setPersonLoading(true); setPersonError("");
    const timer = setTimeout(() => { searchReleaseManpower(personSearch).then(rows => { if (active) setPeople(rows); }).catch(error => { if (active) { setPeople([]); setPersonError(error.message); } }).finally(() => { if (active) setPersonLoading(false); }); }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [open, personIndex, personSearch, canWrite]);
  const person = (index: number, changes: Partial<ReleasePerson>) => setForm(value => ({ ...value, manpower: value.manpower.map((p, i) => i === index ? { ...p, ...changes } : p) }));
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true);
    try { const result = await saveReleaseLetter(form, letter); await invalidate(); const saved = await getReleaseLetter(result.id); setLetter(saved); const { validityExpiry: _, template: __, ...input } = saved.document; setForm(input); toast({ title: "Draft saved", description: result.reference ? `Reference: ${result.reference}` : "An automatic reference will be allocated on issuance." }); }
    catch (error) { reportError(error); } finally { setBusy(false); }
  };
  const transition = async () => {
    if (!confirm) return; setBusy(true);
    try {
      const result = await changeReleaseStatus(confirm.letter, confirm.action, reason || undefined);
      if (letter?.id === result.id) {
        setLetter(await getReleaseLetter(result.id));
        const { validityExpiry: _, template: __, ...saved } = result.document;
        setForm(saved);
      }
      await invalidate(); setConfirm(null); setReason(""); toast({ title: `Letter ${result.status.toLowerCase()}`, description: result.reference ?? "No official reference allocated." });
    } catch (error) { reportError(error); } finally { setBusy(false); }
  };
  const pdf = async (item: ReleaseLetter, purpose: "preview" | "download" | "print") => {
    // Open the printing window during the user's click, before awaiting fetch.
    const printWindow = purpose === "print" ? window.open("about:blank", "_blank") : null;
    if (purpose === "print" && !printWindow) { reportError(new Error("Allow popups to open the printable PDF.")); return; }
    setBusy(true);
    try {
      const blob = await releasePdf(item.id, purpose); const url = URL.createObjectURL(blob);
      if (purpose === "preview") setPdfUrl(url);
      else if (purpose === "download") { const link = document.createElement("a"); link.href = url; link.download = `${item.reference ?? `Draft-${item.id}`}${item.status === "Voided" ? "-VOIDED" : ""}.pdf`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
      else if (printWindow) { printWindow.location.href = url; printWindow.onload = () => { try { printWindow.print(); } catch { /* The browser PDF viewer also provides Print. */ } }; setTimeout(() => URL.revokeObjectURL(url), 300000); }
      if (letter?.id === item.id) setLetter(await getReleaseLetter(item.id));
    } catch (error) { printWindow?.close(); reportError(error); } finally { setBusy(false); }
  };
  const action = (item: ReleaseLetter, value: NonNullable<typeof confirm>["action"]) => { setReason(""); setConfirm({ letter: item, action: value }); };
  return <div className="p-4 md:p-6 space-y-5 max-w-[1500px] mx-auto">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-bold flex items-center gap-2"><FileText className="h-6 w-6" />Release Letters</h1><p className="text-sm text-muted-foreground mt-1">Prepare, approve and issue LENOG manpower release letters.</p></div><Button disabled={!canWrite || !config.data?.databaseReady || busy} onClick={() => { setLetter(null); setForm(empty()); setOpen(true); }}><Plus className="h-4 w-4 mr-2" />New Release Letter</Button></div>
    {config.isLoading && <p className="text-sm">Checking module availability…</p>}
    {config.isError && <div role="alert" className="border border-destructive rounded-lg p-4 text-sm">{config.error.message}<Button variant="outline" className="ml-3" onClick={() => config.refetch()}>Retry</Button></div>}
    {config.data && !config.data.databaseReady && <div role="alert" className="border border-destructive rounded-lg p-4 text-sm">Release Letter database setup has not been applied in this environment.</div>}
    {config.data && !config.data.ready && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-4 text-sm"><strong>Official templates required.</strong> Drafts and submissions are available. Approval, issuance and official PDF preview require the original single-person and multiple-person letters, including their letterhead, wording, signature arrangement and reference code.</div>}
    {config.data?.referencePrefix && <p className="text-xs text-muted-foreground">Automatic reference format: {config.data.referencePrefix}-YYMM_XXX · {config.data.sequenceMode === "monthly" ? "Monthly" : "Continuous"} running sequence · allocated on issuance.</p>}
    <Card><CardContent className="p-4 space-y-4"><div className="flex flex-wrap gap-3"><div className="relative flex-1 min-w-56"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input aria-label="Search release letters" className="pl-9" placeholder="Reference, full name or position…" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></div><select aria-label="Filter by letter status" className="rounded-md border bg-background px-3 text-sm" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option>{RELEASE_STATUSES.map(s => <option key={s}>{s}</option>)}</select></div>
      {register.isLoading && <p className="text-sm">Loading letters…</p>}
      {register.isError && <p role="alert" className="text-destructive text-sm">{register.error.message}<Button variant="ghost" onClick={() => register.refetch()}>Retry</Button></p>}
      <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Reference</TableHead><TableHead>Letter Date</TableHead><TableHead>Personnel</TableHead><TableHead>Effective Date</TableHead><TableHead>Period / Expiry</TableHead><TableHead className="min-w-40 w-48">Approver</TableHead><TableHead>Status</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader><TableBody>
        {register.data?.letters.map(item => <TableRow key={item.id}><TableCell className="font-medium">{item.reference ?? `Draft #${item.id}`}</TableCell><TableCell>{dateLabel(item.document.letterDate)}</TableCell><TableCell><div className="max-w-64 truncate">{item.document.manpower.map(p => p.fullName).join(", ")}</div><div className="text-xs text-muted-foreground">{item.document.manpower.length} personnel · Template {item.document.template}</div></TableCell><TableCell>{dateLabel(item.document.effectiveDate)}</TableCell><TableCell>{item.document.effectivePeriodDays} days<div className="text-xs text-muted-foreground">Expires {dateLabel(item.document.validityExpiry)}</div></TableCell><TableCell className="min-w-40 w-48 whitespace-normal break-words [overflow-wrap:anywhere]">{item.document.approverName?.trim() || "Not Assigned"}</TableCell><TableCell><Badge variant={item.status === "Voided" ? "destructive" : "outline"}>{item.status}</Badge></TableCell><TableCell><Button variant="outline" size="sm" disabled={busy} onClick={() => detail(item)}>View{canWrite && item.status === "Draft" ? " / Edit" : ""}</Button></TableCell></TableRow>)}
        {register.data?.total === 0 && <TableRow><TableCell colSpan={8} className="text-center py-10 text-muted-foreground">No release letters found.</TableCell></TableRow>}
      </TableBody></Table></div><div className="flex items-center justify-between text-sm"><span>{register.data?.total ?? 0} letters · Page {page}</span><div className="flex gap-2"><Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage(p => p - 1)}>Previous</Button><Button variant="outline" size="sm" disabled={!register.data || page * 25 >= register.data.total} onClick={() => setPage(p => p + 1)}>Next</Button></div></div>
    </CardContent></Card>
    <Dialog open={open} onOpenChange={value => { if (!value) close(); }}><DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto"><DialogHeader><DialogTitle>{letter?.reference ?? (letter ? `Release Letter Draft #${letter.id}` : "New Release Letter")}</DialogTitle><DialogDescription>{letter?.status ?? "Draft"} · Template {form.manpower.length === 1 ? 1 : 2} · {form.manpower.length === 1 ? "Single manpower" : "Numbered personnel table"}</DialogDescription></DialogHeader>
      <form onSubmit={save} className="space-y-5"><fieldset disabled={!editable || busy} className="space-y-5"><div><Label htmlFor="release-running-number">Running Number (Reference)</Label><Input id="release-running-number" maxLength={120} placeholder="2026/LSB/HSE/216" value={form.runningNumber} onChange={e => setForm(f => ({ ...f, runningNumber: e.target.value }))} aria-describedby="release-running-number-help" /><p id="release-running-number-help" className="text-xs text-muted-foreground mt-1">Enter a unique reference, or leave blank for automatic numbering on issuance.</p></div><div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4"><div><Label htmlFor="release-letter-date">Letter Date</Label><Input id="release-letter-date" type="date" required value={form.letterDate} onChange={e => setForm(f => ({ ...f, letterDate: e.target.value }))} /></div><div><Label htmlFor="release-effective-date">Effective Date</Label><Input id="release-effective-date" type="date" required value={form.effectiveDate} onChange={e => setForm(f => ({ ...f, effectiveDate: e.target.value }))} /></div><div><Label htmlFor="release-period">Effective Period (calendar days)</Label><Input id="release-period" type="number" required min={1} max={3650} value={form.effectivePeriodDays || ""} onChange={e => setForm(f => ({ ...f, effectivePeriodDays: Number(e.target.value) }))} /></div><div><Label htmlFor="release-expiry">Calculated Validity Expiry</Label><Input id="release-expiry" readOnly value={releaseExpiry(form.effectiveDate, form.effectivePeriodDays)} /></div></div><p className="text-xs text-muted-foreground">Effective Date counts as day one. Expiry = Effective Date + Effective Period − 1 day. Letter Date remains separate.</p>
        <div className="grid sm:grid-cols-2 gap-4"><div><Label htmlFor="release-approver-name">Approver Name</Label><Input id="release-approver-name" maxLength={200} value={form.approverName} onChange={e => setForm(f => ({ ...f, approverName: e.target.value }))} /></div><div><Label htmlFor="release-approver-position">Approver Position/Designation</Label><Input id="release-approver-position" maxLength={150} value={form.approverPosition} onChange={e => setForm(f => ({ ...f, approverPosition: e.target.value }))} /></div></div>
        <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>No.</TableHead><TableHead>Full Name</TableHead><TableHead>IC Number</TableHead><TableHead>Position</TableHead><TableHead>Source / Actions</TableHead></TableRow></TableHeader><TableBody>{form.manpower.map((p, index) => <TableRow key={index}><TableCell>{index + 1}</TableCell><TableCell><Input aria-label={`Full Name ${index + 1}`} required maxLength={200} value={p.fullName} onChange={e => person(index, { fullName: e.target.value, sourceId: null })} /></TableCell><TableCell><Input aria-label={`IC Number ${index + 1}`} required maxLength={40} autoComplete="off" value={p.icNumber} onChange={e => person(index, { icNumber: e.target.value, sourceId: null })} /></TableCell><TableCell><Input aria-label={`Position ${index + 1}`} required maxLength={150} value={p.position} onChange={e => person(index, { position: e.target.value, sourceId: null })} /></TableCell><TableCell><div className="flex gap-1"><Button type="button" variant="outline" size="sm" onClick={() => { setPersonIndex(index); setPersonSearch(""); }}>Select manpower</Button><Button type="button" variant="ghost" size="icon" aria-label={`Remove personnel ${index + 1}`} disabled={form.manpower.length === 1} onClick={() => setForm(f => ({ ...f, manpower: f.manpower.filter((_, i) => i !== index) }))}><Trash2 className="h-4 w-4" /></Button></div><span className="text-xs text-muted-foreground">{p.sourceId ? "Manpower Database" : "Manual entry"}</span></TableCell></TableRow>)}</TableBody></Table></div>
        <Button type="button" variant="outline" disabled={form.manpower.length >= 250} onClick={() => setForm(f => ({ ...f, manpower: [...f.manpower, blankPerson()] }))}><Plus className="h-4 w-4 mr-2" />Add Manpower</Button>
      </fieldset><div className="flex flex-wrap gap-2">
        {editable && <Button type="submit" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin mr-2" />}Save Draft</Button>}
        {letter && <>
          {letter.status === "Draft" && canWrite && <Button type="button" variant="outline" disabled={busy} onClick={() => action(letter, "submit")}>Submit saved draft</Button>}
          {letter.status === "Pending Approval" && canApprove && <Button type="button" disabled={busy || !config.data?.ready || letter.created_by === user?.id} onClick={() => action(letter, "approve")}>Approve</Button>}
          {letter.status === "Approved" && canApprove && <Button type="button" disabled={busy} onClick={() => action(letter, "issue")}>Issue Letter</Button>}
          {["Pending Approval", "Approved"].includes(letter.status) && canWrite && (letter.status !== "Approved" || canApprove) && <Button type="button" variant="outline" disabled={busy} onClick={() => action(letter, "return")}>Return to Draft</Button>}
          {canWrite && <Button type="button" variant="outline" disabled={busy || (!letter.hasIssuedPdf && !letter.templateVersion && !config.data?.ready)} onClick={() => pdf(letter, "preview")}><Eye className="h-4 w-4 mr-2" />PDF Preview</Button>}
          {canWrite && letter.hasIssuedPdf && <><Button type="button" variant="outline" disabled={busy} onClick={() => pdf(letter, "download")}><Download className="h-4 w-4 mr-2" />Download PDF</Button><Button type="button" variant="outline" disabled={busy} onClick={() => pdf(letter, "print")}><Printer className="h-4 w-4 mr-2" />Print</Button></>}
          {canApprove && letter.status !== "Voided" && <Button type="button" variant="destructive" disabled={busy} onClick={() => action(letter, "void")}>Void</Button>}
        </>}
      </div></form>
      {letter?.status === "Pending Approval" && letter.created_by === user?.id && <p className="text-sm text-muted-foreground">A different HSE super admin must approve this letter.</p>}
      {letter?.void_reason && <p className="text-sm text-destructive">Void reason: {letter.void_reason}</p>}
      {letter && <section className="border-t pt-4 space-y-3"><h2 className="font-semibold">Audit History</h2>{letter.audit?.map(entry => <details key={entry.id} className="text-sm border rounded-md p-2"><summary className="cursor-pointer">{entry.event} · {entry.actor_name} · {new Date(entry.created_at).toLocaleString()}</summary><pre className="text-xs whitespace-pre-wrap mt-2 overflow-x-auto">{JSON.stringify(entry.details, null, 2)}</pre></details>)}</section>}
    </DialogContent></Dialog>
    <Dialog open={personIndex != null && open} onOpenChange={value => { if (!value) { setPersonIndex(null); setPeople([]); } }}><DialogContent><DialogHeader><DialogTitle>Select from Manpower Database</DialogTitle><DialogDescription>Select a person to populate name, IC and position. The letter keeps a historical snapshot.</DialogDescription></DialogHeader><Input aria-label="Find manpower by name" placeholder="Search by name…" value={personSearch} onChange={e => setPersonSearch(e.target.value)} />{personLoading && <p className="text-sm">Loading manpower…</p>}{personError && <p role="alert" className="text-sm text-destructive">{personError}</p>}<div className="max-h-72 overflow-auto space-y-2">{people.map(p => <Button className="w-full justify-start h-auto py-3 whitespace-normal text-left" variant="outline" key={p.id} onClick={() => { if (personIndex != null) person(personIndex, { sourceId: p.id, fullName: p.fullName, icNumber: p.icNumber, position: p.position }); setPersonIndex(null); setPeople([]); }}>{p.fullName} · {p.position}</Button>)}{!personLoading && !personError && people.length === 0 && <p className="text-sm text-muted-foreground">No active manpower found. You can enter personnel manually.</p>}</div></DialogContent></Dialog>
    <Dialog open={confirm != null} onOpenChange={value => { if (!value && !busy) setConfirm(null); }}><DialogContent><DialogHeader><DialogTitle>{confirm?.action === "return" ? "Return to Draft" : `${confirm?.action?.[0].toUpperCase()}${confirm?.action?.slice(1)} Letter`}</DialogTitle><DialogDescription>{confirm?.action === "issue" ? "Issuance retains the entered reference or allocates an automatic number, and locks this letter permanently. The approved template and personnel snapshot will be preserved." : confirm?.action === "submit" ? "The saved version will be submitted. Save any editor changes before continuing." : confirm?.action === "void" ? "This preserves the letter, reference number and audit history. The number will never be reused." : "Confirm this change to the saved letter."}</DialogDescription></DialogHeader>{["return", "void"].includes(confirm?.action ?? "") && <div><Label htmlFor="release-reason">Reason</Label><Input id="release-reason" maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} /></div>}<div className="flex gap-2 justify-end"><Button variant="outline" disabled={busy} onClick={() => setConfirm(null)}>Cancel</Button><Button disabled={busy || (["return", "void"].includes(confirm?.action ?? "") && !reason.trim())} onClick={transition}>Confirm</Button></div></DialogContent></Dialog>
    <Dialog open={!!pdfUrl} onOpenChange={value => { if (!value) setPdfUrl(null); }}><DialogContent className="max-w-5xl"><DialogHeader><DialogTitle>Release Letter PDF Preview</DialogTitle><DialogDescription>Preview shows the saved draft details. Unissued previews are watermarked. Issued and voided documents retain their official reference.</DialogDescription></DialogHeader>{pdfUrl && <iframe title="Release Letter PDF" src={pdfUrl} className="w-full h-[75vh] rounded border" />}</DialogContent></Dialog>
  </div>;
}
