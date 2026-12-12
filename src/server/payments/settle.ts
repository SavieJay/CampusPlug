import type { Kobo } from "@/lib/money";
import { credit, debit, platformAccount, postLedger } from "@/server/ledger/post";
import type { Db, DbTx } from "@/server/db";
import type { VerifiedPayment } from "@/server/providers/payments";
import { recordRefundOwed } from "@/server/refunds/refunds";

/**
 * What happens when a provider confirms money arrived (DECISIONS D46). Always called with the result of
 * asking the provider directly, never with a webhook's word alone. Safe to call any number of times
 * for the same payment: the payment row is locked and every ledger posting is keyed.
 *
 *   exact or more   → order paid (escrow holds the asked amount; any excess is owed back to the buyer)
 *   less            → order cancelled, everything received is owed back
 *   after expiry    → the order comes back if its stock is still there; otherwise a refund is owed
 *   more, later     → money arriving on a payment already settled (a top-up after underpaying, a second
 *                     transfer) is owed back too
 */
export type SettleOutcome =
  | { kind: "pending" | "unchanged" }
  | { kind: "expired"; orderId: string | null; boostId: string | null }
  | { kind: "paid"; orderId: string | null; boostId: string | null; late: boolean; refundDueKobo: Kobo }
  | { kind: "refund_due"; reason: "UNDERPAID" | "LATE" | "EXTRA"; orderId: string | null; boostId: string | null; receivedKobo: Kobo; expectedKobo: Kobo };

/** A payment window this long past its expiry, with nothing received, is closed. */
export const EXPIRY_GRACE_MS = 2 * 60 * 1000;

export async function applyVerifiedPayment(db: Db, paymentId: string, verified: VerifiedPayment, now = new Date()): Promise<SettleOutcome> {
  return db.$transaction(async (tx) => {
    await lockPayment(tx, paymentId);
    const payment = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: {
        id: true,
        reference: true,
        purpose: true,
        status: true,
        buyerPhone: true,
        amountKobo: true,
        amountReceivedKobo: true,
        issue: true,
        expiresAt: true,
        orders: { select: { id: true, status: true, cancelReason: true } },
        boosts: { select: { id: true, status: true, productId: true, durationHours: true, priceKobo: true } },
      },
    });
    const order = payment.orders[0] ?? null;
    const boost = payment.boosts[0] ?? null;
    const received = verified.status === "succeeded" ? verified.amountReceivedKobo : 0;

    if (received <= 0) {
      await tx.payment.update({ where: { id: payment.id }, data: { lastVerifiedAt: now } });
      const closed = verified.status === "failed" || verified.status === "expired";
      const overdue = payment.expiresAt !== null && now.getTime() >= payment.expiresAt.getTime() + EXPIRY_GRACE_MS;
      if (payment.status === "INITIALIZED" && (closed || overdue)) {
        await expireInTx(tx, payment.id, now);
        return { kind: "expired", orderId: order?.id ?? null, boostId: boost?.id ?? null };
      }
      return { kind: "pending" };
    }

    // Money arrived. Only an open payment, or one we closed for lack of payment, can still be applied.
    if (payment.status !== "INITIALIZED" && payment.status !== "ABANDONED") {
      // Already settled: anything received on top of what we recorded goes back (providers report a running total).
      const before = payment.amountReceivedKobo ?? 0;
      if ((payment.status !== "SUCCEEDED" && payment.status !== "FAILED") || received <= before) return { kind: "unchanged" };
      const extra = received - before;
      await postLedger(tx, {
        type: "REFUND",
        idempotencyKey: `refund-extra:${payment.reference}:${received}`,
        description: `Extra ${extra} kobo on ${payment.reference}: goes back`,
        paymentId: payment.id,
        orderId: order?.id,
        boostId: boost?.id,
        lines: [debit(platformAccount("BUYER_PAYMENTS"), extra), credit(platformAccount("REFUNDS"), extra)],
      });
      await tx.payment.update({
        where: { id: payment.id },
        data: { amountReceivedKobo: received, refundDueKobo: { increment: extra }, issue: payment.issue ?? "OVERPAID", lastVerifiedAt: now },
      });
      await recordRefundOwed(tx, { orderId: order?.id, paymentId: payment.id, buyerPhone: payment.buyerPhone, amountKobo: extra, reason: "overpaid", bumpPayment: false });
      return { kind: "refund_due", reason: "EXTRA", orderId: order?.id ?? null, boostId: boost?.id ?? null, receivedKobo: extra, expectedKobo: 0 };
    }
    const late = payment.status === "ABANDONED";
    const paidAt = verified.paidAt ?? now;
    const common = {
      amountReceivedKobo: received,
      providerTransactionId: verified.providerTransactionId,
      gatewayFeeKobo: verified.feeKobo,
      paidAt,
      lastVerifiedAt: now,
    };
    if (verified.feeKobo && verified.feeKobo > 0) {
      await postLedger(tx, {
        type: "ADJUSTMENT",
        idempotencyKey: `gateway-fee:${payment.reference}`,
        description: `Processing fee on ${payment.reference}`,
        paymentId: payment.id,
        orderId: order?.id,
        boostId: boost?.id,
        lines: [debit(platformAccount("GATEWAY_FEES"), verified.feeKobo), credit(platformAccount("BUYER_PAYMENTS"), verified.feeKobo)],
      });
    }

    const owe = async (reason: "UNDERPAID" | "LATE"): Promise<SettleOutcome> => {
      await tx.payment.update({ where: { id: payment.id }, data: { ...common, status: "FAILED", issue: reason, refundDueKobo: received } });
      await postLedger(tx, {
        type: "REFUND",
        idempotencyKey: `refund-due:${payment.reference}`,
        description: reason === "UNDERPAID" ? `Underpaid ${payment.reference}: all of it goes back` : `Late payment ${payment.reference}: goes back`,
        paymentId: payment.id,
        orderId: order?.id,
        boostId: boost?.id,
        lines: [debit(platformAccount("BUYER_PAYMENTS"), received), credit(platformAccount("REFUNDS"), received)],
      });
      await recordRefundOwed(tx, { orderId: order?.id, paymentId: payment.id, buyerPhone: payment.buyerPhone, amountKobo: received, reason: reason === "UNDERPAID" ? "underpaid" : "late", bumpPayment: false });
      if (order?.status === "PENDING_PAYMENT") await cancelOrder(tx, order.id, "underpaid", now);
      if (boost?.status === "PENDING_PAYMENT") await tx.productBoost.update({ where: { id: boost.id }, data: { status: "CANCELLED" } });
      return { kind: "refund_due", reason, orderId: order?.id ?? null, boostId: boost?.id ?? null, receivedKobo: received, expectedKobo: payment.amountKobo };
    };

    if (received < payment.amountKobo) return owe("UNDERPAID");

    const excess = received - payment.amountKobo;
    if (payment.purpose === "ORDER") {
      if (!order) throw new Error(`order payment ${payment.reference} has no order`);
      const open = order.status === "PENDING_PAYMENT";
      const revivable = order.status === "CANCELLED" && order.cancelReason === "payment_expired" && (await reserveStock(tx, order.id));
      if (!open && !revivable) return owe("LATE");
      await tx.order.update({ where: { id: order.id }, data: { status: "PAID_ESCROW", paidAt, cancelledAt: null, cancelReason: null } });
      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          fromStatus: order.status,
          toStatus: "PAID_ESCROW",
          actorType: "SYSTEM",
          note: revivable ? "Payment arrived after the window closed; the order is back on" : "Payment received",
          meta: { reference: payment.reference, receivedKobo: received },
        },
      });
      await postLedger(tx, {
        type: "PAYMENT_CAPTURED",
        idempotencyKey: `capture:${payment.reference}`,
        description: `Order payment ${payment.reference}`,
        paymentId: payment.id,
        orderId: order.id,
        lines: [
          debit(platformAccount("BUYER_PAYMENTS"), received),
          credit(platformAccount("ESCROW"), payment.amountKobo),
          credit(platformAccount("REFUNDS"), excess),
        ],
      });
    } else {
      if (!boost) throw new Error(`boost payment ${payment.reference} has no boost`);
      const product = await tx.product.findUnique({ where: { id: boost.productId }, select: { status: true } });
      const usable = boost.status === "PENDING_PAYMENT" || boost.status === "CANCELLED";
      if (!usable || !product || product.status === "REMOVED") return owe("LATE");
      // A boost bought while another runs starts when that one ends.
      const running = await tx.productBoost.findFirst({
        where: { productId: boost.productId, status: "ACTIVE", endsAt: { gt: now } },
        orderBy: { endsAt: "desc" },
        select: { endsAt: true },
      });
      const startsAt = running?.endsAt ?? now;
      await tx.productBoost.update({
        where: { id: boost.id },
        data: { status: "ACTIVE", startsAt, endsAt: new Date(startsAt.getTime() + boost.durationHours * 3_600_000) },
      });
      await postLedger(tx, {
        type: "BOOST_PURCHASED",
        idempotencyKey: `boost:${boost.id}`,
        description: `Boost ${payment.reference}`,
        paymentId: payment.id,
        boostId: boost.id,
        lines: [
          debit(platformAccount("BUYER_PAYMENTS"), received),
          credit(platformAccount("PLATFORM_REVENUE"), boost.priceKobo),
          credit(platformAccount("REFUNDS"), received - boost.priceKobo),
        ],
      });
    }

    await tx.payment.update({
      where: { id: payment.id },
      data: { ...common, status: "SUCCEEDED", refundDueKobo: excess, issue: excess > 0 ? "OVERPAID" : null },
    });
    await recordRefundOwed(tx, { orderId: order?.id, paymentId: payment.id, buyerPhone: payment.buyerPhone, amountKobo: excess, reason: "overpaid", bumpPayment: false });
    return { kind: "paid", orderId: order?.id ?? null, boostId: boost?.id ?? null, late, refundDueKobo: excess };
  });
}

/**
 * Closes an open payment with nothing received: the order is cancelled and its stock goes back, or the
 * boost is cancelled. Money that turns up later is handled by `applyVerifiedPayment` as a late payment.
 */
export async function expireInTx(tx: DbTx, paymentId: string, now: Date) {
  const payment = await tx.payment.update({
    where: { id: paymentId },
    data: { status: "ABANDONED" },
    select: { orders: { select: { id: true, status: true } }, boosts: { select: { id: true, status: true } } },
  });
  for (const order of payment.orders) if (order.status === "PENDING_PAYMENT") await cancelOrder(tx, order.id, "payment_expired", now);
  for (const boost of payment.boosts) if (boost.status === "PENDING_PAYMENT") await tx.productBoost.update({ where: { id: boost.id }, data: { status: "CANCELLED" } });
}

export async function lockPayment(tx: DbTx, paymentId: string) {
  await tx.$queryRaw`SELECT 1 FROM "Payment" WHERE "id" = ${paymentId} FOR UPDATE`;
}

export const CANCEL_REASON_TEXT: Record<string, string> = {
  payment_expired: "No payment arrived in time",
  underpaid: "Less than the full amount was paid",
  payment_not_started: "The payment couldn't be started",
};

/** Cancels an order that hasn't been paid and puts its stock back. */
export async function cancelOrder(tx: DbTx, orderId: string, reason: keyof typeof CANCEL_REASON_TEXT, now: Date) {
  const order = await tx.order.update({
    where: { id: orderId },
    data: { status: "CANCELLED", cancelledAt: now, cancelReason: reason },
    select: { items: { select: { variantId: true, quantity: true } } },
  });
  for (const item of order.items) {
    await tx.productVariant.update({ where: { id: item.variantId }, data: { stock: { increment: item.quantity } } });
  }
  await tx.orderEvent.create({
    data: { orderId, fromStatus: "PENDING_PAYMENT", toStatus: "CANCELLED", actorType: "SYSTEM", note: CANCEL_REASON_TEXT[reason] ?? reason },
  });
}

/** Takes an order's quantities out of stock again (for a late payment). All or nothing. */
async function reserveStock(tx: DbTx, orderId: string): Promise<boolean> {
  const items = await tx.orderItem.findMany({ where: { orderId }, select: { variantId: true, quantity: true } });
  const taken: typeof items = [];
  for (const item of items) {
    const { count } = await tx.productVariant.updateMany({
      where: { id: item.variantId, isActive: true, stock: { gte: item.quantity }, product: { status: "ACTIVE" } },
      data: { stock: { decrement: item.quantity } },
    });
    if (count === 0) {
      for (const t of taken) await tx.productVariant.update({ where: { id: t.variantId }, data: { stock: { increment: t.quantity } } });
      return false;
    }
    taken.push(item);
  }
  return true;
}
