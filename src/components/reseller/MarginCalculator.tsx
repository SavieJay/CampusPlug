"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { marginToInput, parseMarginInput, quoteMargin, suggestedProfitKobo, type MarginType } from "@/lib/margin";
import { formatBps, formatNaira, koboToNairaInput, type Kobo } from "@/lib/money";
import type { MarginSetting } from "@/lib/pricing";
import { api } from "../api";
import { Alert, Button, Card, Field, Input, cx } from "../ui";

type Option = { label: string; baseKobo: Kobo; stock: number };

const QUICK_PICKS = [1_000, 1_500, 2_000, 3_000];

/**
 * The reseller's margin calculator: type a profit in naira or percent and see, live, what the buyer pays
 * and what they keep after CampusPlug's fee. The same `quoteMargin` runs on the server when saving.
 */
export function MarginCalculator({
  productId,
  options,
  platformFeeBps,
  maxOrderKobo,
  item,
  canAdd,
}: {
  productId: string;
  options: Option[];
  platformFeeBps: number;
  maxOrderKobo: Kobo;
  /** Set when the product is already in the reseller's store. */
  item: { id: string; margin: MarginSetting } | null;
  /** False when the product can't be added right now (paused, sold out). */
  canAdd: boolean;
}) {
  const router = useRouter();
  const inputId = useId();
  const priced = options.filter((o) => o.stock > 0).length > 0 ? options.filter((o) => o.stock > 0) : options;
  const cheapest = Math.min(...priced.map((o) => o.baseKobo));
  const initial: MarginSetting = item?.margin ?? { type: "FIXED", value: suggestedProfitKobo(cheapest) };

  const [type, setType] = useState<MarginType>(initial.type);
  const [text, setText] = useState(marginToInput(initial));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const margin = text.trim() === "" ? null : parseMarginInput(type, text);
  const quote = margin ? quoteMargin({ options: priced, margin, platformFeeBps, maxOrderKobo }) : null;
  const lead = quote?.rows.reduce((a, b) => (b.sellingKobo < a.sellingKobo ? b : a));
  const varies = !!quote && new Set(quote.rows.map((r) => r.sellingKobo)).size > 1;
  const inputError =
    text.trim() !== "" && !margin
      ? type === "FIXED"
        ? "Enter an amount in naira, e.g. 300"
        : "Enter a percentage, e.g. 15 or 12.5"
      : quote && !quote.ok
        ? `That makes ${priced.length > 1 ? `"${quote.option}"` : "the price"} ${formatNaira(quote.sellingKobo)}, over the ${formatNaira(quote.maxOrderKobo)} limit for one order.`
        : null;

  function switchType(next: MarginType) {
    if (next === type) return;
    // Keep the same profit when switching, converted for the cheapest option.
    if (margin && lead) {
      setText(next === "FIXED" ? koboToNairaInput(lead.marginKobo) : marginToInput({ type: "PERCENT", value: Math.round((lead.marginKobo * 10_000) / lead.baseKobo) }));
    }
    setType(next);
    setError(null);
  }

  async function save() {
    if (!margin || !quote?.ok) {
      setError(inputError ?? "Enter your profit");
      return;
    }
    setBusy(true);
    setError(null);
    const res = item
      ? await api(`/api/reseller/store/items/${item.id}`, { method: "PATCH", json: { marginType: type, margin: text } })
      : await api("/api/reseller/store/items", { method: "POST", json: { productId, marginType: type, margin: text } });
    setBusy(false);
    if (!res.ok) {
      setError(res.error.details?.fields?.margin ?? res.error.message);
      return;
    }
    router.replace(`/reseller/catalogue/${productId}?notice=${item ? "saved" : "added"}`, { scroll: false });
    router.refresh();
  }

  async function remove() {
    if (!item) return;
    setBusy(true);
    const res = await api(`/api/reseller/store/items/${item.id}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    router.replace(`/reseller/catalogue/${productId}?notice=removed`, { scroll: false });
    router.refresh();
    setConfirmRemove(false);
  }

  const shownError = error ?? inputError;

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="font-bold">{item ? "Your price" : "Set your price"}</h2>
        <p className="text-sm text-stone-600">Add any profit you like. CampusPlug keeps {formatBps(platformFeeBps)} of your profit, nothing else.</p>
      </div>

      <div role="group" aria-label="Profit as" className="grid grid-cols-2 gap-1 rounded-xl bg-stone-100 p-1">
        {(["FIXED", "PERCENT"] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={type === t}
            onClick={() => switchType(t)}
            className={cx("min-h-10 rounded-lg text-sm font-semibold", type === t ? "bg-white text-stone-900 shadow-sm" : "text-stone-600")}
          >
            {t === "FIXED" ? "Naira (₦)" : "Percent (%)"}
          </button>
        ))}
      </div>

      <Field label={type === "FIXED" ? "Your profit (₦)" : "Your profit (%)"} htmlFor={inputId} error={shownError ?? undefined}>
        <Input
          id={inputId}
          inputMode="decimal"
          autoComplete="off"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          aria-invalid={!!shownError}
          aria-describedby={shownError ? `${inputId}-error` : undefined}
        />
      </Field>

      <div className="flex flex-wrap gap-2" aria-label="Quick picks">
        {[...new Set(QUICK_PICKS.map((bps) => suggestedProfitKobo(cheapest, bps)))].map((profit) => {
          return (
            <button
              key={profit}
              type="button"
              onClick={() => {
                setType("FIXED");
                setText(koboToNairaInput(profit));
                setError(null);
              }}
              className="min-h-10 rounded-full bg-brand-50 px-3 text-sm font-semibold text-brand-800 ring-1 ring-brand-200 hover:bg-brand-100"
            >
              Sell at {formatNaira(cheapest + profit)}
            </button>
          );
        })}
      </div>

      {lead && quote?.ok && (
        <div className="space-y-1.5 rounded-xl bg-stone-50 p-3 text-[15px] ring-1 ring-stone-200">
          <dl aria-label="Price breakdown" className="space-y-1.5">
            <div className="flex justify-between gap-3">
              <dt>Buyer pays{varies ? " (from)" : ""}</dt>
              <dd className="shrink-0 whitespace-nowrap font-bold tabular-nums">{formatNaira(lead.sellingKobo)}</dd>
            </div>
            <div className="flex justify-between gap-3 text-stone-600">
              <dt>Supplier gets</dt>
              <dd className="shrink-0 whitespace-nowrap tabular-nums">{formatNaira(lead.baseKobo)}</dd>
            </div>
            <div className="flex justify-between gap-3 text-stone-600">
              <dt>Your profit</dt>
              <dd className="shrink-0 whitespace-nowrap tabular-nums">{formatNaira(lead.marginKobo)}</dd>
            </div>
            <div className="flex justify-between gap-3 text-stone-600">
              <dt>CampusPlug fee ({formatBps(platformFeeBps)} of profit)</dt>
              <dd className="shrink-0 whitespace-nowrap tabular-nums">−{formatNaira(lead.feeKobo)}</dd>
            </div>
            <div className="flex justify-between gap-3 border-t border-stone-200 pt-1.5 text-brand-800">
              <dt className="font-semibold">You keep per sale</dt>
              <dd className="shrink-0 whitespace-nowrap text-lg font-bold tabular-nums">{formatNaira(lead.takeHomeKobo)}</dd>
            </div>
          </dl>
          <p className="pt-1 text-xs text-stone-500">The buyer also pays the supplier&apos;s delivery fee. It goes to the supplier, who delivers.</p>
          {lead.marginKobo === 0 && <p className="text-xs text-accent-700">With no profit you earn nothing on this product.</p>}
        </div>
      )}

      {quote?.ok && varies && (
        <table className="w-full text-sm">
          <caption className="mb-1 text-left font-semibold">Each option</caption>
          <thead className="text-stone-500">
            <tr>
              <th scope="col" className="py-1 text-left font-medium">
                Option
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Buyer pays
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                You keep
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200">
            {quote.rows.map((r) => (
              <tr key={r.label}>
                <td className="py-1.5 pr-2">{r.label}</td>
                <td className="py-1.5 text-right tabular-nums">{formatNaira(r.sellingKobo)}</td>
                <td className="py-1.5 text-right tabular-nums">{formatNaira(r.takeHomeKobo)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {(item || canAdd) && (
        <Button type="button" block disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : item ? "Save new price" : "Add to my store"}
        </Button>
      )}

      {item &&
        (!confirmRemove ? (
          <Button type="button" variant="ghost" block className="text-red-700" disabled={busy} onClick={() => setConfirmRemove(true)}>
            Remove from my store
          </Button>
        ) : (
          <div className="space-y-2 rounded-xl bg-red-50 p-3 ring-1 ring-red-200">
            <p className="text-sm text-red-900">Remove it? Links you&apos;ve shared will say it&apos;s no longer available. Add it again any time and they work again.</p>
            <div className="flex gap-2">
              <Button type="button" variant="danger" disabled={busy} onClick={() => void remove()}>
                Yes, remove
              </Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setConfirmRemove(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ))}
      {!item && !canAdd && <Alert tone="info">You can add this product once it&apos;s back in stock.</Alert>}
    </Card>
  );
}
