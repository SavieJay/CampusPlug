import { availableActions, type FlowStatus } from "@/lib/order-flow";
import { ORDER_STATUS_LABEL } from "@/lib/order-quote";
import { DELIVERY_METHOD_LABEL } from "@/server/catalogue/delivery-rates";
import type { DbLike } from "@/server/db";
import { CANCEL_REASON_TEXT } from "@/server/payments/settle";
import { refundsForOrder } from "@/server/refunds/refunds";
import { disputeDeadline, DISPUTE_REASON_LABEL, DISPUTE_STATUS_LABEL } from "@/server/trust/disputes";
import { ratingState } from "@/server/trust/ratings";
import { CANCEL_TEXT, currentDeliveryCode } from "./fulfilment";

/** Tracking tokens are random base64url strings (`randomToken(24)` gives 32 characters). */
export const TRACKING_TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

/**
 * The buyer's view of an order, reached by its secret tracking link (D44). Holding the link is enough
 * to read it, like a receipt; it never shows the supplier, their price or the reseller's margin.
 */
export async function orderForTracking(db: DbLike, token: string, secret: string, now = new Date()) {
  if (!TRACKING_TOKEN.test(token)) return null;
  const o = await db.order.findUnique({
    where: { trackingToken: token },
    select: {
      id: true,
      code: true,
      status: true,
      buyerName: true,
      buyerPhone: true,
      paymentMethod: true,
      deliveryMethod: true,
      deliveryNote: true,
      deliveryFeeKobo: true,
      totalKobo: true,
      cancelReason: true,
      trackingNote: true,
      deliveryCodeHash: true,
      autoCompleteAt: true,
      refundedKobo: true,
      createdAt: true,
      paidAt: true,
      deliveredAt: true,
      completedAt: true,
      runnerId: true,
      dispute: { select: { reason: true, details: true, status: true, resolution: true, refundKobo: true, createdAt: true } },
      storefront: { select: { slug: true, name: true } },
      campus: { select: { shortName: true } },
      pickupPoint: { select: { name: true, description: true } },
      hostel: { select: { name: true } },
      items: { select: { titleSnapshot: true, variantLabel: true, quantity: true, unitPriceKobo: true, lineTotalKobo: true, imageUrl: true } },
      events: { orderBy: { createdAt: "asc" }, select: { toStatus: true, note: true, createdAt: true } },
      payment: {
        select: {
          id: true,
          reference: true,
          status: true,
          amountKobo: true,
          amountReceivedKobo: true,
          refundDueKobo: true,
          issue: true,
          transferAccountNumber: true,
          transferBankName: true,
          transferAccountName: true,
          expiresAt: true,
          provider: true,
        },
      },
    },
  });
  if (!o) return null;
  const [config, refunds, rating] = await Promise.all([
    db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { disputeWindowHours: true } }),
    refundsForOrder(db, o.id),
    ratingState(db, o, now),
  ]);
  const deadline = o.status === "DELIVERED" ? disputeDeadline(o.deliveredAt, config.disputeWindowHours) : null;
  const flow = { deliveryMethod: o.deliveryMethod, paymentMethod: o.paymentMethod };
  return {
    id: o.id,
    code: o.code,
    status: o.status,
    statusLabel: ORDER_STATUS_LABEL[o.status],
    buyerName: o.buyerName,
    /** For "we'll text a code to your phone ending 1234": never the whole number. */
    phoneLast4: o.buyerPhone.slice(-4),
    createdAt: o.createdAt,
    paidAt: o.paidAt,
    store: o.storefront,
    items: o.items.map((i) => ({ ...i, variantLabel: i.variantLabel === "Default" ? null : i.variantLabel })),
    deliveryFeeKobo: o.deliveryFeeKobo,
    totalKobo: o.totalKobo,
    paymentMethod: o.paymentMethod,
    delivery: {
      method: o.deliveryMethod,
      label: DELIVERY_METHOD_LABEL[o.deliveryMethod],
      campus: o.campus.shortName,
      place: o.pickupPoint ? `${o.pickupPoint.name}${o.pickupPoint.description ? ` (${o.pickupPoint.description})` : ""}` : (o.hostel?.name ?? null),
      note: o.deliveryNote,
    },
    /** The raw cancel code, so the page can show the reason in the buyer's language. */
    cancelReasonCode: o.cancelReason,
    cancelReason: o.cancelReason ? (CANCEL_TEXT[o.cancelReason] ?? CANCEL_REASON_TEXT[o.cancelReason] ?? o.cancelReason) : null,
    trackingNote: o.trackingNote,
    autoCompleteAt: o.autoCompleteAt,
    refundedKobo: o.refundedKobo,
    // Shown until the order is handed over, so the buyer can read it out (D52).
    deliveryCode: ["SUPPLIER_ACCEPTED", "PACKED", "OUT_FOR_DELIVERY", "READY_FOR_PICKUP"].includes(o.status) ? currentDeliveryCode(secret, o) : null,
    canConfirm: availableActions(o.status as FlowStatus, "buyer", flow).includes("buyer_confirm"),
    /** Until when the buyer can report a problem (D59), while they still can. */
    disputeUntil: deadline && deadline.getTime() > now.getTime() && !o.dispute ? deadline : null,
    dispute: o.dispute && {
      ...o.dispute,
      reasonLabel: DISPUTE_REASON_LABEL[o.dispute.reason],
      statusLabel: DISPUTE_STATUS_LABEL[o.dispute.status],
      canWithdraw: o.dispute.status === "OPEN" && availableActions(o.status as FlowStatus, "buyer", flow).includes("withdraw_dispute"),
    },
    // A tracking link can be forwarded: only the last 4 digits of the refund account leave the server.
    refunds: refunds.map((r) => ({ ...r, accountName: null, accountNumber: r.accountNumber ? `••••••${r.accountNumber.slice(-4)}` : null })),
    rating,
    payment: o.payment && {
      ...o.payment,
      accountName: o.payment.transferAccountName ?? "CampusPlug",
    },
    events: o.events.map((e) => ({ ...e, label: ORDER_STATUS_LABEL[e.toStatus] })),
  };
}
export type TrackedOrder = NonNullable<Awaited<ReturnType<typeof orderForTracking>>>;
