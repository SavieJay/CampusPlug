"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "../api";
import { Alert, Button, Card, Field, Select } from "../ui";

const REASONS = [
  ["NOT_DELIVERED", "I didn't get it"],
  ["WRONG_ITEM", "Wrong item"],
  ["DAMAGED", "It arrived damaged"],
  ["NOT_AS_DESCRIBED", "Not as described"],
  ["OTHER", "Something else"],
] as const;

/** "Something's wrong": the buyer reports a problem with a delivered order, which holds the money (D59). */
export function ReportProblem({ token, until }: { token: string; until: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    const res = await api(`/api/orders/${token}/dispute`, { method: "POST", json: { reason, details } });
    setBusy(false);
    if (!res.ok) {
      setFields(res.error.details?.fields ?? {});
      setError(res.error.details?.fields ? null : res.error.message);
      router.refresh();
      return;
    }
    router.refresh();
  }

  if (!open) {
    return (
      <Card className="space-y-2">
        <h2 className="font-bold">Something wrong?</h2>
        <p className="text-sm text-stone-700">
          If you didn&apos;t get it, or it isn&apos;t right, tell us before {until}. We&apos;ll hold the seller&apos;s payment while we look into it.
        </p>
        <Button type="button" variant="secondary" block onClick={() => setOpen(true)}>
          Report a problem
        </Button>
      </Card>
    );
  }
  return (
    <Card>
      <form className="space-y-3" onSubmit={(e) => void submit(e)}>
        <h2 className="font-bold">Report a problem</h2>
        <Field label="What went wrong?" htmlFor="dispute-reason" error={fields.reason}>
          <Select id="dispute-reason" value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={fields.reason ? true : undefined}>
            <option value="">Choose one</option>
            {REASONS.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Tell us what happened" htmlFor="dispute-details" error={fields.details} hint="The seller sees this too.">
          <textarea
            id="dispute-details"
            rows={4}
            maxLength={1000}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            aria-invalid={fields.details ? true : undefined}
            className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
          />
        </Field>
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="submit" className="flex-1" disabled={busy || !reason || details.trim().length < 10}>
            {busy ? "Sending…" : "Send report"}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** "It's sorted": the buyer takes their report back, which completes the order and pays the seller. */
export function WithdrawProblem({ token }: { token: string }) {
  const router = useRouter();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function withdraw() {
    setBusy(true);
    setError(null);
    const res = await api(`/api/orders/${token}/dispute`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) setError(res.error.message);
    router.refresh();
  }

  return (
    <div className="space-y-2">
      {error && <Alert tone="error">{error}</Alert>}
      {!sure ? (
        <Button type="button" variant="ghost" block onClick={() => setSure(true)}>
          It&apos;s sorted, close my report
        </Button>
      ) : (
        <div className="space-y-2">
          <p className="text-sm font-semibold">This completes the order and pays the seller. Sure?</p>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setSure(false)}>
              No
            </Button>
            <Button type="button" className="flex-1" disabled={busy} onClick={() => void withdraw()}>
              {busy ? "Please wait…" : "Yes, close it"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
