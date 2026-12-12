import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DisputeReply } from "@/components/supplier/DisputeReply";
import { OrderActions } from "@/components/supplier/OrderActions";
import { Alert, Badge, Card, PageTitle } from "@/components/ui";
import { formatNaira } from "@/lib/money";
import { formatNgPhone } from "@/lib/phone";
import { requireArea } from "@/server/auth/current";
import { supplierForUser } from "@/server/catalogue/products";
import { db } from "@/server/db";
import { supplierOrderDetail } from "@/server/orders/views";
import { DISPUTE_REASON_LABEL, DISPUTE_STATUS_LABEL } from "@/server/trust/disputes";

export const metadata: Metadata = { title: "Order" };

const dateTime = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

export default async function SupplierOrderPage({ params }: PageProps<"/supplier/orders/[id]">) {
  const user = await requireArea("supplier");
  const [{ id }, supplier] = await Promise.all([params, supplierForUser(db, user.id)]);
  const o = await supplierOrderDetail(db, supplier.id, id);
  if (!o) notFound();
  const pod = o.paymentMethod === "PAY_ON_DELIVERY";

  return (
    <div className="space-y-4">
      <div>
        <Link href="/supplier/orders" className="mb-2 inline-block text-sm font-semibold text-brand-700">
          ← Orders
        </Link>
        <PageTitle
          title={
            <>
              Order <span className="font-mono">{o.code}</span>
            </>
          }
          subtitle={<Badge tone={o.status === "COMPLETED" ? "brand" : "neutral"}>{o.statusLabel}</Badge>}
        />
      </div>

      {o.status === "COMPLETED" && (
        <Alert tone="success">
          Completed.{" "}
          {o.refundedKobo > 0
            ? `${formatNaira(o.refundedKobo)} was refunded to the buyer after review; your earnings were reduced by that much.`
            : pod
              ? "You collected the cash; the reseller's profit comes out of your earnings."
              : `${formatNaira(o.supplierEarningsKobo)} is in your earnings.`}{" "}
          <Link href="/payouts" className="font-semibold underline">
            Withdraw
          </Link>
        </Alert>
      )}
      {o.status === "DELIVERED" && o.autoCompleteAt && (
        <Alert tone="info">Waiting for the buyer to confirm. If they don&apos;t report a problem, it completes on {dateTime.format(o.autoCompleteAt)}.</Alert>
      )}
      {o.dispute && (
        <Card className="space-y-2" data-testid="dispute">
          <h2 className="font-bold">The buyer reported a problem</h2>
          <p>
            <Badge tone={o.dispute.status === "OPEN" ? "accent" : "neutral"}>{DISPUTE_STATUS_LABEL[o.dispute.status]}</Badge> {DISPUTE_REASON_LABEL[o.dispute.reason]}
          </p>
          <p className="text-sm whitespace-pre-line text-stone-700">&ldquo;{o.dispute.details}&rdquo;</p>
          {o.dispute.status === "OPEN" ? (
            <>
              <p className="text-sm text-stone-600">Payment for this order is on hold while CampusPlug looks into it. Tell us your side.</p>
              <DisputeReply orderId={o.id} current={o.dispute.sellerResponse} />
            </>
          ) : (
            <>
              {o.dispute.sellerResponse && <p className="text-sm text-stone-600">You said: {o.dispute.sellerResponse}</p>}
              {o.dispute.resolution && <p className="text-sm text-stone-700">CampusPlug: {o.dispute.resolution}</p>}
            </>
          )}
        </Card>
      )}
      {o.status === "REFUNDED" && o.dispute && o.dispute.status !== "OPEN" && (
        <Alert tone="warning">Refunded to the buyer after review. {pod ? `The ${formatNaira(o.totalKobo)} you collected was taken from your earnings.` : "You weren't paid for this order."}</Alert>
      )}
      {(o.status === "REFUNDED" || o.status === "CANCELLED") && !o.dispute && (
        <Alert tone="warning">
          {o.status === "REFUNDED" ? "Refunded to the buyer" : "Cancelled"}
          {o.cancelText ? `: ${o.cancelText}.` : "."} The stock went back to your product.
        </Alert>
      )}

      <OrderActions
        orderId={o.id}
        actions={o.actions}
        deliveryMethod={o.deliveryMethod}
        payOnDelivery={pod}
        totalKobo={o.totalKobo}
        codeAttempts={o.deliveryCodeAttempts}
        runners={o.runners.map((r) => ({ id: r.id, name: r.ratingCount > 0 ? `${r.user.name ?? "Runner"} (★ ${(r.ratingSum / r.ratingCount).toFixed(1)})` : r.user.name }))}
        runnerId={o.runner?.id ?? null}
        canAssignRunner={o.canAssignRunner}
      />

      <Card className="space-y-3">
        <h2 className="font-bold">What to send</h2>
        <ul className="space-y-2">
          {o.items.map((i, n) => (
            <li key={n} className="flex items-center gap-3">
              {i.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- pre-sized thumbnail
                <img src={i.imageUrl} alt="" width={48} height={48} className="size-12 shrink-0 rounded-lg bg-stone-100 object-cover" />
              )}
              <span className="flex-1">
                {i.quantity} × {i.titleSnapshot}
                {i.variantLabel !== "Default" && <span className="text-stone-500"> ({i.variantLabel})</span>}
              </span>
            </li>
          ))}
        </ul>
        <dl className="space-y-1 border-t border-stone-200 pt-2 text-[15px]">
          <div className="flex justify-between">
            <dt>Your price</dt>
            <dd className="tabular-nums">{formatNaira(o.itemsBaseKobo)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Delivery fee</dt>
            <dd className="tabular-nums">{o.deliveryFeeKobo === 0 ? "Free" : formatNaira(o.deliveryFeeKobo)}</dd>
          </div>
          <div className="flex justify-between font-bold">
            <dt>You get</dt>
            <dd className="tabular-nums">{formatNaira(o.supplierEarningsKobo)}</dd>
          </div>
          {pod && (
            <div className="flex justify-between text-sm text-stone-600">
              <dt>Collect in cash</dt>
              <dd className="tabular-nums">{formatNaira(o.totalKobo)}</dd>
            </div>
          )}
        </dl>
      </Card>

      <Card className="space-y-1">
        <h2 className="font-bold">Deliver to</h2>
        <p className="font-medium">{o.buyerName}</p>
        <p>
          <a href={`tel:${o.buyerPhone}`} className="font-semibold text-brand-700 underline">
            {formatNgPhone(o.buyerPhone)}
          </a>
        </p>
        <p className="text-stone-700">
          {o.method} · {o.campus.shortName}
        </p>
        {o.place && <p className="text-stone-600">{o.place}</p>}
        {o.trackingNote && <p className="text-sm text-stone-600">Sent: {o.trackingNote}</p>}
        {o.runner && (
          <p className="text-sm text-stone-600">
            Runner: {o.runner.user.name ?? "Runner"} ·{" "}
            <a href={`tel:${o.runner.user.phone}`} className="underline">
              {formatNgPhone(o.runner.user.phone)}
            </a>
          </p>
        )}
        <p className="text-xs text-stone-500">Sold by {o.storefront.name}. Use the buyer&apos;s details only for this delivery.</p>
      </Card>

      <Card className="space-y-2">
        <h2 className="font-bold">History</h2>
        <ol className="space-y-2">
          {[...o.events].reverse().map((e, n) => (
            <li key={n} className="flex items-start justify-between gap-3 text-[15px]">
              <span>
                {e.label}
                {e.note && <span className="block text-sm text-stone-500">{e.note}</span>}
              </span>
              <time dateTime={e.createdAt.toISOString()} className="shrink-0 text-sm text-stone-500">
                {dateTime.format(e.createdAt)}
              </time>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
