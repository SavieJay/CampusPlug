import { formatNaira } from "@/lib/money";
import { smsSafe } from "@/lib/sms-text";
import type { NgPhone } from "@/lib/phone";
import type { DbLike } from "@/server/db";
import type { SmsProvider } from "@/server/providers/sms";
import type { SettleOutcome } from "@/server/payments/settle";
import type { Transition } from "./fulfilment";

/**
 * Order texts (SMS). Sending is best-effort: a failed text never fails the order. Every message is
 * recorded in `Notification` with its outcome. Buyers get their tracking link; the supplier and reseller
 * learn about a sale once it's paid, or placed for pay on delivery.
 */
export type NotifyDeps = { db: DbLike; sms: SmsProvider; appUrl: string };

async function send(deps: NotifyDeps, to: { phone: string; userId?: string | null }, type: string, body: string, link?: string, opts: { code?: string } = {}) {
  const row = await deps.db.notification.create({
    data: { userId: to.userId ?? null, phone: to.phone, channel: "SMS", type, title: type, body, link: link ?? null },
    select: { id: true },
  });
  try {
    await deps.sms.send({ to: to.phone as NgPhone, body, channel: "sms", transactional: true, ...(opts.code ? { otpCode: opts.code } : {}) });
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
      id: true,
      code: true,
      trackingToken: true,
      deliveryMethod: true,
      trackingNote: true,
      cancelReason: true,
      itemsMarginKobo: true,
      supplierEarningsKobo: true,
      pickupPoint: { select: { name: true } },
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
  return items.map((i) => `${i.quantity} × ${smsSafe(i.titleSnapshot)}${i.variantLabel !== "Default" ? ` (${smsSafe(i.variantLabel, 20)})` : ""}`).join(", ");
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
      `CampusPlug: order ${o.code} from ${smsSafe(o.storefront.name)} is placed. Pay ${formatNaira(o.totalKobo)} in cash when you get it. Track it: ${link}`, link);
    await notifySellers(deps, o);
    return;
  }
  const pay = o.payment;
  const how = pay?.transferAccountNumber
    ? ` Pay only into this CampusPlug account: transfer exactly ${formatNaira(o.totalKobo)} to ${pay.transferBankName} ${pay.transferAccountNumber}${pay.expiresAt ? ` by ${lagosTime(pay.expiresAt)}` : ""}.`
    : "";
  await send(deps, { phone: o.buyerPhone, userId: o.buyerUserId }, "order.placed.buyer",
    `CampusPlug: order ${o.code} from ${smsSafe(o.storefront.name)}.${how} Track it: ${link}`, link);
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

/** After a supplier, runner, buyer or the system moves an order on (M5). */
export async function notifyTransition(deps: NotifyDeps, t: Transition) {
  const o = await orderForText(deps.db, t.orderId);
  const link = trackingUrl(deps.appUrl, o.trackingToken);
  const buyer = { phone: o.buyerPhone, userId: o.buyerUserId };
  const supplier = { phone: o.supplier.user.phone, userId: o.supplier.user.id };
  const reseller = { phone: o.reseller.user.phone, userId: o.reseller.user.id };
  const supplierLink = `${deps.appUrl}/supplier/orders/${o.id}`;
  switch (t.to) {
    case "SUPPLIER_ACCEPTED":
      if (t.deliveryCode) {
        // The code first, so it's the first 6-digit number in the text.
        await send(deps, buyer, "order.accepted.buyer",
          `CampusPlug: your delivery code is ${t.deliveryCode}. The seller accepted order ${o.code}. Give the code only when you have your order in hand. Track it: ${link}`,
          link, { code: t.deliveryCode });
      }
      return;
    case "OUT_FOR_DELIVERY":
    case "READY_FOR_PICKUP": {
      const where =
        t.to === "READY_FOR_PICKUP"
          ? `is ready for you at ${o.pickupPoint?.name ?? "the pickup point"}`
          : o.deliveryMethod === "SUPPLIER_ARRANGED"
            ? // The courier note stays on the tracking page: free text with numbers in it doesn't go into our SMS.
              `has been sent${o.trackingNote ? " (courier details on your tracking page)" : ""}`
            : "is on its way to you";
      await send(deps, buyer, "order.dispatched.buyer", `CampusPlug: order ${o.code} ${where}. Have your delivery code ready. Details: ${link}`, link);
      return;
    }
    case "DELIVERED":
      await send(deps, buyer, "order.delivered.buyer",
        `CampusPlug: the seller says order ${o.code} was delivered. Got it? Confirm here: ${link}. If you didn't, tell us on that page before it completes.`, link);
      return;
    case "COMPLETED": {
      const pod = o.paymentMethod === "PAY_ON_DELIVERY";
      await send(deps, supplier, "order.completed.supplier",
        pod
          ? `CampusPlug: order ${o.code} is complete. The reseller's ${formatNaira(o.itemsMarginKobo)} profit was taken from your balance (you collected the cash).`
          : `CampusPlug: order ${o.code} is complete. ${formatNaira(o.supplierEarningsKobo)} was added to your balance.`,
        supplierLink);
      await send(deps, reseller, "order.completed.reseller",
        `CampusPlug: order ${o.code} is complete. You earned ${formatNaira(o.resellerEarningsKobo)}; it's in your balance.`, `${deps.appUrl}/payouts`);
      if (t.action === "auto_complete") {
        await send(deps, buyer, "order.completed.buyer", `CampusPlug: order ${o.code} is complete. Thanks for buying from ${smsSafe(o.storefront.name)}!`, link);
      }
      return;
    }
    case "REFUNDED":
    case "CANCELLED": {
      const why = t.action === "accept_timeout" ? "the seller didn't confirm it in time" : "the seller couldn't fill it";
      const money = t.to === "REFUNDED" && t.refundedKobo ? ` We'll send your ${formatNaira(t.refundedKobo)} back.` : "";
      await send(deps, buyer, "order.cancelled.buyer", `CampusPlug: sorry, order ${o.code} was cancelled because ${why}.${money} Details: ${link}`, link);
      await send(deps, reseller, "order.cancelled.reseller", `CampusPlug: order ${o.code} was cancelled because ${why}.`, `${deps.appUrl}/reseller/orders`);
      if (t.action === "accept_timeout") {
        await send(deps, supplier, "order.timeout.supplier", `CampusPlug: order ${o.code} was cancelled because it wasn't accepted in time.`, supplierLink);
      }
      return;
    }
    default:
      return;
  }
}

/** Tells a runner they've been given a delivery. */
export async function notifyRunnerAssigned(deps: NotifyDeps, orderId: string) {
  const o = await deps.db.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { code: true, campus: { select: { shortName: true } }, supplier: { select: { businessName: true } }, runner: { select: { user: { select: { id: true, phone: true } } } } },
  });
  if (!o.runner) return;
  await send(deps, { phone: o.runner.user.phone, userId: o.runner.user.id }, "order.runner.assigned",
    `CampusPlug: ${smsSafe(o.supplier.businessName)} asked you to deliver order ${o.code} on ${o.campus.shortName}. Open CampusPlug for the details.`, `${deps.appUrl}/runner`);
}

/** A payout reached the bank, or failed and went back to the balance. */
export async function notifyPayout(deps: NotifyDeps, payoutId: string) {
  const p = await deps.db.payout.findUniqueOrThrow({
    where: { id: payoutId },
    select: { status: true, amountKobo: true, user: { select: { id: true, phone: true } }, bankAccount: { select: { bankName: true, accountNumber: true } } },
  });
  const account = `${p.bankAccount.bankName} ••••${p.bankAccount.accountNumber.slice(-4)}`;
  if (p.status === "PAID") {
    await send(deps, { phone: p.user.phone, userId: p.user.id }, "payout.paid", `CampusPlug: ${formatNaira(p.amountKobo)} has been sent to your ${account}.`, `${deps.appUrl}/payouts`);
  } else if (p.status === "FAILED" || p.status === "REVERSED") {
    await send(deps, { phone: p.user.phone, userId: p.user.id }, "payout.failed",
      `CampusPlug: we couldn't send ${formatNaira(p.amountKobo)} to your ${account}. It's back in your balance. Check your bank details and try again.`, `${deps.appUrl}/payouts`);
  }
}

/** A buyer reported a problem, took it back, or an admin decided it (D59). */
export async function notifyDispute(deps: NotifyDeps, change: { orderId: string; kind: "opened" | "withdrawn" | "resolved"; refundKobo: number; outcome?: "release" | "partial_refund" | "refund" }) {
  const o = await orderForText(deps.db, change.orderId);
  const link = trackingUrl(deps.appUrl, o.trackingToken);
  const buyer = { phone: o.buyerPhone, userId: o.buyerUserId };
  const supplier = { phone: o.supplier.user.phone, userId: o.supplier.user.id };
  const reseller = { phone: o.reseller.user.phone, userId: o.reseller.user.id };
  const supplierLink = `${deps.appUrl}/supplier/orders/${o.id}`;
  if (change.kind === "opened") {
    await send(deps, buyer, "dispute.opened.buyer", `CampusPlug: we've got your report on order ${o.code}. We'll look into it and text you. Details: ${link}`, link);
    await send(deps, supplier, "dispute.opened.supplier", `CampusPlug: the buyer reported a problem with order ${o.code}. Payment is on hold while we look into it. Give your side: ${supplierLink}`, supplierLink);
    await send(deps, reseller, "dispute.opened.reseller", `CampusPlug: the buyer reported a problem with order ${o.code}. Your earnings wait until we've looked into it.`, `${deps.appUrl}/reseller/orders`);
    return;
  }
  if (change.kind === "withdrawn" || change.outcome === "release") {
    const why = change.kind === "withdrawn" ? "the buyer withdrew their report" : "we reviewed it and the order stands";
    if (change.kind === "resolved") await send(deps, buyer, "dispute.released.buyer", `CampusPlug: we've reviewed order ${o.code} and closed your report. The seller has been paid. Details: ${link}`, link);
    await send(deps, supplier, "dispute.released.supplier", `CampusPlug: order ${o.code} is complete (${why}). Your earnings are in your balance.`, supplierLink);
    await send(deps, reseller, "dispute.released.reseller", `CampusPlug: order ${o.code} is complete (${why}). You earned ${formatNaira(o.resellerEarningsKobo)}.`, `${deps.appUrl}/payouts`);
    return;
  }
  const amount = formatNaira(change.refundKobo);
  await send(deps, buyer, "dispute.refund.buyer", `CampusPlug: we've reviewed order ${o.code}: ${amount} will be refunded to you. Tell us where to send it: ${link}`, link);
  const what = change.outcome === "refund" ? `the buyer gets all ${amount} back` : `the buyer gets ${amount} back`;
  await send(deps, supplier, "dispute.refund.supplier", `CampusPlug: we've reviewed order ${o.code}: ${what}. Details: ${supplierLink}`, supplierLink);
  await send(deps, reseller, "dispute.refund.reseller", `CampusPlug: we've reviewed order ${o.code}: ${what}.`, `${deps.appUrl}/reseller/orders`);
}

/** A refund reached the buyer's bank, or didn't. */
export async function notifyRefund(deps: NotifyDeps, refundId: string) {
  const r = await deps.db.refund.findUniqueOrThrow({
    where: { id: refundId },
    select: { status: true, amountKobo: true, buyerPhone: true, bankName: true, accountNumber: true, order: { select: { trackingToken: true, code: true } } },
  });
  const link = r.order ? trackingUrl(deps.appUrl, r.order.trackingToken) : undefined;
  const account = r.bankName && r.accountNumber ? `${r.bankName} ••••${r.accountNumber.slice(-4)}` : "your account";
  const what = r.order ? ` for order ${r.order.code}` : "";
  if (r.status === "SENT") {
    await send(deps, { phone: r.buyerPhone }, "refund.sent", `CampusPlug: your refund of ${formatNaira(r.amountKobo)}${what} has been sent to ${account}.`, link);
  } else if (r.status === "OWED") {
    await send(deps, { phone: r.buyerPhone }, "refund.failed",
      `CampusPlug: we couldn't send your ${formatNaira(r.amountKobo)} refund${what} to ${account}. Check the details and try again${link ? `: ${link}` : "."}`, link);
  }
}

/** The outcome of an identity check that needed an admin. */
export async function notifyKycDecision(deps: NotifyDeps, userId: string, status: "VERIFIED" | "REJECTED") {
  const u = await deps.db.user.findUniqueOrThrow({ where: { id: userId }, select: { phone: true } });
  const body =
    status === "VERIFIED"
      ? "CampusPlug: your identity is verified. You can now withdraw your supplier earnings."
      : "CampusPlug: we couldn't verify your identity. Open CampusPlug to see why and try again.";
  await send(deps, { phone: u.phone, userId }, `kyc.${status.toLowerCase()}`, body, `${deps.appUrl}/supplier/verify`);
}

/** An admin approved or turned down a supplier's payout account (D72). */
export async function notifyAccountReview(deps: NotifyDeps, userId: string, status: "APPROVED" | "REJECTED") {
  const u = await deps.db.user.findUniqueOrThrow({ where: { id: userId }, select: { phone: true } });
  const body =
    status === "APPROVED"
      ? "CampusPlug: your bank account is approved for supplier earnings. You can withdraw now."
      : "CampusPlug: we couldn't approve your bank account for supplier earnings. Open CampusPlug to see why.";
  await send(deps, { phone: u.phone, userId }, `bank_account.${status.toLowerCase()}`, body, `${deps.appUrl}/payouts`);
}
