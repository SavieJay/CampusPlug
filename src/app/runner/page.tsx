import type { Metadata } from "next";
import { DeliveryCodeForm } from "@/components/orders/DeliveryCodeForm";
import { Alert, Badge, Card, PageTitle } from "@/components/ui";
import { MAX_DELIVERY_CODE_ATTEMPTS } from "@/lib/order-flow";
import { formatNaira } from "@/lib/money";
import { formatNgPhone } from "@/lib/phone";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";
import { runnerForUser, runnerOrders } from "@/server/orders/views";

export const metadata: Metadata = { title: "Deliveries" };

/**
 * A runner's deliveries (D54): who to hand each order to, where, and the box for the buyer's code.
 * Runners can't change anything else about an order.
 */
export default async function RunnerPage() {
  const user = await requireArea("runner");
  const runner = await runnerForUser(db, user.id);
  if (!runner) return <Alert tone="warning">Your runner profile is missing. Please contact support.</Alert>;
  if (!runner.isApproved) return <Alert tone="info">Your runner profile is waiting for approval. We&apos;ll text you when you can take deliveries.</Alert>;
  const { open, done } = await runnerOrders(db, runner.id);

  return (
    <div className="space-y-5">
      <PageTitle title="Deliveries" subtitle={runner.campus ? `Runner · ${runner.campus.shortName}` : "Runner"} />
      {!runner.isAvailable && <Alert tone="info">You&apos;re marked as unavailable, so suppliers can&apos;t give you new deliveries.</Alert>}

      {open.length === 0 ? (
        <Card>
          <p className="text-sm text-stone-600">No deliveries right now. When a supplier gives you one, we&apos;ll text you and it shows here.</p>
        </Card>
      ) : (
        <ul className="space-y-4">
          {open.map((o) => (
            <li key={o.id}>
              <Card className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-sm font-semibold">{o.code}</span>
                  <Badge>{o.statusLabel}</Badge>
                </div>
                <p className="font-medium">{o.what}</p>
                <div className="space-y-0.5 text-[15px]">
                  <p>
                    Pick up from <span className="font-semibold">{o.supplier.businessName}</span>
                    {o.supplier.dispatchLocation ? ` · ${o.supplier.dispatchLocation}` : ""} ·{" "}
                    <a href={`tel:${o.supplier.user.phone}`} className="underline">
                      {formatNgPhone(o.supplier.user.phone)}
                    </a>
                  </p>
                  <p>
                    Deliver to <span className="font-semibold">{o.buyerName}</span> ·{" "}
                    <a href={`tel:${o.buyerPhone}`} className="font-semibold text-brand-700 underline">
                      {formatNgPhone(o.buyerPhone)}
                    </a>
                  </p>
                  <p className="text-stone-600">
                    {o.method} · {o.campus.shortName}
                    {o.place ? ` · ${o.place}` : ""}
                  </p>
                </div>
                {o.paymentMethod === "PAY_ON_DELIVERY" && <Alert tone="info">Collect {formatNaira(o.totalKobo)} in cash for the supplier.</Alert>}
                {o.canEnterCode ? (
                  o.deliveryCodeAttempts < MAX_DELIVERY_CODE_ATTEMPTS ? (
                    <DeliveryCodeForm url={`/api/runner/orders/${o.id}`} triesLeft={MAX_DELIVERY_CODE_ATTEMPTS - o.deliveryCodeAttempts} />
                  ) : (
                    <Alert tone="warning">Too many wrong codes. Ask the supplier to mark it delivered.</Alert>
                  )
                ) : (
                  <p className="text-sm text-stone-500">
                    {o.status === "DELIVERED" ? "Marked delivered: waiting for the buyer to confirm." : "Not sent out yet. You can enter the code once the supplier sends it out."}
                  </p>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}

      {done.length > 0 && (
        <section aria-labelledby="done-heading" className="space-y-2">
          <h2 id="done-heading" className="text-lg font-bold">
            Recently delivered
          </h2>
          <ul className="divide-y divide-stone-200 overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200">
            {done.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 p-3 text-[15px]">
                <span className="min-w-0 truncate">
                  <span className="font-mono font-semibold">{o.code}</span> · {o.what}
                </span>
                <Badge tone="brand">{o.statusLabel}</Badge>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
