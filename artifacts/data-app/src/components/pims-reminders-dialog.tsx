import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  getPimsReminderHistory, getPimsReminders, savePimsRecipient, setPimsReminderPreference,
  type PimsHistoryStatus, type PimsRecipient,
} from "@/lib/hse-api";
import { displayDate } from "@/lib/manpower-validity";

const blankRecipient = { name: "", phone: "", wantsWhatsApp: true, optedIn: false };
const queryKey = ["pims-reminders"];

export function PimsRemindersDialog() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline">PIMS reminders</Button></DialogTrigger>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>PIMS WhatsApp reminders</DialogTitle>
          <DialogDescription>Scheduled milestones are 30, 14 and 7 days before expiry, and on the expiry date.</DialogDescription>
        </DialogHeader>
        {open && <PimsReminderSettings />}
      </DialogContent>
    </Dialog>
  );
}

function PimsReminderSettings() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [recipient, setRecipient] = useState<Omit<PimsRecipient, "id">>(blankRecipient);
  const [editingId, setEditingId] = useState<number>();
  const [status, setStatus] = useState<PimsHistoryStatus>("pending");
  const [page, setPage] = useState(1);
  const settings = useQuery({ queryKey, queryFn: getPimsReminders });
  const history = useQuery({
    queryKey: [...queryKey, "history", status, page],
    queryFn: () => getPimsReminderHistory(status, page),
    refetchInterval: 60_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const reportError = (error: Error) => toast({
    title: "Could not save changes", description: error.message, variant: "destructive",
  });
  const preference = useMutation({ mutationFn: setPimsReminderPreference, onSuccess: refresh, onError: reportError });
  const save = useMutation({
    mutationFn: () => savePimsRecipient(recipient, editingId),
    onSuccess: () => {
      setEditingId(undefined);
      setRecipient(blankRecipient);
      setPage(1);
      return refresh();
    },
    onError: reportError,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate();
  }

  if (settings.isPending) return <p role="status">Loading reminder settings…</p>;
  if (settings.isError) return <p role="alert">{settings.error.message}</p>;

  return (
    <>
      <div className="space-y-2">
        <p className="text-sm">WhatsApp Cloud API <strong>{settings.data.configured ? "Configured" : "Not Configured"}</strong></p>
        <p className="text-sm text-muted-foreground">Automatic sending is disabled.</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={settings.data.enabled} disabled={preference.isPending}
            onChange={event => {
              setPage(1);
              preference.mutate(event.target.checked);
            }} />
          Enable WhatsApp reminder preference
        </label>
      </div>
      <section className="space-y-3 border-t pt-3">
        <h3 className="font-medium">Recipients</h3>
        {settings.data.recipients.length > 0 && (
          <ul className="divide-y">
            {settings.data.recipients.map(row => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <p className="font-medium">{row.name}</p>
                  <p className="text-muted-foreground">{row.phone} · {row.wantsWhatsApp ? "WhatsApp preferred" : "Reminders off"} · {row.optedIn ? "Opted in" : "Consent missing"}</p>
                </div>
                <Button type="button" variant="outline" size="sm" disabled={save.isPending}
                  aria-label={`Edit recipient ${row.name}`}
                  onClick={() => {
                    setRecipient(row);
                    setEditingId(row.id);
                  }}>Edit</Button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={submit} className="space-y-3">
          <fieldset disabled={save.isPending} className="space-y-3">
            <legend className="text-sm font-medium">{editingId ? "Edit recipient" : "Add recipient"}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="pims-recipient-name">Name</Label>
                <Input id="pims-recipient-name" required maxLength={150} value={recipient.name}
                  onChange={event => setRecipient({ ...recipient, name: event.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pims-recipient-phone">Malaysian phone number</Label>
                <Input id="pims-recipient-phone" type="tel" required maxLength={32} placeholder="+60123456789" value={recipient.phone}
                  onChange={event => setRecipient({ ...recipient, phone: event.target.value, optedIn: false })} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={recipient.wantsWhatsApp}
                onChange={event => setRecipient({ ...recipient, wantsWhatsApp: event.target.checked })} />
              Receive PIMS reminders via WhatsApp
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={recipient.optedIn}
                onChange={event => setRecipient({ ...recipient, optedIn: event.target.checked })} />
              Recipient has opted in to receive these messages at this number
            </label>
            <div className="flex gap-2">
              <Button type="submit" size="sm">Save recipient</Button>
              {editingId && <Button type="button" size="sm" variant="outline" onClick={() => {
                setEditingId(undefined);
                setRecipient(blankRecipient);
              }}>Cancel edit</Button>}
            </div>
          </fieldset>
        </form>
      </section>
      <section className="space-y-3 border-t pt-3">
        <h3 className="font-medium">Notification history</h3>
        <div className="flex flex-wrap gap-2">
          {(["pending", "successful", "failed"] as const).map(filter => (
            <Button key={filter} type="button" size="sm" className="capitalize"
              variant={status === filter ? "default" : "outline"} aria-pressed={status === filter}
              onClick={() => {
                setStatus(filter);
                setPage(1);
              }}>{filter}</Button>
          ))}
        </div>
        {status === "pending" && <p className="text-sm text-muted-foreground">
          Preview of eligible reminders scheduled in the next 30 days, including today.
        </p>}
        {history.isPending && <p role="status">Loading reminders…</p>}
        {history.isError && <p role="alert">{history.error.message}</p>}
        {history.data && (
          <>
            <Table className="text-sm">
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>PIMS expiry</TableHead>
                  <TableHead>Recipient</TableHead>
                  <TableHead>Days remaining at reminder</TableHead>
                  <TableHead>{status === "pending" ? "Scheduled" : "Updated"}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.data.entries.length === 0 && <TableRow><TableCell colSpan={5}>No {status} reminders.</TableCell></TableRow>}
                {history.data.entries.map((entry, index) => (
                  <TableRow key={index}>
                    <TableCell>{entry.employeeName}</TableCell>
                    <TableCell>{displayDate(entry.expiryDate)}</TableCell>
                    <TableCell>{entry.recipientName}</TableCell>
                    <TableCell>{entry.remainingDays}</TableCell>
                    <TableCell>{entry.updatedAt
                      ? new Date(entry.updatedAt).toLocaleDateString("en-GB", { timeZone: "Asia/Kuala_Lumpur" })
                      : displayDate(entry.scheduledDate)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {(page > 1 || history.data.hasMore) && (
              <div className="flex items-center justify-end gap-2 text-sm">
                <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
                <span>Page {page}</span>
                <Button size="sm" variant="outline" disabled={!history.data.hasMore} onClick={() => setPage(page + 1)}>Next</Button>
              </div>
            )}
          </>
        )}
      </section>
    </>
  );
}
