import type { Metadata } from "next";
import Link from "next/link";
import { SupplierTabs } from "@/components/supplier/SupplierTabs";
import { Tabs } from "@/components/Tabs";
import { Badge, Card, PageTitle } from "@/components/ui";
import { formatNaira } from "@/lib/money";
import { requireArea } from "@/server/auth/current";
import { supplierForUser } from "@/server/catalogue/products";
import { db } from "@/server/db";
import { supplierOrderCounts, supplierOrders, type OrderTab } from "@/server/orders/views";

export const metadata: Metadata = { title: "Orders" };

const when = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });
const EMPTY: Record<OrderTab, string> = {
  todo: "No orders waiting for you. New orders show here as soon as they're paid (or placed, for pay on delivery).",
  delivery: "Nothing on its way right now.",
  done: "No finished orders yet.",
};

export default async function SupplierOrdersPage({ searchParams }: PageProps<"/supplier/orders">) {
  const user = await requireArea("supplier");
  const [supplier, query] = await Promise.all([supplierForUser(db, user.id), searchParams]);
  const tab: OrderTab = query.tab === "delivery" || query.tab === "done" ? query.tab : "todo";
  const [counts, orders] = await Promise.all([supplierOrderCounts(db, supplier.id), supplierOrders(db, supplier.id, tab)]);

  return (
    <div>
      <SupplierTabs active="orders" todo={counts.todo} />
      <PageTitle title="Orders" subtitle="Accept new orders, send them out, and hand over with the buyer's code." />
      <Tabs
        label="Order status"
        active={tab}
        className="mb-4"
        tabs={[
          { key: "todo", href: "/supplier/orders", label: "To do", count: counts.todo },
          { key: "delivery", href: "/supplier/orders?tab=delivery", label: "On the way", count: counts.delivery },
          { key: "done", href: "/supplier/orders?tab=done", label: "Done" },
        ]}
      />
      {orders.length === 0 ? (
        <Card>
          <p className="text-sm text-stone-600">{EMPTY[tab]}</p>
        </Card>
      ) : (
        <ul className="divide-y divide-stone-200 overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200">
          {orders.map((o) => (
            <li key={o.id}>
              <Link href={`/supplier/orders/${o.id}`} className="block space-y-1 p-3 hover:bg-stone-50">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-sm font-semibold">{o.code}</span>
                  <Badge tone={o.status === "PAID_ESCROW" || o.status === "PLACED" ? "accent" : "neutral"}>{o.statusLabel}</Badge>
                </div>
                <p className="font-medium">{o.what}</p>
                <p className="text-sm text-stone-600">
                  {o.buyerName} · {o.method} · {o.campus.shortName}
                </p>
                <p className="flex justify-between gap-3 text-sm text-stone-500">
                  <span>
                    {o.paymentMethod === "PAY_ON_DELIVERY" ? "Cash on delivery" : "Paid"} · {when.format(o.paidAt ?? o.createdAt)}
                  </span>
                  <span className="font-semibold text-stone-800 tabular-nums">You get {formatNaira(o.supplierEarningsKobo)}</span>
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
