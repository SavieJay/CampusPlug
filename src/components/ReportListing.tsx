"use client";

import { useState } from "react";
import { api } from "./api";
import { Alert, Button, Field, Select } from "./ui";

const REASONS = [
  ["SCAM", "Looks like a scam"],
  ["COUNTERFEIT", "Fake or counterfeit"],
  ["DRUGS", "Drugs or alcohol sold illegally"],
  ["WEAPONS", "Weapons"],
  ["EXAM_MATERIALS", "Exam questions or answers"],
  ["OFFENSIVE", "Offensive or adult content"],
  ["OTHER", "Something else"],
] as const;

/** "Report this": a small form under a product or store; CampusPlug reviews every report (D63). */
export function ReportListing({ store, code, label }: { store: string; code?: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await api("/api/reports", { method: "POST", json: { store, ...(code ? { code } : {}), reason, details: details || undefined } });
    setBusy(false);
    if (!res.ok) return setError(res.error.message);
    setSent(true);
  }

  if (sent) return <p className="text-center text-sm text-stone-600">Thanks. We&apos;ll look into it.</p>;
  if (!open) {
    return (
      <p className="text-center">
        <button type="button" className="min-h-11 text-sm text-stone-500 underline" onClick={() => setOpen(true)}>
          {label}
        </button>
      </p>
    );
  }
  return (
    <form className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200" onSubmit={(e) => void submit(e)}>
      <h2 className="font-bold">{label}</h2>
      <Field label="What's wrong?" htmlFor="report-reason">
        <Select id="report-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="">Choose one</option>
          {REASONS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="More details (optional)" htmlFor="report-details">
        <textarea
          id="report-details"
          rows={2}
          maxLength={500}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
        />
      </Field>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button type="submit" className="flex-1" disabled={busy || !reason}>
          {busy ? "Sending…" : "Send report"}
        </Button>
      </div>
    </form>
  );
}
