"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { translator, type Locale } from "@/lib/i18n";
import { api } from "../api";
import { Alert, Button, Card, Field } from "../ui";

function Stars({ value, onChange, label, name, starLabel }: { value: number; onChange: (n: number) => void; label: string; name: string; starLabel: (n: number) => string }) {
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
            aria-label={starLabel(n)}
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
export function RateOrder({ token, hasRunner, locale = "en" }: { token: string; hasRunner: boolean; locale?: Locale }) {
  const t = translator(locale);
  const starLabel = (n: number) => (n === 1 ? t("rate.star") : t("rate.stars", { n }));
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
        <h2 className="font-bold">{t("rate.title")}</h2>
        <Stars value={stars} onChange={setStars} label={t("rate.yourOrder")} name="stars" starLabel={starLabel} />
        {hasRunner && <Stars value={runnerStars} onChange={setRunnerStars} label={t("rate.delivery")} name="runnerStars" starLabel={starLabel} />}
        <Field label={t("rate.comment")} htmlFor="rating-comment">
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
          {busy ? t("rate.sending") : t("rate.send")}
        </Button>
      </form>
    </Card>
  );
}
