import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ppeQrRequest, type CollectionMeta } from "@/lib/ppe-qr-api";

export default function PpeCollection({
  params,
}: {
  params?: { token: string };
} = {}) {
  const token = params?.token;
  const path = token
    ? `/public/ppe-collection/${encodeURIComponent(token)}`
    : "/public/ppe-collection";
  const meta = useQuery({
    queryKey: ["public-ppe-collection", token],
    queryFn: () => ppeQrRequest<CollectionMeta>(path),
    retry: false,
  });
  const [step, setStep] = useState(1);
  const [worker, setWorker] = useState({
    fullName: "",
    identification: "",
    phone: "",
    contractKey: "",
  });
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [website, setWebsite] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false),
    submissionId = useRef(crypto.randomUUID());
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{
    reference: string;
    status: string;
  } | null>(null);
  const data = meta.data;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(false);
    if (!data) return;
    // A local delay avoids relying on a worker's phone clock being accurate.
    const timer = setTimeout(() => setReady(true), 1600);
    return () => clearTimeout(timer);
  }, [data?.challenge]);
  const selected =
    data?.items.filter((i) => Number(quantities[i.key]) > 0) || [];
  const validItems =
    selected.length > 0 &&
    Object.entries(quantities).every(([key, value]) => {
      if (value === "" || value === "0") return true;
      const item = data?.items.find((i) => i.key === key),
        quantity = Number(value);
      return (
        !!item &&
        Number.isInteger(quantity) &&
        quantity > 0 &&
        quantity <= Math.min(1000, item.available)
      );
    });
  const submit = async () => {
    if (lock.current || !data || !confirmed || !validItems) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await ppeQrRequest<{ reference: string; status: string }>(
        `${path}/requests`,
        "POST",
        {
          ...worker,
          submissionId: submissionId.current,
          challenge: data.challenge,
          website,
          confirmed: true,
          lines: selected.map((i) => ({
            itemKey: i.key,
            quantity: Number(quantities[i.key]),
          })),
        },
      );
      setReceipt(result);
      setWorker({
        fullName: "",
        identification: "",
        phone: "",
        contractKey: "",
      });
      setQuantities({});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <main className="min-h-screen bg-background px-4 py-8 text-foreground">
      <div className="mx-auto max-w-xl space-y-5 rounded-xl border bg-card p-5 shadow-sm">
        <header>
          <p className="text-sm font-semibold text-primary">LENOG HSE MS</p>
          <h1 className="text-2xl font-bold">LENOG PPE COLLECTION FORM</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Request PPE here, then show your reference to HSE. Stock is issued
            after physical handover is confirmed.
          </p>
        </header>
        {meta.isLoading && <p>Loading PPE collection…</p>}
        {meta.error && <p role="alert">{meta.error.message}</p>}
        {receipt ? (
          <section
            aria-label="Collection request submitted"
            className="space-y-3"
          >
            <h2 className="font-semibold">
              {receipt.status === "pending"
                ? "Pending Collection"
                : "Collection request recorded"}
            </h2>
            <p>
              Your reference: <strong>{receipt.reference}</strong>
            </p>
            <p>
              Show this reference to HSE / the storekeeper. Submission does not
              deduct stock or reserve PPE.
            </p>
            <p className="text-sm text-muted-foreground">
              You may save a screenshot of this reference.
            </p>
          </section>
        ) : (
          data && (
            <>
              <p className="text-sm font-medium">
                Step {step} of 3 ·{" "}
                {step === 1
                  ? "Worker registration"
                  : step === 2
                    ? "Select PPE"
                    : "Review collection"}
              </p>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              {step === 1 && (
                <form
                  className="space-y-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setError("");
                    setStep(2);
                  }}
                >
                  <div>
                    <Label htmlFor="ppe-worker-name">Full Name</Label>
                    <Input
                      id="ppe-worker-name"
                      required
                      minLength={2}
                      maxLength={150}
                      autoComplete="name"
                      value={worker.fullName}
                      onChange={(e) =>
                        setWorker({ ...worker, fullName: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="ppe-worker-identity">
                      NRIC / Passport Number
                    </Label>
                    <Input
                      id="ppe-worker-identity"
                      required
                      minLength={5}
                      maxLength={30}
                      autoComplete="off"
                      pattern="[A-Za-z0-9 -]+"
                      value={worker.identification}
                      onChange={(e) =>
                        setWorker({ ...worker, identification: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="ppe-worker-phone">Phone Number</Label>
                    <Input
                      id="ppe-worker-phone"
                      type="tel"
                      required
                      minLength={7}
                      maxLength={25}
                      autoComplete="tel"
                      value={worker.phone}
                      onChange={(e) =>
                        setWorker({ ...worker, phone: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="ppe-worker-contract">
                      Contract Attached To
                    </Label>
                    <select
                      id="ppe-worker-contract"
                      required
                      className="h-11 w-full rounded-md border bg-card px-2 text-sm"
                      value={worker.contractKey}
                      onChange={(e) =>
                        setWorker({ ...worker, contractKey: e.target.value })
                      }
                    >
                      <option value="">Select your contract</option>
                      {data.contracts.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    {!data.contracts.length && (
                      <p>No contracts are currently available. Contact HSE.</p>
                    )}
                  </div>
                  <div className="hidden" aria-hidden="true">
                    <label>
                      Website
                      <input
                        tabIndex={-1}
                        autoComplete="off"
                        value={website}
                        onChange={(e) => setWebsite(e.target.value)}
                      />
                    </label>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Your details are used to record PPE handover and match
                    existing HSE records. No manpower profile is created or
                    changed by this form.
                  </p>
                  <Button
                    type="submit"
                    className="w-full"
                    disabled={!data.contracts.length}
                  >
                    Next: Select PPE
                  </Button>
                </form>
              )}
              {step === 2 && (
                <section className="space-y-4" aria-label="PPE selection">
                  <p className="text-sm">
                    Enter quantities only for items you are collecting.
                    Availability is checked again at handover.
                  </p>
                  {data.items.map((item) => (
                    <div
                      key={item.key}
                      className="rounded-lg border p-3 space-y-2"
                    >
                      <h2 className="font-semibold">{item.name}</h2>
                      <p className="text-sm">
                        Unit: {item.unit} · Available Quantity:{" "}
                        {item.available === 0 ? "Out of Stock" : item.available}
                      </p>
                      <Label htmlFor={`collect-${item.key}`}>
                        Quantity to Collect — {item.name}
                      </Label>
                      <Input
                        id={`collect-${item.key}`}
                        type="number"
                        inputMode="numeric"
                        min="1"
                        max={Math.min(1000, item.available)}
                        step="1"
                        placeholder="Leave blank if not collecting"
                        disabled={!item.available}
                        value={quantities[item.key] || ""}
                        onChange={(e) =>
                          setQuantities({
                            ...quantities,
                            [item.key]: e.target.value,
                          })
                        }
                      />
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={() => setStep(1)}>
                      Back
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => void meta.refetch()}
                    >
                      Refresh availability
                    </Button>
                    <Button
                      disabled={!validItems}
                      onClick={() => {
                        setError("");
                        setConfirmed(false);
                        setStep(3);
                      }}
                    >
                      Next: Review
                    </Button>
                  </div>
                </section>
              )}
              {step === 3 && (
                <section className="space-y-4" aria-label="Collection summary">
                  <h2 className="font-semibold">Review your collection</h2>
                  <p>Worker Name: {worker.fullName}</p>
                  <p>
                    Contract:{" "}
                    {
                      data.contracts.find((c) => c.key === worker.contractKey)
                        ?.label
                    }
                  </p>
                  <p>Collection Date: {data.collectionDate}</p>
                  <ul className="list-disc pl-5">
                    {selected.map((i) => (
                      <li key={i.key}>
                        {i.name} — {quantities[i.key]} {i.unit}
                      </li>
                    ))}
                  </ul>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      disabled={busy}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />
                    I have reviewed and confirm these collection details.
                  </label>
                  <div className="flex gap-2">
                    <Button
                      disabled={busy}
                      variant="outline"
                      onClick={() => setStep(2)}
                    >
                      Back
                    </Button>
                    <Button
                      disabled={!confirmed || !validItems || busy || !ready}
                      onClick={() => void submit()}
                    >
                      {busy ? "Submitting…" : "Submit Collection Request"}
                    </Button>
                  </div>
                </section>
              )}
            </>
          )
        )}
      </div>
    </main>
  );
}
