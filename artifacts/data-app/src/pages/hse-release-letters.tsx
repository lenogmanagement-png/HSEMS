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
import { linkReleaseAccount, inviteReleaseAccount, getAccountInvitation, claimAccountInvitation, generateSignedRevision, deleteReleaseLetter, getReleaseApprovers, updateReleaseApprover, type ReleaseApprover, previewReleasePdf, RELEASE_STATUSES, getReleaseConfig, listReleaseLetters, getReleaseLetter, searchReleaseManpower, saveReleaseLetter, changeReleaseStatus, releasePdf, releaseExpiry, type ReleaseLetter, type ReleaseInput, type ReleasePerson } from "@/lib/release-letters-api";

const blankPerson = (): ReleasePerson => ({ sourceId: null, fullName: "", icNumber: "", position: "" });
const localDate = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
const empty = (): ReleaseInput => ({ runningNumber: "", approverName: "", approverPosition: "", letterDate: localDate(), effectiveDate: localDate(), effectivePeriodDays: 1, manpower: [blankPerson()] });
const dateLabel = (date: string | null) => date ? date.slice(0, 10).split("-").reverse().join("/") : "—";

export default function ReleaseLettersPage() {
  const { user } = useAuth(); const { toast } = useToast(); const qc = useQueryClient();
  const [deleteTarget, setDeleteTarget] = useState<ReleaseLetter | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [search, setSearch] = useState(""); const [status, setStatus] = useState(""); const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false); const [letter, setLetter] = useState<ReleaseLetter | null>(null);
  const [form, setForm] = useState<ReleaseInput>(empty); const [busy, setBusy] = useState(false);
  const [personSearch, setPersonSearch] = useState(""); const [people, setPeople] = useState<(Omit<ReleasePerson, "sourceId"> & { id: number })[]>([]);
  const [personIndex, setPersonIndex] = useState<number | null>(null); const [personLoading, setPersonLoading] = useState(false); const [personError, setPersonError] = useState("");
  const [pdfRevision, setPdfRevision] = useState<number | undefined>(undefined);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ letter: ReleaseLetter; action: "submit" | "approve" | "issue" | "return" | "void" | "revise" } | null>(null);
  const [authorizationReference, setAuthorizationReference] = useState("");
  const [signatureConfirmed, setSignatureConfirmed] = useState(false);
  const [documentSignatoryId,setDocumentSignatoryId]=useState<number | null>(null);
  const [reason, setReason] = useState(""); const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);
  const config = useQuery({ queryKey: ["release-config", user?.id], queryFn: getReleaseConfig, staleTime: 0, refetchOnWindowFocus: true });
  const register = useQuery({ queryKey: ["release-letters", user?.id, search, status, page], queryFn: () => listReleaseLetters(search, status, page), enabled: config.data?.databaseReady === true });
  const canWrite = config.data?.permissions.write === true;
  const canAdminister = config.data?.permissions.administer === true;
  const approvalReason = busy ? "An operation is in progress. Please wait." : config.isError ? `Approval configuration could not be loaded: ${config.error.message}` : config.data?.permissions.approve === false ? "Your account must be approved and have HSE write/edit permission to approve this letter." : letter?.approval && letter.approval.userId !== user?.id ? "Your signed-in account changed. Reopen this letter to check approval permission." : letter?.approval?.reason ?? (letter?.approval?.allowed ? null : "Approval eligibility is unavailable. Reload this letter to check your current account and permissions.");
  const canDelete = config.data?.permissions.delete === true;
  const signatoryChoices=config.data?.approvers ?? [];
  const chosenSignatory=signatoryChoices.find(a => a.id===documentSignatoryId);
  const superAdminApproval=confirm?.action === "approve" && confirm.letter.approval?.superAdminOverride === true;
  const signatureConsentRequired=confirm?.action === "revise" || (confirm?.action === "issue" && confirm.letter.document.approvalSignatureConfigured !== false);
  useEffect(() => {
    if (register.data && page > 1 && page > Math.max(1, Math.ceil(register.data.total / 25))) setPage(Math.max(1, Math.ceil(register.data.total / 25)));
  }, [register.data, page]);
  const editable = canWrite && (!letter || letter.status === "Draft");
  const reportError = (error: unknown) => toast({ title: "Release Letter", description: error instanceof Error ? error.message : "Request failed", variant: "destructive" });
  const invalidate = () => qc.invalidateQueries({ queryKey: ["release-letters"] });
  const close = () => { if (busy) return; setOpen(false); setLetter(null); setForm(empty()); setPeople([]); setPersonIndex(null); };
  const detail = async (item: ReleaseLetter) => {
    setBusy(true);
    try { const value = await getReleaseLetter(item.id); if (!mounted.current) return; setLetter(value); setPdfRevision(undefined); const { validityExpiry: _, template: __, ...input } = value.document; setForm(input); setOpen(true); }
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
  const remove = async () => {
    if (!deleteTarget || busy) return;
    setBusy(true);
    try {
      await deleteReleaseLetter(deleteTarget);
      setDeleteTarget(null);
      await invalidate();
      toast({ title: "Release Letter deleted", description: "Removed from the active register. The record and audit history have been retained." });
    } catch (error) { reportError(error); await invalidate(); } finally { setBusy(false); }
  };
  const transition = async () => {
    if (!confirm) return; setBusy(true);
    try {
      if (confirm.action === "revise") {
        const revision = await generateSignedRevision(confirm.letter, reason, { reference: authorizationReference, confirmed: signatureConfirmed as true });
        setLetter(await getReleaseLetter(confirm.letter.id)); setPdfRevision(revision.revision);
        await invalidate(); setConfirm(null); toast({ title: `Signed revision ${revision.revision} generated`, description: "The original issued PDF and letter details are preserved." });
        return;
      }
      const result = await changeReleaseStatus(confirm.letter, confirm.action, reason || undefined, confirm.action === "issue" && signatureConsentRequired ? { reference: authorizationReference, confirmed: signatureConfirmed as true } : undefined, superAdminApproval ? documentSignatoryId ?? undefined : undefined);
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
      const blob = await releasePdf(item.id, purpose, pdfRevision); const url = URL.createObjectURL(blob);
      if (purpose === "preview") setPdfUrl(url);
      else if (purpose === "download") { const link = document.createElement("a"); link.href = url; link.download = `${item.reference ?? `Draft-${item.id}`}${pdfRevision != null ? `-SIGNED-REV-${pdfRevision}` : ""}${item.status === "Voided" ? "-VOIDED" : ""}.pdf`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
      else if (printWindow) { printWindow.location.href = url; printWindow.onload = () => { try { printWindow.print(); } catch { /* The browser PDF viewer also provides Print. */ } }; setTimeout(() => URL.revokeObjectURL(url), 300000); }
      if (letter?.id === item.id) setLetter(await getReleaseLetter(item.id));
    } catch (error) { printWindow?.close(); reportError(error); } finally { setBusy(false); }
  };
  const previewForm = async () => {
    setBusy(true);
    try { setPdfUrl(URL.createObjectURL(await previewReleasePdf(form))); }
    catch (error) { reportError(error); } finally { setBusy(false); }
  };
  const action = (item: ReleaseLetter, value: NonNullable<typeof confirm>["action"]) => { setReason(""); setDocumentSignatoryId(item.document.approverRecordId ?? null); setAuthorizationReference(""); setSignatureConfirmed(false); setConfirm({ letter: item, action: value }); };
  return <div className="p-4 md:p-6 space-y-5 max-w-[1500px] mx-auto">
    <AccountLinkInvitation />
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-bold flex items-center gap-2"><FileText className="h-6 w-6" />Release Letters</h1><p className="text-sm text-muted-foreground mt-1">Prepare, approve and issue LENOG manpower release letters.</p></div><Button disabled={!canWrite || !config.data?.databaseReady || busy} onClick={() => { setLetter(null); setForm(empty()); setOpen(true); }}><Plus className="h-4 w-4 mr-2" />New Release Letter</Button></div>
    {canAdminister && config.data?.approversReady && <Button variant="outline" disabled={busy} onClick={() => setSettingsOpen(true)}>Approver Settings</Button>}
    <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}><DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto"><DialogHeader><DialogTitle>Release Letter Approver Settings</DialogTitle><DialogDescription>Maintain the names and designations printed on release letters. Link an approver using their authenticated LENOG LOS session. Approval also requires existing HSE write/edit permission; the link grants no role permissions. Saved letters keep their recorded details.</DialogDescription></DialogHeader>{settingsOpen && <ReleaseApproverSettings />}</DialogContent></Dialog>
    {config.isLoading && <p className="text-sm">Checking module availability…</p>}
    {config.isError && <div role="alert" className="border border-destructive rounded-lg p-4 text-sm">{config.error.message}<Button variant="outline" className="ml-3" onClick={() => config.refetch()}>Retry</Button></div>}
    {config.data && !config.data.databaseReady && <div role="alert" className="border border-destructive rounded-lg p-4 text-sm">Release Letter database setup has not been applied in this environment.</div>}
    {canWrite && config.data?.deletionReady === false && <div role="status" className="text-sm text-muted-foreground">Release Letter deletion requires a database update in this environment. Existing letters remain available.<Button variant="outline" size="sm" className="ml-3" disabled={config.isFetching} onClick={() => config.refetch()}>Check availability</Button></div>}
    {config.data && !config.data.ready && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-4 text-sm"><strong>PDF generation unavailable.</strong> {config.data.blockers.join(" ")}</div>}
    {config.data?.signatures && !config.data.signatures.ready && <div role="alert" className="rounded-lg border border-amber-300 p-4 text-sm"><strong>Signature configuration error.</strong> {config.data.signatures.errors.join(" ")}</div>}
    {config.data?.referencePrefix && <p className="text-xs text-muted-foreground">Automatic reference format: {config.data.referencePrefix}-YYMM_XXX · {config.data.sequenceMode === "monthly" ? "Monthly" : "Continuous"} running sequence · allocated on issuance.</p>}
    <Card><CardContent className="p-4 space-y-4"><div className="flex flex-wrap gap-3"><div className="relative flex-1 min-w-56"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input aria-label="Search release letters" className="pl-9" placeholder="Reference, full name or position…" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></div><select aria-label="Filter by letter status" className="rounded-md border bg-background px-3 text-sm" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option>{RELEASE_STATUSES.map(s => <option key={s}>{s}</option>)}</select></div>
      {register.isLoading && <p className="text-sm">Loading letters…</p>}
      {register.isError && <p role="alert" className="text-destructive text-sm">{register.error.message}<Button variant="ghost" onClick={() => register.refetch()}>Retry</Button></p>}
      <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Reference</TableHead><TableHead>Letter Date</TableHead><TableHead>Personnel</TableHead><TableHead>Effective Date</TableHead><TableHead>Period / Expiry</TableHead><TableHead className="min-w-40 w-48">Document Signatory</TableHead><TableHead>Status</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader><TableBody>
        {register.data?.letters.map(item => <TableRow key={item.id}><TableCell className="font-medium">{item.reference ?? `Draft #${item.id}`}</TableCell><TableCell>{dateLabel(item.document.letterDate)}</TableCell><TableCell><div className="max-w-64 truncate">{item.document.manpower.map(p => p.fullName).join(", ")}</div><div className="text-xs text-muted-foreground">{item.document.manpower.length} personnel · Template {item.document.template}</div></TableCell><TableCell>{dateLabel(item.document.effectiveDate)}</TableCell><TableCell>{item.document.effectivePeriodDays} days<div className="text-xs text-muted-foreground">Expires {dateLabel(item.document.validityExpiry)}</div></TableCell><TableCell className="min-w-40 w-48 whitespace-normal break-words [overflow-wrap:anywhere]">{item.document.approverName?.trim() || "Not Assigned"}</TableCell><TableCell><Badge variant={item.status === "Voided" ? "destructive" : "outline"}>{item.status}</Badge></TableCell><TableCell><Button variant="outline" size="sm" disabled={busy} onClick={() => detail(item)}>View{canWrite && item.status === "Draft" ? " / Edit" : ""}</Button>{canDelete && ["Draft", "Voided"].includes(item.status) && <Button type="button" variant="ghost" size="icon" className="ml-1 text-destructive hover:text-destructive" aria-label="Delete" title={`Delete Release Letter ${item.reference ?? `Draft #${item.id}`}`} disabled={busy} onClick={() => setDeleteTarget(item)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>}</TableCell></TableRow>)}
        {!register.isError && register.data?.total === 0 && <TableRow><TableCell colSpan={8} className="text-center py-10 text-muted-foreground">No release letters found.</TableCell></TableRow>}
      </TableBody></Table></div><div className="flex items-center justify-between text-sm"><span>{register.isError ? "Letter count unavailable" : register.data ? `${register.data.total} letters · Page ${page}` : "Loading letter count…"}</span><div className="flex gap-2"><Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage(p => p - 1)}>Previous</Button><Button variant="outline" size="sm" disabled={!register.data || page * 25 >= register.data.total} onClick={() => setPage(p => p + 1)}>Next</Button></div></div>
    </CardContent></Card>
    <Dialog open={open} onOpenChange={value => { if (!value) close(); }}><DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto"><DialogHeader><DialogTitle>{letter?.reference ?? (letter ? `Release Letter Draft #${letter.id}` : "New Release Letter")}</DialogTitle><DialogDescription>{letter?.status ?? "Draft"} · Template {form.manpower.length === 1 ? 1 : 2} · {form.manpower.length === 1 ? "Single manpower" : "Numbered personnel table"}</DialogDescription></DialogHeader>
      <form onSubmit={save} className="space-y-5"><fieldset disabled={!editable || busy} className="space-y-5"><div><Label htmlFor="release-running-number">Running Number (Reference)</Label><Input id="release-running-number" maxLength={120} placeholder="2026/LSB/HSE/216" value={form.runningNumber} onChange={e => setForm(f => ({ ...f, runningNumber: e.target.value }))} aria-describedby="release-running-number-help" /><p id="release-running-number-help" className="text-xs text-muted-foreground mt-1">{config.data?.requiresRunningNumber ? "Enter a unique reference before approval. Automatic numbering is not configured for these templates." : "Enter a unique reference, or leave blank for automatic numbering on issuance."}</p></div><div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4"><div><Label htmlFor="release-letter-date">Letter Date</Label><Input id="release-letter-date" type="date" required value={form.letterDate} onChange={e => setForm(f => ({ ...f, letterDate: e.target.value }))} /></div><div><Label htmlFor="release-effective-date">Effective Date</Label><Input id="release-effective-date" type="date" required value={form.effectiveDate} onChange={e => setForm(f => ({ ...f, effectiveDate: e.target.value }))} /></div><div><Label htmlFor="release-period">Effective Period (calendar days)</Label><Input id="release-period" type="number" required min={1} max={3650} value={form.effectivePeriodDays || ""} onChange={e => setForm(f => ({ ...f, effectivePeriodDays: Number(e.target.value) }))} /></div><div><Label htmlFor="release-expiry">Calculated Validity Expiry</Label><Input id="release-expiry" readOnly value={releaseExpiry(form.effectiveDate, form.effectivePeriodDays)} /></div></div><p className="text-xs text-muted-foreground">Effective Date counts as day one. Expiry = Effective Date + Effective Period − 1 day. Letter Date remains separate.</p>
        <div className="grid sm:grid-cols-2 gap-4"><div><Label htmlFor="release-approver-name">Document Signatory Name</Label><select id="release-approver-name" className="flex h-10 w-full rounded-md border bg-background px-3 text-sm" required value={form.approverRecordId ?? ""} onChange={e => { const approver = config.data?.approvers?.find(p => p.id === Number(e.target.value)); setForm(f => ({ ...f, approverRecordId: approver?.id ?? null, approverId: approver?.userId ?? null, approverName: approver?.name ?? "", approverPosition: approver?.position ?? "" })); }}><option value="">{form.approverName ? `${form.approverName} (saved entry; select configured approver to update)` : "Select approver"}</option>{form.approverRecordId && !config.data?.approvers.some(p => p.id === form.approverRecordId) && <option value={form.approverRecordId}>{form.approverName} (saved entry)</option>}{config.data?.approvers?.map(p => <option key={p.id} value={p.id} disabled={!p.position}>{p.name}{!p.position ? " — designation required" : ""}</option>)}</select><p className="text-xs text-muted-foreground mt-1">The selected approver must sign in with their linked account and have HSE write/edit permission. Creators and submitters may approve their own letters when otherwise eligible. Their name and designation are printed on the document. Approval saves their signature; draft and pending PDFs remain unsigned. Documented authorization is required at issuance.</p></div><div><Label htmlFor="release-approver-position">Document Signatory Position/Designation</Label><Input id="release-approver-position" readOnly value={form.approverPosition} /></div></div>

        {config.data && !config.data.approvers?.length && <p className="text-sm text-amber-700 dark:text-amber-300">{config.data.approversReady ? "No active Release Letter approvers are configured. An HSE administrator can enable them in Approver Settings." : "Release Letter approver configuration needs database setup in this environment."}</p>}
        <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>No.</TableHead><TableHead>Full Name</TableHead><TableHead>IC Number</TableHead><TableHead>Position</TableHead><TableHead>Source / Actions</TableHead></TableRow></TableHeader><TableBody>{form.manpower.map((p, index) => <TableRow key={index}><TableCell>{index + 1}</TableCell><TableCell><Input aria-label={`Full Name ${index + 1}`} required maxLength={200} value={p.fullName} onChange={e => person(index, { fullName: e.target.value, sourceId: null })} /></TableCell><TableCell><Input aria-label={`IC Number ${index + 1}`} required maxLength={40} autoComplete="off" value={p.icNumber} onChange={e => person(index, { icNumber: e.target.value, sourceId: null })} /></TableCell><TableCell><Input aria-label={`Position ${index + 1}`} required maxLength={150} value={p.position} onChange={e => person(index, { position: e.target.value, sourceId: null })} /></TableCell><TableCell><div className="flex gap-1"><Button type="button" variant="outline" size="sm" onClick={() => { setPersonIndex(index); setPersonSearch(""); }}>Select manpower</Button><Button type="button" variant="ghost" size="icon" aria-label={`Remove personnel ${index + 1}`} disabled={form.manpower.length === 1} onClick={() => setForm(f => ({ ...f, manpower: f.manpower.filter((_, i) => i !== index) }))}><Trash2 className="h-4 w-4" /></Button></div><span className="text-xs text-muted-foreground">{p.sourceId ? "Manpower Database" : "Manual entry"}</span></TableCell></TableRow>)}</TableBody></Table></div>
        <Button type="button" variant="outline" disabled={form.manpower.length >= 250} onClick={() => setForm(f => ({ ...f, manpower: [...f.manpower, blankPerson()] }))}><Plus className="h-4 w-4 mr-2" />Add Manpower</Button>
      </fieldset><div className="flex flex-wrap gap-2">
        {editable && <Button type="submit" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin mr-2" />}Save Draft</Button>}
        {editable && <Button type="button" variant="outline" disabled={busy} onClick={previewForm}><Eye className="h-4 w-4 mr-2" />Preview PDF</Button>}
        {letter && <>
          {letter.status === "Draft" && canWrite && <Button type="button" variant="outline" disabled={busy} onClick={() => action(letter, "submit")}>Submit saved draft</Button>}
          {letter.status === "Pending Approval" && <Button type="button" aria-describedby="release-approval-reason" title={approvalReason ?? undefined} disabled={!!approvalReason} onClick={() => action(letter, "approve")}>Approve</Button>}
          {letter.status === "Approved" && canAdminister && <Button type="button" disabled={busy || config.data?.signatures?.ready === false} onClick={() => action(letter, "issue")}>Issue Letter</Button>}
          {["Pending Approval", "Approved"].includes(letter.status) && canWrite && (letter.status !== "Approved" || canAdminister) && <Button type="button" variant="outline" disabled={busy} onClick={() => action(letter, "return")}>Return to Draft</Button>}
          {letter.status === "Issued" && !letter.signatureAuthorizationRecordedAtIssue && canAdminister && <Button type="button" variant="outline" disabled={busy || !config.data?.revisionsReady || !!config.data?.revisionConverterError || config.data?.signatures?.ready === false} onClick={() => action(letter, "revise")}>Generate Signed Revision</Button>}
          {canWrite && !editable && <Button type="button" variant="outline" disabled={busy || (!letter.hasIssuedPdf && !letter.templateVersion && !config.data?.ready)} onClick={() => pdf(letter, "preview")}><Eye className="h-4 w-4 mr-2" />PDF Preview</Button>}
          {canWrite && letter.hasIssuedPdf && <><Button type="button" variant="outline" disabled={busy} onClick={() => pdf(letter, "download")}><Download className="h-4 w-4 mr-2" />Download PDF</Button><Button type="button" variant="outline" disabled={busy} onClick={() => pdf(letter, "print")}><Printer className="h-4 w-4 mr-2" />Print PDF</Button></>}
          {canAdminister && letter.status !== "Voided" && <Button type="button" variant="destructive" disabled={busy} onClick={() => action(letter, "void")}>Void</Button>}
        </>}
      </div></form>
      {letter?.hasIssuedPdf && <div className="space-y-2"><p className="text-sm">The original issued PDF is retained. Republishing does not add signatures to stored PDFs.</p>{!!letter.revisions?.length && <div><Label htmlFor="release-pdf-version">PDF version for preview, download and print</Label><select id="release-pdf-version" className="flex h-10 w-full rounded-md border bg-background px-3 text-sm" value={pdfRevision ?? "original"} onChange={e => setPdfRevision(e.target.value === "original" ? undefined : Number(e.target.value))}><option value="original">Original issued PDF</option>{letter.revisions.map(r => <option key={r.id} value={r.revision}>Signed revision {r.revision} — {new Date(r.created_at).toLocaleString()}</option>)}</select></div>}{canAdminister && !config.data?.revisionsReady && <p className="text-sm">Signed revisions require a database update. The original PDF remains available.</p>}{canAdminister && config.data?.revisionConverterError && <p role="status" className="text-sm">{config.data.revisionConverterError}</p>}</div>}
      {letter?.status === "Pending Approval" && approvalReason && <p id="release-approval-reason" role="status" className="text-sm text-muted-foreground">Approve disabled: {approvalReason}</p>}
      {letter?.void_reason && <p className="text-sm text-destructive">Void reason: {letter.void_reason}</p>}
      {letter && <section className="border-t pt-4 space-y-3"><h2 className="font-semibold">Audit History</h2>{letter.audit?.map(entry => <details key={entry.id} className="text-sm border rounded-md p-2"><summary className="cursor-pointer">{entry.event} · {entry.actor_name} (User ID: {entry.actor_id}) · {new Date(entry.created_at).toLocaleString()}</summary><pre className="text-xs whitespace-pre-wrap mt-2 overflow-x-auto">{JSON.stringify(entry.details, null, 2)}</pre></details>)}</section>}
    </DialogContent></Dialog>
    <Dialog open={personIndex != null && open} onOpenChange={value => { if (!value) { setPersonIndex(null); setPeople([]); } }}><DialogContent><DialogHeader><DialogTitle>Select from Manpower Database</DialogTitle><DialogDescription>Select a person to populate name, IC and position. The letter keeps a historical snapshot.</DialogDescription></DialogHeader><Input aria-label="Find manpower by name" placeholder="Search by name…" value={personSearch} onChange={e => setPersonSearch(e.target.value)} />{personLoading && <p className="text-sm">Loading manpower…</p>}{personError && <p role="alert" className="text-sm text-destructive">{personError}</p>}<div className="max-h-72 overflow-auto space-y-2">{people.map(p => <Button className="w-full justify-start h-auto py-3 whitespace-normal text-left" variant="outline" key={p.id} onClick={() => { if (personIndex != null) person(personIndex, { sourceId: p.id, fullName: p.fullName, icNumber: p.icNumber, position: p.position }); setPersonIndex(null); setPeople([]); }}>{p.fullName} · {p.position}</Button>)}{!personLoading && !personError && people.length === 0 && <p className="text-sm text-muted-foreground">No active manpower found. You can enter personnel manually.</p>}</div></DialogContent></Dialog>
    <Dialog open={deleteTarget != null} onOpenChange={value => { if (!value && !busy) setDeleteTarget(null); }}><DialogContent><DialogHeader><DialogTitle>Delete Release Letter</DialogTitle><DialogDescription><span className="block font-semibold mb-2">{deleteTarget?.reference ?? `Draft #${deleteTarget?.id}`}</span>Are you sure you want to delete this Release Letter?</DialogDescription></DialogHeader><div className="flex gap-2 justify-end"><Button variant="outline" disabled={busy} onClick={() => setDeleteTarget(null)}>Cancel</Button><Button variant="destructive" disabled={busy || !canDelete} onClick={remove}>{busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Confirm Delete</Button></div></DialogContent></Dialog>
    <Dialog open={confirm != null} onOpenChange={value => { if (!value && !busy) setConfirm(null); }}><DialogContent><DialogHeader><DialogTitle>{confirm?.action === "revise" ? "Generate Signed Revision" : confirm?.action === "return" ? "Return to Draft" : `${confirm?.action?.[0].toUpperCase()}${confirm?.action?.slice(1)} Letter`}</DialogTitle><DialogDescription>{confirm?.action === "approve" && confirm.letter.approval?.superAdminOverride ? "You are approving this Release Letter using Super Admin authority. This approval will generate the Release Letter using the selected document signatory. The audit history will record that the approval was performed by Super Admin." : confirm?.action === "revise" ? "Create a separately retained signed revision using the saved signatory details and original issued PDF. The original reference, dates, manpower and approval history will remain unchanged." : confirm?.action === "issue" ? "Issuance retains the entered reference or allocates an automatic number, and locks this letter permanently. The approved template and personnel snapshot will be preserved." : confirm?.action === "submit" ? "The saved version will be submitted. Save any editor changes before continuing." : confirm?.action === "void" ? "This preserves the letter, reference number and audit history. The number will never be reused." : "Confirm this change to the saved letter."}</DialogDescription></DialogHeader>{superAdminApproval && <div className="space-y-3"><div><Label htmlFor="approval-document-signatory">Document Signatory</Label><select id="approval-document-signatory" className="flex h-10 w-full rounded-md border bg-background px-3 text-sm" value={documentSignatoryId ?? ""} onChange={event => setDocumentSignatoryId(event.target.value ? Number(event.target.value) : null)} disabled={busy}><option value="">Select an authorized signatory</option>{signatoryChoices.map(a => <option key={a.id} value={a.id}>{a.name} — {a.position}</option>)}</select>{chosenSignatory && <p className="text-sm mt-1">{chosenSignatory.name}<br />{chosenSignatory.position}</p>}</div><p className="text-sm"><span className="font-medium">Approved By:</span> {user?.firstName} {user?.lastName} · Super Admin</p></div>}{signatureConsentRequired && <div className="space-y-3"><p className="text-sm">Apply the handwritten signature of {confirm?.letter.document.approverName} to this approved letter. The authorization reference and your confirmation will be recorded in Audit History.</p><div><Label htmlFor="signature-authorization-reference">Documented signatory authorization reference</Label><Input id="signature-authorization-reference" maxLength={500} value={authorizationReference} onChange={e => setAuthorizationReference(e.target.value)} placeholder="Reference to signed consent or written delegation" /></div><label className="flex gap-2 text-sm"><input type="checkbox" checked={signatureConfirmed} onChange={e => setSignatureConfirmed(e.target.checked)} />I have verified documented permission from this signatory to apply their signature to this approved letter.</label></div>}{(["return", "void", "revise"].includes(confirm?.action ?? "") || (confirm?.action === "approve" && confirm.letter.approval?.superAdminOverride)) && <div><Label htmlFor="release-reason">{confirm?.action === "approve" ? "Reason / remarks (optional)" : "Reason"}</Label><Input id="release-reason" maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} /></div>}<div className="flex gap-2 justify-end"><Button variant="outline" disabled={busy} onClick={() => setConfirm(null)}>Cancel</Button><Button disabled={busy || (superAdminApproval && !chosenSignatory) || (signatureConsentRequired && (!signatureConfirmed || authorizationReference.trim().length < 3)) || (["return", "void", "revise"].includes(confirm?.action ?? "") && reason.trim().length < (confirm?.action === "revise" ? 3 : 1))} onClick={transition}>Confirm</Button></div></DialogContent></Dialog>
    <Dialog open={!!pdfUrl} onOpenChange={value => { if (!value) setPdfUrl(null); }}><DialogContent className="max-w-5xl"><DialogHeader><DialogTitle>Release Letter PDF Preview</DialogTitle><DialogDescription>Draft previews show current form details. Unissued previews are watermarked. Issued and voided documents retain their official reference.</DialogDescription></DialogHeader>{pdfUrl && <iframe title="Release Letter PDF" src={pdfUrl} className="w-full h-[75vh] rounded border" />}</DialogContent></Dialog>
  </div>;
}

function ReleaseApproverSettings() {
  const qc = useQueryClient(); const { toast } = useToast();
  const settings = useQuery({ queryKey: ["release-approver-settings"], queryFn: getReleaseApprovers, refetchInterval: 5000 });
  const update = async (value: ReleaseApprover) => {
    try {
      const result = await updateReleaseApprover(value);
      qc.setQueryData(["release-approver-settings"], result);
      await qc.invalidateQueries({ queryKey: ["release-config"] });
      toast({ title: "Approver settings saved" });
    } catch (error) { toast({ title: "Approver settings", description: error instanceof Error ? error.message : "Save failed", variant: "destructive" }); throw error; }
  };
  if (settings.isLoading) return <p>Loading approvers…</p>;
  if (settings.isError) return <p role="alert" className="text-destructive">{settings.error.message}</p>;
  return <div className="space-y-4">{settings.data?.map(value => <ReleaseApproverEditor key={`${value.id}-${value.version}`} value={value} update={update} linked={async (rows) => { qc.setQueryData(["release-approver-settings"],rows); await qc.invalidateQueries({ queryKey: ["release-config"] }); }} />)}</div>;
}
function ReleaseApproverEditor({ value, update, linked }: { value: ReleaseApprover; update: (value: ReleaseApprover) => Promise<void>; linked: (rows: ReleaseApprover[]) => Promise<void> }) {
  const { user } = useAuth(); const { toast } = useToast();
  const [edited, setEdited] = useState(value); const [saving, setSaving] = useState(false);
  const [linkOpen,setLinkOpen] = useState(false); const [invitation,setInvitation] = useState("");
  const [confirmation,setConfirmation] = useState<{ action: "self" | "unlink" | "confirm"; name: string; expectedUserId?: number; requestId?: string } | null>(null);
  const perform = async (fn: () => Promise<void>) => {
    setSaving(true);
    try { await fn(); } catch(error) { toast({ title: "Approver account", description: error instanceof Error ? error.message : "Request failed", variant: "destructive" }); }
    finally { setSaving(false); }
  };
  return <div className="border rounded-lg p-4 space-y-3">
    <form onSubmit={async event => { event.preventDefault(); await perform(() => update(edited)); }}>
      <fieldset disabled={saving} className="space-y-3">
        <div><Label htmlFor={`approver-settings-name-${value.id}`}>Approver Name</Label><Input id={`approver-settings-name-${value.id}`} required maxLength={200} value={edited.name} onChange={e => setEdited(v => ({ ...v,name: e.target.value }))} /></div>
        <div><Label htmlFor={`approver-settings-position-${value.id}`}>Position</Label><Input id={`approver-settings-position-${value.id}`} required maxLength={150} value={edited.position} onChange={e => setEdited(v => ({ ...v,position: e.target.value }))} /></div>
        <dl className="text-sm space-y-1"><div><dt className="inline font-medium">Linked Portal Account: </dt><dd className="inline">{value.linkedAccount?.name ?? (value.userId ? "Account unavailable" : "Not Linked")}</dd></div>
          <div><dt className="inline font-medium">Portal User ID: </dt><dd className="inline">{value.userId ?? "—"}</dd></div>
          <div><dt className="inline font-medium">Status: </dt><dd className="inline">{value.active ? "Active" : "Inactive"}{value.linkedAccount ? ` · Account ${value.linkedAccount.status}` : ""}</dd></div>
          <div><dt className="inline font-medium">Link Status: </dt><dd className="inline">{value.userId == null ? "Not Linked" : value.linkedAccount?.portal_linked ? "Linked" : "Portal verification required"}</dd></div></dl>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edited.active} onChange={e => setEdited(v => ({ ...v,active: e.target.checked }))} />Available for selection</label>
        <Button type="submit">Save approver</Button>
      </fieldset>
    </form>
    <div className="flex gap-2 flex-wrap">
      {value.userId == null ? <Button variant="outline" disabled={saving || !value.active} onClick={() => setLinkOpen(true)}>Link Account</Button> : <Button variant="outline" disabled={saving} onClick={() => setConfirmation({ action: "unlink",name: value.linkedAccount?.name ?? "this account" })}>Unlink Account</Button>}
      {value.pendingClaims?.map(claim => <Button key={claim.requestId} variant="outline" disabled={saving} onClick={() => setConfirmation({ action: "confirm",name: claim.name,requestId: claim.requestId })}>Review {claim.name} (ID {claim.userId})</Button>)}
    </div>
    <Dialog open={linkOpen} onOpenChange={setLinkOpen}><DialogContent><DialogHeader><DialogTitle>Link Account</DialogTitle><DialogDescription>Select how to link {value.name}. Use your current account only if this approver represents you. For another person, create an invitation for them to open after normal LOS sign-in, then review their authenticated account here.</DialogDescription></DialogHeader>
      <Button disabled={saving || !user} onClick={() => { setLinkOpen(false); setConfirmation({ action: "self",name: `${user?.firstName} ${user?.lastName}`,expectedUserId: user?.id }); }}>Link My Current Account</Button>
      <Button variant="outline" disabled={saving} onClick={() => perform(async () => { const result=await inviteReleaseAccount(value); const url=new URL(window.location.pathname,window.location.origin); url.searchParams.set("accountLink",result.token); setInvitation(url.href); })}>Create Approver Sign-in Link</Button>
      {invitation && <div><Label htmlFor={`invitation-${value.id}`}>Send this link to the authorized approver (expires in 30 minutes)</Label><Input id={`invitation-${value.id}`} readOnly value={invitation} onFocus={e => e.currentTarget.select()} /><p className="text-sm">After they confirm their account, return here and review it to complete linking.</p></div>}
    </DialogContent></Dialog>
    <Dialog open={confirmation !== null} onOpenChange={open => { if (!open && !saving) setConfirmation(null); }}><DialogContent><DialogHeader><DialogTitle>{confirmation?.action === "unlink" ? "Unlink Account" : "Confirm Account Link"}</DialogTitle><DialogDescription>{confirmation?.action === "unlink" ? `Unlink ${confirmation.name} from approver ${value.name}?` : `Link ${confirmation?.name} to approver ${value.name}?`}</DialogDescription></DialogHeader><div className="flex gap-2 justify-end"><Button variant="outline" disabled={saving} onClick={() => setConfirmation(null)}>Cancel</Button><Button disabled={saving} onClick={() => perform(async () => { if (!confirmation) return; const rows=await linkReleaseAccount(value.id,{ action: confirmation.action,version: value.version,expectedUserId: confirmation.expectedUserId,requestId: confirmation.requestId }); setConfirmation(null); await linked(rows); toast({ title: "Approver account updated" }); })}>Confirm</Button></div></DialogContent></Dialog>
  </div>;
}

function AccountLinkInvitation() {
  const { user } = useAuth(); const { toast } = useToast();
  const [token,setToken] = useState(() => new URLSearchParams(window.location.search).get("accountLink") ?? new URLSearchParams(sessionStorage.getItem("hse-account-link-return")?.split("?")[1] ?? "").get("accountLink"));
  const [busy,setBusy] = useState(false);
  const invitation=useQuery({ queryKey: ["release-account-invitation",token,user?.id],queryFn: () => getAccountInvitation(token!),enabled: !!token && !!user,retry: false });
  const close=() => { setToken(null); sessionStorage.removeItem("hse-account-link-return"); const url=new URL(window.location.href); url.searchParams.delete("accountLink"); window.history.replaceState(null,"",url); };
  return <Dialog open={!!token} onOpenChange={open => { if (!open && !busy) close(); }}><DialogContent><DialogHeader><DialogTitle>Confirm Portal Account</DialogTitle><DialogDescription>{invitation.data ? `Link ${invitation.data.userName} to approver ${invitation.data.approverName}? An HSE administrator must review and confirm this account before the link becomes active.` : "Checking the invitation using your authenticated account…"}</DialogDescription></DialogHeader>
    {invitation.isError && <p role="alert" className="text-destructive">{invitation.error.message}</p>}
    <Button disabled={busy || !invitation.data || invitation.isError} onClick={async () => { setBusy(true); try { const result=await claimAccountInvitation(token!,invitation.data!.userId); toast({ title: "Account confirmed",description: `${result.userName}: ask the HSE administrator to complete the link in Approver Settings.` }); close(); } catch(error) { toast({ title: "Account link",description: error instanceof Error ? error.message : "Request failed",variant: "destructive" }); } finally { setBusy(false); } }}>Confirm My Account</Button>
  </DialogContent></Dialog>;
}
