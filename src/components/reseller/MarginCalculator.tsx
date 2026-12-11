"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { parseMarginInput, profitBreakdown, type MarginMode } from "@/lib/margin";
import { formatNaira } from "@/lib/money";
import { Alert, Button, Card, cx, Input } from "../ui";

type Option = { label: string; baseKobo: number; stock: number };

const QUICK: Record<MarginMode, string[]> = { FIXED: ["100", "200", "300", "500"], PERCENT: ["10", "20", "30", "50"] };

/**
 * Pick a profit and see, for every option, what the buyer pays and what you keep after CampusPlug's
 * fee. Any profit is allowed; the server only refuses a price above the platform's maximum order.
 */
export function MarginCalculator({
  productId,
  options,
  feeBps,
  feePercent,
  initial,
  inStore,
  forSale,
}: {
  productId: string;
  options: Option[];
  feeBps: number;
  feePercent: string;
  initial: { mode: MarginMode; value: string };
  inStore: boolean;
  forSale: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const [mode, setMode] = useState<MarginMode>(initial.mode);
  const [value, setValue] = useState(initial.value);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const parsed = parseMarginInput(mode, value);
  const rows = parsed.ok ? options.map((o) => ({ ...o, ...profitBreakdown(o.baseKobo, parsed.setting, feeBps) })) : [];
  const showLabels = options.length > 1 || options[0]?.label !== "Default";

  async function save() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/reseller/store/items/${productId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, value }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) {
        setError(body?.error?.details?.fields?.value ?? body?.error?.message ?? "Couldn't save. Try again.");
      } else {
        setNotice(inStore ? "Profit updated." : "Added to your store. Share it below.");
        router.refresh();
      }
    } catch {
      setError("You seem to be offline. Check your connection and try again.");
    }
    setBusy(false);
  }

  async function remove() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/reseller/store/items/${productId}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) {
      setNotice("Removed from your store.");
      router.refresh();
    } else {
      setError("Couldn't remove it. Try again.");
    }
    setBusy(false);
  }

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="font-bold">{inStore ? "Your profit" : "Set your profit"}</h2>
        <p className="text-sm text-stone-600">Add any amount on top of the supplier&apos;s price. CampusPlug takes {feePercent} of your profit; you keep the rest.</p>
      </div>

      <fieldset>
        <legend className="sr-only">Profit type</legend>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-stone-100 p-1">
          {(["FIXED", "PERCENT"] as const).map((m) => (
            <label
              key={m}
              className={cx(
                "flex min-h-10 cursor-pointer items-center justify-center rounded-lg text-sm font-semibold",
                mode === m ? "bg-white text-stone-900 shadow-sm" : "text-stone-600",
              )}
            >
              <input
                type="radio"
                name={`${id}-mode`}
                value={m}
                checked={mode === m}
                onChange={() => {
                  setMode(m);
                  setValue(m === "FIXED" ? "300" : "20");
                }}
                className="sr-only"
              />
              {m === "FIXED" ? "Naira amount (₦)" : "Percentage (%)"}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="space-y-2">
        <label htmlFor={`${id}-value`} className="block text-sm font-semibold text-stone-800">
          {mode === "FIXED" ? "Profit per item (₦)" : "Profit (% of supplier price)"}
        </label>
        <Input id={`${id}-value`} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={!parsed.ok} />
        <div className="flex flex-wrap gap-2">
          {QUICK[mode].map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setValue(q)}
              className={cx("rounded-full px-3 py-1 text-sm font-semibold ring-1", value === q ? "bg-brand-600 text-white ring-brand-600" : "ring-stone-300")}
            >
              {mode === "FIXED" ? `₦${q}` : `${q}%`}
            </button>
          ))}
        </div>
        {!parsed.ok && value.trim() !== "" && <p className="text-sm text-red-700">{parsed.error}</p>}
      </div>

      {rows.length > 0 && (
        <table className="w-full text-sm">
          <caption className="sr-only">Price and profit per item</caption>
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
              {showLabels && <th className="pb-1 font-semibold">Option</th>}
              <th className="pb-1 font-semibold">Buyer pays</th>
              <th className="pb-1 text-right font-semibold">You keep</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {rows.map((r) => (
              <tr key={r.label}>
                {showLabels && <td className="py-1.5 pr-2">{r.label}</td>}
                <td className="py-1.5 font-semibold tabular-nums">{formatNaira(r.sellingKobo)}</td>
                <td className="py-1.5 text-right font-bold text-brand-800 tabular-nums">{formatNaira(r.keepKobo)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows[0] && (
        <p className="text-xs text-stone-500">
          Supplier gets {formatNaira(rows[0].baseKobo)} · your profit {formatNaira(rows[0].marginKobo)} · CampusPlug&apos;s {feePercent} {formatNaira(rows[0].feeKobo)}
          {showLabels && rows.length > 1 ? ` (${rows[0].label})` : ""}. Delivery is added at checkout.
        </p>
      )}

      {error && <Alert tone="error">{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}

      <div className="flex flex-col gap-2">
        {(forSale || inStore) && (
          <Button type="button" block disabled={busy || !parsed.ok} onClick={() => void save()}>
            {inStore ? "Save profit" : "Add to my store"}
          </Button>
        )}
        {inStore && (
          <Button type="button" variant="ghost" className="text-red-700" block disabled={busy} onClick={() => void remove()}>
            Remove from my store
          </Button>
        )}
      </div>
    </Card>
  );
}
