import type { Metadata } from "next";
import Link from "next/link";
import { AdminForm } from "@/components/admin/AdminForm";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { Badge, Card, PageTitle } from "@/components/ui";
import { formatNaira } from "@/lib/money";
import { formatNgPhone } from "@/lib/phone";
import { ORDER_STATUS_LABEL } from "@/lib/order-quote";
import { adminTabCounts } from "@/server/admin/admin";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";
import { adminDisputes, DISPUTE_REASON_LABEL, DISPUTE_STATUS_LABEL } from "@/server/trust/disputes";

export const metadata: Metadata = { title: "Disputes · Admin" };

const dateTime = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

/** Problems buyers reported (D59): read both sides, then release, refund part, or refund all. */
export default async function AdminDisputesPage({ searchParams }: PageProps<"/admin/disputes">) {
  await requireArea("admin");
  const show = (await searchParams).show === "closed" ? "closed" : "open";
  const [disputes, counts] = await Promise.all([adminDisputes(db, show), adminTabCounts(db)]);

  return (
    <div className="space-y-4">
      <AdminTabs active="disputes" counts={counts} />
      <PageTitle
        title="Disputes"
        subtitle={show === "open" ? "Waiting for a decision, oldest first" : "Decided recently"}
        action={
          <Link href={show === "open" ? "/admin/disputes?show=closed" : "/admin/disputes"} className="text-sm font-semibold text-brand-700">
            {show === "open" ? "Decided" : "Open"}
          </Link>
        }
      />
      {disputes.length === 0 && <Card className="text-stone-600">{show === "open" ? "No open disputes." : "Nothing decided yet."}</Card>}
      {disputes.map((d) => {
        const o = d.order;
        const pod = o.paymentMethod === "PAY_ON_DELIVERY";
        return (
          <Card key={d.id} className="space-y-3" data-testid={`dispute-${o.code}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-bold">
                  <span className="font-mono">{o.code}</span> · {formatNaira(o.totalKobo)} {pod && <Badge>Pay on delivery</Badge>}
                </h2>
                <p className="text-sm text-stone-600">
                  {o.items.map((i) => `${i.quantity} × ${i.titleSnapshot}`).join(", ")} · {o.storefront.name} · supplier {o.supplier.businessName}
                </p>
              </div>
              <Badge tone={d.status === "OPEN" ? "accent" : "neutral"}>{DISPUTE_STATUS_LABEL[d.status]}</Badge>
            </div>
            <div className="space-y-1 rounded-xl bg-stone-50 p-3">
              <p className="text-sm font-semibold">
                Buyer ({o.buyerName}, {formatNgPhone(o.buyerPhone)}): {DISPUTE_REASON_LABEL[d.reason]}
              </p>
              <p className="text-sm whitespace-pre-line">{d.details}</p>
              <p className="text-xs text-stone-500">Reported {dateTime.format(d.createdAt)}</p>
            </div>
            <div className="space-y-1 rounded-xl bg-stone-50 p-3">
              <p className="text-sm font-semibold">Supplier ({formatNgPhone(o.supplier.user.phone)})</p>
              <p className="text-sm whitespace-pre-line">{d.sellerResponse ?? "No reply yet."}</p>
            </div>
            <details className="text-sm">
              <summary className="cursor-pointer font-semibold text-brand-700">Order history and money</summary>
              <ol className="mt-2 space-y-1">
                {o.events.map((e, n) => (
                  <li key={n}>
                    {dateTime.format(e.createdAt)}: {ORDER_STATUS_LABEL[e.toStatus]}
                    {e.note ? ` (${e.note})` : ""}
                  </li>
                ))}
              </ol>
              <p className="mt-2">
                Supplier earns {formatNaira(o.supplierEarningsKobo)}, reseller {formatNaira(o.resellerEarningsKobo)}, platform {formatNaira(o.platformFeeKobo)}. A partial refund
                comes out of the supplier&apos;s share first.{pod ? " Pay on delivery: the supplier holds the cash, so any refund is taken from their balance." : ""}
              </p>
            </details>
            {d.status === "OPEN" ? (
              <AdminForm
                endpoint={`/api/admin/disputes/${o.id}`}
                done="Decided."
                fields={[
                  { name: "note", label: "Decision note (the buyer and supplier see it)", type: "textarea" },
                  { name: "refundAmount", label: "Refund amount (₦), for a partial refund", inputMode: "decimal", placeholder: "e.g. 500" },
                ]}
                actions={[
                  { label: "Release to seller", json: { outcome: "release" }, variant: "secondary", confirm: "The seller gets paid in full." },
                  { label: "Refund part", json: { outcome: "partial_refund" }, variant: "secondary", confirm: "The buyer gets the amount above back." },
                  { label: "Refund all", json: { outcome: "refund" }, variant: "danger", confirm: `The buyer gets all ${formatNaira(o.totalKobo)} back.` },
                ]}
              />
            ) : (
              <p className="text-sm text-stone-700">
                {d.refundKobo ? `${formatNaira(d.refundKobo)} refunded. ` : ""}
                {d.resolution}
                {d.resolvedBy?.name ? ` (${d.resolvedBy.name}${d.resolvedAt ? `, ${dateTime.format(d.resolvedAt)}` : ""})` : ""}
              </p>
            )}
          </Card>
        );
      })}
    </div>
  );
}
