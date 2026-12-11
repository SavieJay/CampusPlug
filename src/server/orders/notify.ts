import { formatNaira } from "@/lib/money";
import type { NgPhone } from "@/lib/phone";
import type { DbLike } from "@/server/db";
import type { SmsProvider } from "@/server/providers/sms";
import type { SettleOutcome } from "@/server/payments/settle";

/**
 * Order texts (SMS). Sending is best-effort: a failed text never fails the order. Every message is
 * recorded in `Notification` with its outcome. Buyers get their tracking link; the supplier and reseller
 * learn about a sale once it's paid, or placed for pay on delivery.
 */
export type NotifyDeps = { db: DbLike; sms: SmsProvider; appUrl: string };

async function send(deps: NotifyDeps, to: { phone: string; userId?: string | null }, type: string, body: string, link?: string) {
  const row = await deps.db.notification.create({
    data: { userId: to.userId ?? null, phone: to.phone, channel: "SMS", type, title: type, body, link: link ?? null },
    select: { id: true },
  });
  try {
    await deps.sms.send({ to: to.phone as NgPhone, body, channel: "sms", transactional: true });
    await deps.db.notification.update({ where: { id: row.id }, data: { sentAt: new Date() } });
  } catch (err) {
    await deps.db.notification.update({ where: { id: row.id }, data: { error: (err as Error).message.slice(0, 300) } });
  }
}

export function trackingUrl(appUrl: string, token: string) {
  return `${appUrl}/o/${token}`;
}

async function orderForText(db: DbLike, orderId: string) {
  return db.order.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      code: true,
      trackingToken: true,
      buyerPhone: true,
      buyerUserId: true,
      paymentMethod: true,
      totalKobo: true,
      resellerEarningsKobo: true,
      storefront: { select: { name: true } },
      items: { select: { titleSnapshot: true, variantLabel: true, quantity: true } },
      supplier: { select: { user: { select: { id: true, phone: true } } } },
      reseller: { select: { user: { select: { id: true, phone: true } } } },
      payment: { select: { transferAccountNumber: true, transferBankName: true, expiresAt: true } },
    },
  });
}

function itemsText(items: { titleSnapshot: string; variantLabel: string; quantity: number }[]) {
  return items.map((i) => `${i.quantity} × ${i.titleSnapshot}${i.variantLabel !== "Default" ? ` (${i.variantLabel})` : ""}`).join(", ");
}

function lagosTime(d: Date) {
  return d.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });
}

/** Right after checkout: the buyer's tracking link (and how to pay); for pay on delivery, the sellers too. */
export async function notifyOrderPlaced(deps: NotifyDeps, orderId: string) {
  const o = await orderForText(deps.db, orderId);
  const link = trackingUrl(deps.appUrl, o.trackingToken);
  if (o.paymentMethod === "PAY_ON_DELIVERY") {
    await send(deps, { phone: o.buyerPhone, userId: o.buyerUserId }, "order.placed.buyer",
      `CampusPlug: order ${o.code} from ${o.storefront.name} is placed. Pay ${formatNaira(o.totalKobo)} in cash when you get it. Track it: ${link}`, link);
    await notifySellers(deps, o);
    return;
  }
  const pay = o.payment;
  const how = pay?.transferAccountNumber
    ? ` Transfer exactly ${formatNaira(o.totalKobo)} to ${pay.transferBankName} ${pay.transferAccountNumber}${pay.expiresAt ? ` by ${lagosTime(pay.expiresAt)}` : ""}.`
    : "";
  await send(deps, { phone: o.buyerPhone, userId: o.buyerUserId }, "order.placed.buyer",
    `CampusPlug: order ${o.code} from ${o.storefront.name}.${how} Track it: ${link}`, link);
}

async function notifySellers(deps: NotifyDeps, o: Awaited<ReturnType<typeof orderForText>>) {
  const what = itemsText(o.items);
  const cash = o.paymentMethod === "PAY_ON_DELIVERY" ? " (pay on delivery)" : "";
  await send(deps, { phone: o.supplier.user.phone, userId: o.supplier.user.id }, "order.new.supplier",
    `CampusPlug: new order ${o.code}${cash}: ${what}. Open CampusPlug to see it.`, `${deps.appUrl}/supplier`);
  await send(deps, { phone: o.reseller.user.phone, userId: o.reseller.user.id }, "order.new.reseller",
    `CampusPlug: you made a sale! ${o.code}: ${what}. You earn ${formatNaira(o.resellerEarningsKobo)} once it's delivered.`, `${deps.appUrl}/reseller`);
}

/** After a payment is applied (webhook, "I've paid" or the reconciliation job). */
export async function notifyPaymentOutcome(deps: NotifyDeps, outcome: SettleOutcome) {
  if (outcome.kind !== "paid" && outcome.kind !== "refund_due" && outcome.kind !== "expired") return;
  if (!outcome.orderId) return; // boosts: the supplier sees it on their dashboard
  const o = await orderForText(deps.db, outcome.orderId);
  const link = trackingUrl(deps.appUrl, o.trackingToken);
  const buyer = { phone: o.buyerPhone, userId: o.buyerUserId };
  if (outcome.kind === "paid") {
    const extra = outcome.refundDueKobo > 0 ? ` You paid ${formatNaira(outcome.refundDueKobo)} too much; we'll send it back.` : "";
    await send(deps, buyer, "order.paid.buyer", `CampusPlug: payment for ${o.code} received.${extra} The seller will confirm your order soon. Track it: ${link}`, link);
    await notifySellers(deps, o);
  } else if (outcome.kind === "refund_due") {
    const body =
      outcome.reason === "UNDERPAID"
        ? `CampusPlug: we got ${formatNaira(outcome.receivedKobo)} for ${o.code}, less than ${formatNaira(outcome.expectedKobo)}, so the order is cancelled. We'll send your ${formatNaira(outcome.receivedKobo)} back.`
        : outcome.reason === "EXTRA"
          ? `CampusPlug: we got another ${formatNaira(outcome.receivedKobo)} for ${o.code} that wasn't needed. We'll send it back.`
          : `CampusPlug: your ${formatNaira(outcome.receivedKobo)} for ${o.code} came after the order closed and it's no longer available. We'll send it back.`;
    await send(deps, buyer, "order.refund_due.buyer", `${body} Details: ${link}`, link);
  } else {
    await send(deps, buyer, "order.expired.buyer", `CampusPlug: order ${o.code} was cancelled because no payment arrived in time. You can order again any time: ${link}`, link);
  }
}
