import type { Metadata } from "next";
import { io } from "next/cache";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PaymentPanel } from "@/components/checkout/PaymentPanel";
import { ConfirmReceived } from "@/components/orders/ConfirmReceived";
import { RateOrder } from "@/components/orders/RateOrder";
import { RefundPanel } from "@/components/orders/RefundPanel";
import { ReportProblem, WithdrawProblem } from "@/components/orders/ReportProblem";
import { Alert, Badge, Card } from "@/components/ui";
import { env, isMockPaymentExposed } from "@/lib/env";
import { formatNaira } from "@/lib/money";
import { db } from "@/server/db";
import { orderForTracking, type TrackedOrder } from "@/server/orders/tracking";

export const metadata: Metadata = {
  title: "Your order",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const dateTime = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

/**
 * The buyer's order page, reached by the secret link texted to them (D44). Shows how to pay while
 * payment is due, then the order's progress. Never shows who supplies the product.
 */
export default async function TrackingPage({ params }: PageProps<"/o/[token]">) {
  const { token } = await params;
  // The report and rating windows depend on the current time: read it at request time, never prerendered.
  await io();
  const order = await orderForTracking(db, token, env().AUTH_SECRET, new Date());
  if (!order) notFound();

  const pay = order.payment;
  const waitingForTransfer =
    order.status === "PENDING_PAYMENT" && pay?.status === "INITIALIZED" && pay.transferAccountNumber && pay.transferBankName && pay.expiresAt;

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm text-stone-500">
          Order{" "}
          <span className="font-mono font-semibold text-stone-800" data-testid="order-code">
            {order.code}
          </span>{" "}
          from{" "}
          <Link href={`/s/${order.store.slug}`} className="font-semibold text-brand-700">
            {order.store.name}
          </Link>
        </p>
        <h1 className="text-2xl font-bold" data-testid="order-status">
          {order.statusLabel}
        </h1>
      </div>

      <StatusMessage order={order} />

      {order.deliveryCode && (
        <Card className="space-y-1 bg-brand-50 ring-brand-200">
          <h2 className="font-bold">Your delivery code</h2>
          <p className="font-mono text-3xl font-bold tracking-[0.3em] text-brand-900" data-testid="delivery-code">
            {order.deliveryCode}
          </p>
          <p className="text-sm text-stone-700">
            Give this code to the person who hands you the order, only once you have it and it&apos;s right. It tells us to pay the seller.
          </p>
        </Card>
      )}

      {order.canConfirm && <ConfirmReceived token={token} delivered={order.status === "DELIVERED"} />}

      {order.disputeUntil && <ReportProblem token={token} until={dateTime.format(order.disputeUntil)} />}

      {order.dispute && (
        <Card className="space-y-2" data-testid="dispute">
          <h2 className="font-bold">The problem you reported</h2>
          <p>
            <Badge tone={order.dispute.status === "OPEN" ? "accent" : "neutral"}>{order.dispute.statusLabel}</Badge> {order.dispute.reasonLabel}
          </p>
          <p className="text-sm whitespace-pre-line text-stone-700">{order.dispute.details}</p>
          {order.dispute.resolution && <p className="text-sm text-stone-700">CampusPlug: {order.dispute.resolution}</p>}
          {order.dispute.canWithdraw && <WithdrawProblem token={token} />}
        </Card>
      )}

      {order.refunds.length > 0 && (
        <RefundPanel
          token={token}
          phoneHint={`your phone ending ${order.phoneLast4}`}
          refunds={order.refunds.map((r) => ({ ...r, sentAt: r.sentAt?.toISOString() ?? null }))}
        />
      )}

      {order.rating.canRate && <RateOrder token={token} hasRunner={order.rating.hasRunner} />}
      {order.rating.rated && (
        <p className="text-center text-sm text-stone-600">
          You rated this order {"★".repeat(order.rating.rated.stars)}
          {"☆".repeat(5 - order.rating.rated.stars)}. Thank you!
        </p>
      )}

      {waitingForTransfer && (
        <PaymentPanel
          accountNumber={pay.transferAccountNumber!}
          bankName={pay.transferBankName!}
          accountName={pay.accountName}
          amountKobo={pay.amountKobo}
          expiresAt={pay.expiresAt!.toISOString()}
          checkUrl={`/api/orders/${token}/check`}
          testReference={pay.provider === "MOCK" && isMockPaymentExposed() ? pay.reference : null}
        />
      )}

      <Card className="space-y-3">
        <h2 className="font-bold">What you ordered</h2>
        <ul className="space-y-2">
          {order.items.map((i, n) => (
            <li key={n} className="flex items-center gap-3">
              {i.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- pre-sized thumbnail
                <img src={i.imageUrl} alt="" width={48} height={48} className="size-12 shrink-0 rounded-lg bg-stone-100 object-cover" />
              )}
              <span className="flex-1">
                {i.quantity} × {i.titleSnapshot}
                {i.variantLabel && <span className="text-stone-500"> ({i.variantLabel})</span>}
              </span>
              <span className="shrink-0 tabular-nums">{formatNaira(i.lineTotalKobo)}</span>
            </li>
          ))}
        </ul>
        <dl className="space-y-1 border-t border-stone-200 pt-2">
          <div className="flex justify-between">
            <dt>Delivery</dt>
            <dd className="tabular-nums">{order.deliveryFeeKobo === 0 ? "Free" : formatNaira(order.deliveryFeeKobo)}</dd>
          </div>
          <div className="flex justify-between text-lg font-bold">
            <dt>Total</dt>
            <dd className="tabular-nums">{formatNaira(order.totalKobo)}</dd>
          </div>
          <div className="flex justify-between text-sm text-stone-600">
            <dt>Payment</dt>
            <dd>{order.paymentMethod === "PAY_ON_DELIVERY" ? "Cash on delivery" : "Bank transfer"}</dd>
          </div>
        </dl>
      </Card>

      <Card className="space-y-1">
        <h2 className="font-bold">Delivery</h2>
        <p>
          {order.delivery.label} · {order.delivery.campus}
        </p>
        {order.delivery.place && <p className="text-stone-600">{order.delivery.place}</p>}
        {order.delivery.note && <p className="text-stone-600">{order.delivery.note}</p>}
        {order.trackingNote && <p className="text-stone-600">Sent: {order.trackingNote}</p>}
        <p className="text-sm text-stone-500">For {order.buyerName}</p>
      </Card>

      <Card className="space-y-2">
        <h2 className="font-bold">Updates</h2>
        <ol className="space-y-2">
          {[...order.events].reverse().map((e, n) => (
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

      <p className="text-center text-xs text-stone-500">Keep this link private: anyone who has it can see this order.</p>
    </div>
  );
}

function StatusMessage({ order }: { order: TrackedOrder }) {
  const pay = order.payment;
  const refund = pay && pay.refundDueKobo > 0 ? formatNaira(pay.refundDueKobo) : null;
  const notes: React.ReactNode[] = [];

  if (order.status === "PLACED") {
    notes.push(
      <Alert key="pod" tone="info">
        Pay {formatNaira(order.totalKobo)} in cash when you get your order. We&apos;ve told the seller; we&apos;ll text you when it&apos;s on the way.
      </Alert>,
    );
  } else if (order.status === "PAID_ESCROW") {
    notes.push(
      <Alert key="paid" tone="success">
        <Badge tone="brand">Paid</Badge> CampusPlug is holding your money until you get your order. We&apos;ll text you when it&apos;s on the way.
      </Alert>,
    );
  } else if (order.status === "SUPPLIER_ACCEPTED" || order.status === "PACKED") {
    notes.push(
      <Alert key="accepted" tone="success">
        The seller has your order and is getting it ready. We&apos;ll text you when it&apos;s on the way.
      </Alert>,
    );
  } else if (order.status === "OUT_FOR_DELIVERY" || order.status === "READY_FOR_PICKUP") {
    notes.push(
      <Alert key="moving" tone="info">
        {order.status === "READY_FOR_PICKUP" ? "Your order is at the pickup point." : "Your order is on its way."}
        {order.paymentMethod === "PAY_ON_DELIVERY" ? ` Have ${formatNaira(order.totalKobo)} ready in cash.` : ""}
      </Alert>,
    );
  } else if (order.status === "DELIVERED" && order.autoCompleteAt) {
    notes.push(
      <Alert key="delivered" tone="info">
        The seller says it was delivered. Unless you confirm or report a problem, the order completes by itself on {dateTime.format(order.autoCompleteAt)}.
      </Alert>,
    );
  } else if (order.status === "DISPUTED") {
    notes.push(
      <Alert key="disputed" tone="info">
        CampusPlug is looking into the problem you reported. The seller hasn&apos;t been paid; we&apos;ll text you when it&apos;s decided.
      </Alert>,
    );
  } else if (order.status === "COMPLETED") {
    notes.push(
      <Alert key="done" tone="success">
        Enjoy! This order is complete.
      </Alert>,
    );
  } else if (order.status === "REFUNDED") {
    notes.push(
      <Alert key="refunded" tone="warning">
        {order.cancelReason ? `${order.cancelReason}.` : "This order was cancelled."} {formatNaira(order.refundedKobo)} comes back to you: see below.
      </Alert>,
    );
  } else if (order.status === "CANCELLED") {
    notes.push(
      <Alert key="cancelled" tone="warning">
        This order was cancelled{order.cancelReason ? `: ${order.cancelReason}` : "."}
      </Alert>,
    );
  }

  if (refund && pay?.issue === "OVERPAID") {
    notes.push(
      <Alert key="over" tone="info">
        You sent {formatNaira(pay.amountReceivedKobo ?? 0)}, which is {refund} more than the order. It comes back to you: see below.
      </Alert>,
    );
  } else if (refund && pay?.issue === "UNDERPAID") {
    notes.push(
      <Alert key="under" tone="warning">
        You sent {formatNaira(pay.amountReceivedKobo ?? 0)}, less than the {formatNaira(pay.amountKobo)} needed, so we couldn&apos;t take the order. The {refund} comes back to you: see below.
      </Alert>,
    );
  } else if (refund && pay?.issue === "LATE") {
    notes.push(
      <Alert key="late" tone="warning">
        Your {refund} arrived after the account expired and the item had sold out. It comes back to you: see below.
      </Alert>,
    );
  }
  return notes.length > 0 ? <>{notes}</> : null;
}
