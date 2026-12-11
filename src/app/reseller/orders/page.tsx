import type { Metadata } from "next";
import { ResellerTabs } from "@/components/reseller/ResellerTabs";
import { Alert, Badge, Card, PageTitle } from "@/components/ui";
import { formatNaira } from "@/lib/money";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";
import { resellerOrders } from "@/server/orders/views";

export const metadata: Metadata = { title: "Orders" };

const when = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

/** What sold through the reseller's store, how far each order is, and what they earn from it. */
export default async function ResellerOrdersPage() {
  const user = await requireArea("reseller");
  const profile = await db.resellerProfile.findUnique({ where: { userId: user.id }, select: { id: true } });
  if (!profile) return <Alert tone="warning">Your store is missing. Please contact support.</Alert>;
  const orders = await resellerOrders(db, profile.id);

  return (
    <div>
      <ResellerTabs active="orders" />
      <PageTitle title="Orders" subtitle="Your profit is added to your earnings when the buyer gets their order." />
      {orders.length === 0 ? (
        <Card>
          <p className="text-sm text-stone-600">No orders yet. Share your products on WhatsApp and orders show up here.</p>
        </Card>
      ) : (
        <ul className="divide-y divide-stone-200 overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200">
          {orders.map((o) => {
            const earned = o.status === "COMPLETED";
            const lost = o.status === "REFUNDED" || o.status === "CANCELLED";
            return (
              <li key={o.id} className="space-y-1 p-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-sm font-semibold">{o.code}</span>
                  <Badge tone={earned ? "brand" : lost ? "accent" : "neutral"}>{o.statusLabel}</Badge>
                </div>
                <p className="font-medium">{o.what}</p>
                <p className="text-sm text-stone-600">
                  {o.buyerName} · {o.method} · {when.format(o.createdAt)}
                </p>
                <p className="text-sm">
                  {lost ? (
                    <span className="text-stone-500">No profit: the order wasn&apos;t filled.</span>
                  ) : (
                    <>
                      {earned ? "You earned " : "You'll earn "}
                      <span className="font-semibold tabular-nums">{formatNaira(o.resellerEarningsKobo)}</span>
                    </>
                  )}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
