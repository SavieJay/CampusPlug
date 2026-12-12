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
import type { Translator } from "@/lib/i18n";
import { formatNaira } from "@/lib/money";
import { db } from "@/server/db";
import { getT } from "@/server/i18n";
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
  const [order, { t, locale }] = await Promise.all([orderForTracking(db, token, env().AUTH_SECRET, new Date()), getT()]);
  if (!order) notFound();

  const pay = order.payment;
  const waitingForTransfer =
    order.status === "PENDING_PAYMENT" && pay?.status === "INITIALIZED" && pay.transferAccountNumber && pay.transferBankName && pay.expiresAt;

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm text-stone-500">
          {t("order.label")}{" "}
          <span className="font-mono font-semibold text-stone-800" data-testid="order-code">
            {order.code}
          </span>{" "}
          {t("order.from")}{" "}
          <Link href={`/s/${order.store.slug}`} className="font-semibold text-brand-700">
            {order.store.name}
          </Link>
        </p>
        <h1 className="text-2xl font-bold" data-testid="order-status">
          {t(`status.${order.status}`)}
        </h1>
      </div>

      <StatusMessage order={order} t={t} />

      {order.deliveryCode && (
        <Card className="space-y-1 bg-brand-50 ring-brand-200">
          <h2 className="font-bold">{t("order.deliveryCodeTitle")}</h2>
          <p className="font-mono text-3xl font-bold tracking-[0.3em] text-brand-900" data-testid="delivery-code">
            {order.deliveryCode}
          </p>
          <p className="text-sm text-stone-700">{t("order.deliveryCodeBody")}</p>
        </Card>
      )}

      {order.canConfirm && <ConfirmReceived token={token} delivered={order.status === "DELIVERED"} locale={locale} />}

      {order.disputeUntil && <ReportProblem token={token} until={dateTime.format(order.disputeUntil)} locale={locale} />}

      {order.dispute && (
        <Card className="space-y-2" data-testid="dispute">
          <h2 className="font-bold">{t("order.problemTitle")}</h2>
          <p>
            <Badge tone={order.dispute.status === "OPEN" ? "accent" : "neutral"}>{t(`dispute.status.${order.dispute.status}`)}</Badge> {t(`dispute.reason.${order.dispute.reason}`)}
          </p>
          <p className="text-sm whitespace-pre-line text-stone-700">{order.dispute.details}</p>
          {order.dispute.resolution && <p className="text-sm text-stone-700">{t("order.campusPlugSays", { text: order.dispute.resolution })}</p>}
          {order.dispute.canWithdraw && <WithdrawProblem token={token} locale={locale} />}
        </Card>
      )}

      {order.refunds.length > 0 && (
        <RefundPanel
          token={token}
          phoneHint={t("order.phoneHint", { last4: order.phoneLast4 })}
          refunds={order.refunds.map((r) => ({ ...r, sentAt: r.sentAt?.toISOString() ?? null }))}
          locale={locale}
        />
      )}

      {order.rating.canRate && <RateOrder token={token} hasRunner={order.rating.hasRunner} locale={locale} />}
      {order.rating.rated && (
        <p className="text-center text-sm text-stone-600">
          {t("order.rated", { stars: "★".repeat(order.rating.rated.stars) + "☆".repeat(5 - order.rating.rated.stars) })}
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
          locale={locale}
        />
      )}

      <Card className="space-y-3">
        <h2 className="font-bold">{t("order.whatYouOrdered")}</h2>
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
            <dt>{t("order.delivery")}</dt>
            <dd className="tabular-nums">{order.deliveryFeeKobo === 0 ? t("order.free") : formatNaira(order.deliveryFeeKobo)}</dd>
          </div>
          <div className="flex justify-between text-lg font-bold">
            <dt>{t("order.total")}</dt>
            <dd className="tabular-nums">{formatNaira(order.totalKobo)}</dd>
          </div>
          <div className="flex justify-between text-sm text-stone-600">
            <dt>{t("order.payment")}</dt>
            <dd>{order.paymentMethod === "PAY_ON_DELIVERY" ? t("order.cash") : t("order.transfer")}</dd>
          </div>
        </dl>
      </Card>

      <Card className="space-y-1">
        <h2 className="font-bold">{t("order.delivery")}</h2>
        <p>
          {t(`delivery.${order.delivery.method}`)} · {order.delivery.campus}
        </p>
        {order.delivery.place && <p className="text-stone-600">{order.delivery.place}</p>}
        {order.delivery.note && <p className="text-stone-600">{order.delivery.note}</p>}
        {order.trackingNote && <p className="text-stone-600">{t("order.sent", { note: order.trackingNote })}</p>}
        <p className="text-sm text-stone-500">{t("order.for", { name: order.buyerName })}</p>
      </Card>

      <Card className="space-y-2">
        <h2 className="font-bold">{t("order.updates")}</h2>
        <ol className="space-y-2">
          {[...order.events].reverse().map((e, n) => (
            <li key={n} className="flex items-start justify-between gap-3 text-[15px]">
              <span>
                {t(`status.${e.toStatus}`)}
                {e.note && <span className="block text-sm text-stone-500">{e.note}</span>}
              </span>
              <time dateTime={e.createdAt.toISOString()} className="shrink-0 text-sm text-stone-500">
                {dateTime.format(e.createdAt)}
              </time>
            </li>
          ))}
        </ol>
      </Card>

      <p className="text-center text-xs text-stone-500">{t("order.keepPrivate")}</p>
    </div>
  );
}

/** Cancel codes with a fixed buyer-facing reason in the dictionary (`cancel.*`). */
const CANCEL_CODES = [
  "supplier_declined",
  "accept_timeout",
  "supplier_cancelled",
  "dispute_refunded",
  "payment_expired",
  "underpaid",
  "payment_not_started",
] as const;

function cancelReasonText(order: TrackedOrder, t: Translator): string | null {
  const code = CANCEL_CODES.find((c) => c === order.cancelReasonCode);
  return code ? t(`cancel.${code}`) : order.cancelReason;
}

function StatusMessage({ order, t }: { order: TrackedOrder; t: Translator }) {
  const pay = order.payment;
  const refund = pay && pay.refundDueKobo > 0 ? formatNaira(pay.refundDueKobo) : null;
  const cancelReason = cancelReasonText(order, t);
  const notes: React.ReactNode[] = [];

  if (order.status === "PLACED") {
    notes.push(
      <Alert key="pod" tone="info">
        {t("order.msg.placed", { total: formatNaira(order.totalKobo) })}
      </Alert>,
    );
  } else if (order.status === "PAID_ESCROW") {
    notes.push(
      <Alert key="paid" tone="success">
        <Badge tone="brand">{t("status.PAID_ESCROW")}</Badge> {t("order.msg.paid")}
      </Alert>,
    );
  } else if (order.status === "SUPPLIER_ACCEPTED" || order.status === "PACKED") {
    notes.push(
      <Alert key="accepted" tone="success">
        {t("order.msg.accepted")}
      </Alert>,
    );
  } else if (order.status === "OUT_FOR_DELIVERY" || order.status === "READY_FOR_PICKUP") {
    notes.push(
      <Alert key="moving" tone="info">
        {order.status === "READY_FOR_PICKUP" ? t("order.msg.atPickup") : t("order.msg.onWay")}
        {order.paymentMethod === "PAY_ON_DELIVERY" ? t("order.msg.haveCash", { total: formatNaira(order.totalKobo) }) : ""}
      </Alert>,
    );
  } else if (order.status === "DELIVERED" && order.autoCompleteAt) {
    notes.push(
      <Alert key="delivered" tone="info">
        {t("order.msg.delivered", { date: dateTime.format(order.autoCompleteAt) })}
      </Alert>,
    );
  } else if (order.status === "DISPUTED") {
    notes.push(
      <Alert key="disputed" tone="info">
        {t("order.msg.disputed")}
      </Alert>,
    );
  } else if (order.status === "COMPLETED") {
    notes.push(
      <Alert key="done" tone="success">
        {t("order.msg.completed")}
      </Alert>,
    );
  } else if (order.status === "REFUNDED") {
    notes.push(
      <Alert key="refunded" tone="warning">
        {cancelReason ? `${cancelReason}.` : t("order.msg.cancelled")} {t("order.msg.refundBack", { amount: formatNaira(order.refundedKobo) })}
      </Alert>,
    );
  } else if (order.status === "CANCELLED") {
    notes.push(
      <Alert key="cancelled" tone="warning">
        {cancelReason ? t("order.msg.cancelledWhy", { reason: cancelReason }) : t("order.msg.cancelled")}
      </Alert>,
    );
  }

  if (refund && pay?.issue === "OVERPAID") {
    notes.push(
      <Alert key="over" tone="info">
        {t("order.msg.overpaid", { sent: formatNaira(pay.amountReceivedKobo ?? 0), extra: refund })}
      </Alert>,
    );
  } else if (refund && pay?.issue === "UNDERPAID") {
    notes.push(
      <Alert key="under" tone="warning">
        {t("order.msg.underpaid", { sent: formatNaira(pay.amountReceivedKobo ?? 0), needed: formatNaira(pay.amountKobo), refund })}
      </Alert>,
    );
  } else if (refund && pay?.issue === "LATE") {
    notes.push(
      <Alert key="late" tone="warning">
        {t("order.msg.late", { refund })}
      </Alert>,
    );
  }
  return notes.length > 0 ? <>{notes}</> : null;
}
