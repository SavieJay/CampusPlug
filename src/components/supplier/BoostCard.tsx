"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatNaira, type Kobo } from "@/lib/money";
import { api } from "../api";
import { Alert, Button, Card } from "../ui";

type Plan = { id: string; name: string; durationHours: number; priceKobo: Kobo };
type Boost = { id: string; status: "ACTIVE" | "PENDING_PAYMENT"; endsAt: string | null; planName: string };

const until = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

function duration(hours: number) {
  return hours % 24 === 0 ? `${hours / 24} day${hours === 24 ? "" : "s"}` : `${hours} hours`;
}

/**
 * "Boost this product": pick a plan and pay by transfer or from available earnings. A new boost starts
 * when the current one ends.
 */
export function BoostCard({ productId, live, plans, boosts, availableKobo }: { productId: string; live: boolean; plans: Plan[]; boosts: Boost[]; availableKobo: Kobo }) {
  const router = useRouter();
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  const [payFrom, setPayFrom] = useState<"transfer" | "balance">("transfer");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plan = plans.find((p) => p.id === planId);

  if (plans.length === 0) return null;

  async function buy() {
    setBusy(true);
    setError(null);
    const res = await api<{ url: string }>(`/api/supplier/products/${productId}/boosts`, { method: "POST", json: { planId, payFrom } });
    if (!res.ok) {
      setBusy(false);
      setError(res.error.details?.fields?.planId ?? res.error.message);
      return;
    }
    router.push(res.data.url);
    if (payFrom === "balance") {
      router.refresh();
      setBusy(false);
    }
  }
  const canUseBalance = plan ? availableKobo >= plan.priceKobo : false;

  return (
    <Card className="space-y-3">
      <div>
        <h2 className="font-bold">Boost this product</h2>
        <p className="text-sm text-stone-600">Boosted products show first in the catalogue resellers browse.</p>
      </div>
      {boosts.length > 0 && (
        <ul className="space-y-1 text-[15px]">
          {boosts.map((b) => (
            <li key={b.id}>
              {b.status === "ACTIVE" ? (
                <>
                  <span className="font-semibold">{b.planName}</span> boost running{b.endsAt ? ` until ${until.format(new Date(b.endsAt))}` : ""}.
                </>
              ) : (
                <>
                  <span className="font-semibold">{b.planName}</span> boost waiting for payment.{" "}
                  <Link href={`/supplier/boosts/${b.id}`} className="font-semibold text-brand-700 underline">
                    Pay now
                  </Link>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {!live ? (
        <p className="text-sm text-stone-500">You can boost it once it&apos;s live.</p>
      ) : (
        <>
          <fieldset className="space-y-2">
            <legend className="sr-only">Boost length</legend>
            {plans.map((p) => (
              <label key={p.id} className="flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 ring-1 ring-stone-200 has-[:checked]:bg-brand-50 has-[:checked]:ring-2 has-[:checked]:ring-brand-500">
                <input type="radio" name="planId" value={p.id} checked={planId === p.id} onChange={() => setPlanId(p.id)} className="size-5 accent-brand-600" />
                <span className="flex-1">
                  {p.name} <span className="text-sm text-stone-500">· {duration(p.durationHours)}</span>
                </span>
                <span className="font-semibold tabular-nums">{formatNaira(p.priceKobo)}</span>
              </label>
            ))}
          </fieldset>
          {availableKobo > 0 && (
            <fieldset className="space-y-1">
              <legend className="text-sm font-semibold text-stone-700">Pay with</legend>
              <label className="flex min-h-11 items-center gap-3">
                <input type="radio" name="payFrom" value="transfer" checked={payFrom === "transfer"} onChange={() => setPayFrom("transfer")} className="size-5 accent-brand-600" />
                Bank transfer
              </label>
              <label className="flex min-h-11 items-center gap-3">
                <input
                  type="radio"
                  name="payFrom"
                  value="balance"
                  checked={payFrom === "balance"}
                  disabled={!canUseBalance}
                  onChange={() => setPayFrom("balance")}
                  className="size-5 accent-brand-600"
                />
                <span>
                  My earnings <span className="text-sm text-stone-500">({formatNaira(availableKobo)} available)</span>
                </span>
              </label>
            </fieldset>
          )}
          {error && <Alert tone="error">{error}</Alert>}
          <Button type="button" block disabled={busy || !plan || (payFrom === "balance" && !canUseBalance)} onClick={() => void buy()}>
            {busy ? "Please wait…" : plan ? `${payFrom === "balance" ? "Pay" : "Boost for"} ${formatNaira(plan.priceKobo)}${payFrom === "balance" ? " from earnings" : ""}` : "Boost"}
          </Button>
          {boosts.some((b) => b.status === "ACTIVE") && <p className="text-xs text-stone-500">A new boost starts when the current one ends.</p>}
        </>
      )}
    </Card>
  );
}
