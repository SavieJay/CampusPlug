"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "../api";
import { Alert, Button, Card, Field } from "../ui";

function Stars({ value, onChange, label, name }: { value: number; onChange: (n: number) => void; label: string; name: string }) {
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-semibold">{label}</legend>
      <div className="flex gap-1" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            name={name}
            aria-checked={value === n}
            aria-label={`${n} star${n === 1 ? "" : "s"}`}
            onClick={() => onChange(n)}
            className={`grid size-11 place-items-center rounded-xl text-2xl ring-1 ${n <= value ? "bg-amber-50 text-amber-500 ring-amber-300" : "bg-white text-stone-300 ring-stone-200"}`}
          >
            ★
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** "How was it?": one rating for the order, plus the runner if one delivered it (D61). */
export function RateOrder({ token, hasRunner }: { token: string; hasRunner: boolean }) {
  const router = useRouter();
  const [stars, setStars] = useState(0);
  const [runnerStars, setRunnerStars] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await api(`/api/orders/${token}/rating`, { method: "POST", json: { stars, comment: comment || undefined, runnerStars: runnerStars || undefined } });
    setBusy(false);
    if (!res.ok) setError(res.error.message);
    router.refresh();
  }

  return (
    <Card>
      <form className="space-y-3" onSubmit={(e) => void submit(e)}>
        <h2 className="font-bold">How was your order?</h2>
        <Stars value={stars} onChange={setStars} label="Your order" name="stars" />
        {hasRunner && <Stars value={runnerStars} onChange={setRunnerStars} label="The delivery (optional)" name="runnerStars" />}
        <Field label="Anything to add? (optional)" htmlFor="rating-comment">
          <textarea
            id="rating-comment"
            rows={2}
            maxLength={300}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
          />
        </Field>
        {error && <Alert tone="error">{error}</Alert>}
        <Button type="submit" block disabled={busy || stars === 0}>
          {busy ? "Sending…" : "Send rating"}
        </Button>
      </form>
    </Card>
  );
}
