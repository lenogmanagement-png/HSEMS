import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  ppeQrRequest,
  type QrConfig,
  type QrRequest,
  type QrRequestDetail,
} from "@/lib/ppe-qr-api";

export function PpeQrManagement() {
  const qc = useQueryClient(),
    { toast } = useToast();
  const config = useQuery({
    queryKey: ["ppe-qr-config"],
    queryFn: () => ppeQrRequest<QrConfig>("/hse/ppe/qr/config"),
  });
  const requests = useQuery({
    queryKey: ["ppe-qr-requests"],
    queryFn: () => ppeQrRequest<QrRequest[]>("/hse/ppe/qr/requests"),
    refetchInterval: 15000,
  });
  const [qr, setQr] = useState("");
  const [selected, setSelected] = useState<QrRequest | null>(null);
  const [action, setAction] = useState<"confirm" | "reject" | "cancel">(
    "confirm",
  );
  const [reason, setReason] = useState("");
  const [handover, setHandover] = useState(false);
  const [detail, setDetail] = useState<QrRequestDetail | null>(null);
  const lock = useRef(false);
  const failure = (err: unknown) =>
    toast({
      title: "PPE QR action failed",
      description: err instanceof Error ? err.message : String(err),
      variant: "destructive",
    });
  const change = useMutation({
    mutationFn: ({
      path,
      method,
      body,
    }: {
      path: string;
      method: string;
      body?: unknown;
    }) => ppeQrRequest(path, method, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ppe-qr-config"] }),
    onError: failure,
  });
  const decision = useMutation({
    mutationFn: () =>
      ppeQrRequest(`/hse/ppe/qr/requests/${selected!.id}/decision`, "POST", {
        action,
        reason,
        handoverConfirmed: handover,
      }),
    onSuccess: async () => {
      await Promise.all(
        [
          "ppe-qr-requests",
          "hse-ppe-stock",
          "hse-ppe-issuance",
          "hse-ppe-verification",
          "hse-dashboard",
        ].map((key) => qc.invalidateQueries({ queryKey: [key] })),
      );
      setSelected(null);
      setDetail(null);
      toast({
        title:
          action === "confirm" ? "PPE handover confirmed" : "Request updated",
      });
    },
    onError: failure,
    onSettled: () => {
      lock.current = false;
    },
  });
  const showQr = async () => {
    try {
      if (config.data?.url)
        setQr(
          await QRCode.toDataURL(config.data.url, {
            width: 600,
            margin: 3,
            errorCorrectionLevel: "M",
          }),
        );
    } catch (err) {
      failure(err);
    }
  };
  const downloadQr = async () => {
    try {
      if (!config.data?.url) return;
      const image = await QRCode.toDataURL(config.data.url, {
        width: 1200,
        margin: 3,
        errorCorrectionLevel: "M",
      });
      const a = document.createElement("a");
      a.href = image;
      a.download = "lenog-ppe-collection-qr.png";
      a.click();
    } catch (err) {
      failure(err);
    }
  };
  const review = async (
    row: QrRequest,
    next: "confirm" | "reject" | "cancel",
  ) => {
    setSelected(row);
    setAction(next);
    setReason("");
    setHandover(false);
    setDetail(null);
    try {
      setDetail(
        await ppeQrRequest<QrRequestDetail>(`/hse/ppe/qr/requests/${row.id}`),
      );
    } catch (err) {
      failure(err);
    }
  };
  return (
    <section className="space-y-4" aria-label="PPE QR Collection">
      <div className="rounded-lg border bg-card p-4 space-y-3">
        <h2 className="font-semibold">QR Code Management</h2>
        <p className="text-sm text-muted-foreground">
          One public collection form. Requests remain pending until HSE confirms
          physical handover.
        </p>
        {!!config.data?.configurationIssues?.length && (
          <div
            role="status"
            className="rounded-md border p-3 text-sm space-y-1"
          >
            <p className="font-medium">QR setup required</p>
            {config.data.configurationIssues.map((issue) => (
              <p key={issue}>{issue}</p>
            ))}
          </div>
        )}
        {config.error && <p role="alert">{config.error.message}</p>}
        <p className="text-sm">
          QR status:{" "}
          <strong>{config.data?.active ? "Active" : "Inactive"}</strong>
          {config.data?.verifiedAt
            ? ` · URL verified ${new Date(config.data.verifiedAt).toLocaleString()}`
            : ""}
        </p>
        <div className="flex gap-2 flex-wrap">
          <Button
            disabled={change.isPending}
            onClick={() =>
              change.mutate({
                path: "/hse/ppe/qr/config/generate",
                method: "POST",
              })
            }
          >
            Generate QR Code
          </Button>
          <Button
            variant="outline"
            disabled={!config.data?.url}
            onClick={() => void showQr()}
          >
            View QR Code
          </Button>
          <Button
            variant="outline"
            disabled={!config.data?.url}
            onClick={() => void downloadQr()}
          >
            Download QR Code
          </Button>
          <Button
            variant="outline"
            disabled={!config.data?.url}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(config.data!.url!);
                toast({ title: "QR link copied" });
              } catch (err) {
                failure(err);
              }
            }}
          >
            Copy QR Link
          </Button>
          {config.data?.exists && (
            <Button
              variant="outline"
              disabled={change.isPending}
              onClick={() =>
                change.mutate({
                  path: "/hse/ppe/qr/config",
                  method: "PATCH",
                  body: { active: !config.data!.active },
                })
              }
            >
              {config.data.active ? "Deactivate QR" : "Activate QR"}
            </Button>
          )}
        </div>
        {config.data?.url && (
          <p className="text-xs break-all">{config.data.url}</p>
        )}
      </div>
      <div className="rounded-lg border bg-card p-4 space-y-3">
        <div className="flex gap-3 items-center">
          <h2 className="font-semibold">QR PPE Requests</h2>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void requests.refetch()}
          >
            Refresh Requests
          </Button>
          <Button asChild variant="outline" size="sm">
            <a href="/api/hse/ppe/qr/export" download>
              Export Issued Records
            </a>
          </Button>
        </div>
        {requests.error && <p role="alert">{requests.error.message}</p>}
        <p className="text-xs text-muted-foreground">
          Showing the latest 500 requests. Export includes all issued requests
          and excludes NRIC/passport and phone numbers. Pending requests do not
          reserve stock.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                {[
                  "Reference No.",
                  "Worker Name",
                  "Contract",
                  "PPE Items / Quantities",
                  "Request Date",
                  "Status",
                  "Actions",
                ].map((h) => (
                  <th key={h} className="text-left p-2">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {requests.data?.map((r) => (
                <tr key={r.id} className="border-t">
                  <td className="p-2">{r.reference}</td>
                  <td className="p-2">{r.worker_name}</td>
                  <td className="p-2">{r.contract_label}</td>
                  <td className="p-2">
                    {r.lines
                      .map((l) => `${l.name} × ${l.quantity} ${l.unit}`)
                      .join("; ")}
                  </td>
                  <td className="p-2">
                    {new Date(r.created_at).toLocaleString()}
                  </td>
                  <td className="p-2 capitalize">{r.status}</td>
                  <td className="p-2">
                    <div className="flex gap-1 flex-wrap">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void review(r, "confirm")}
                      >
                        {r.status === "pending"
                          ? "Confirm Handover"
                          : "View History"}
                      </Button>
                      {r.status === "pending" && (
                        <>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void review(r, "confirm")}
                          >
                            View Request Details
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void review(r, "reject")}
                          >
                            Reject
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void review(r, "cancel")}
                          >
                            Cancel Request
                          </Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!requests.isLoading && !requests.data?.length && (
            <p className="py-4 text-muted-foreground">
              No QR collection requests yet.
            </p>
          )}
        </div>
      </div>
      <Dialog open={!!qr} onOpenChange={() => setQr("")}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>LENOG PPE Collection QR</DialogTitle>
            <DialogDescription>
              Scan on a mobile phone to request PPE.
            </DialogDescription>
          </DialogHeader>
          {qr && (
            <img
              src={qr}
              alt="LENOG PPE collection QR code"
              className="mx-auto w-full max-w-sm"
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open && !decision.isPending) {
            setSelected(null);
            setDetail(null);
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {selected?.status !== "pending"
                ? "PPE Issuance History"
                : action === "confirm"
                  ? "Confirm PPE Handover"
                  : action === "reject"
                    ? "Reject PPE Request"
                    : "Cancel PPE Request"}
            </DialogTitle>
            <DialogDescription>{selected?.reference}</DialogDescription>
          </DialogHeader>
          {selected && (
            <div className="space-y-3 text-sm">
              <p>Worker: {selected.worker_name}</p>
              <p>Contract: {selected.contract_label}</p>
              <p>
                Worker match:{" "}
                {selected.manpower_id || selected.manpower_database_id
                  ? "Linked to an existing manpower record"
                  : "Submitted details retained; no master profile created"}
              </p>
              <p>
                NRIC / Passport: {detail?.identification || "Loading…"} · Phone:{" "}
                {detail?.phone || "Loading…"}
              </p>
              <ul>
                {selected.lines.map((l, i) => (
                  <li key={i}>
                    {l.name} — {l.quantity} {l.unit}
                  </li>
                ))}
              </ul>
              {selected.confirmed_by_name && (
                <p>
                  Decision by {selected.confirmed_by_name} ·{" "}
                  {selected.confirmed_at &&
                    new Date(selected.confirmed_at).toLocaleString()}
                </p>
              )}
              {selected.decision_reason && (
                <p>Reason: {selected.decision_reason}</p>
              )}
              {selected.status === "pending" &&
                (action === "confirm" ? (
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={handover}
                      disabled={decision.isPending}
                      onChange={(e) => setHandover(e.target.checked)}
                    />
                    I have physically handed over all listed PPE and verified
                    the worker and contract.
                  </label>
                ) : (
                  <label>
                    Reason
                    <Input
                      value={reason}
                      maxLength={500}
                      disabled={decision.isPending}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                ))}
              <h3 className="font-semibold">Issuance Audit Trail</h3>
              {detail?.events.map((e, i) => (
                <p key={i} className="text-xs">
                  {e.action} · {e.actor_name || "Worker submission"} ·{" "}
                  {new Date(e.created_at).toLocaleString()}
                  {e.detail ? ` · ${e.detail}` : ""}
                </p>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={decision.isPending}
              onClick={() => setSelected(null)}
            >
              Close
            </Button>
            {selected?.status === "pending" && (
              <Button
                disabled={
                  decision.isPending ||
                  !detail ||
                  (action === "confirm" ? !handover : !reason.trim())
                }
                onClick={() => {
                  if (!lock.current) {
                    lock.current = true;
                    decision.mutate();
                  }
                }}
              >
                {action === "confirm"
                  ? "Confirm Physical Handover"
                  : action === "reject"
                    ? "Reject Request"
                    : "Confirm Cancellation"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
