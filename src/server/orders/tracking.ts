import { ORDER_STATUS_LABEL } from "@/lib/order-quote";
import { DELIVERY_METHOD_LABEL } from "@/server/catalogue/delivery-rates";
import type { DbLike } from "@/server/db";
import { CANCEL_REASON_TEXT } from "@/server/payments/settle";

/** Tracking tokens are random base64url strings (`randomToken(24)` gives 32 characters). */
export const TRACKING_TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

/**
 * The buyer's view of an order, reached by its secret tracking link (D44). Holding the link is enough
 * to read it, like a receipt; it never shows the supplier, their price or the reseller's margin.
 */
export async function orderForTracking(db: DbLike, token: string) {
  if (!TRACKING_TOKEN.test(token)) return null;
  const o = await db.order.findUnique({
    where: { trackingToken: token },
    select: {
      id: true,
      code: true,
      status: true,
      buyerName: true,
      paymentMethod: true,
      deliveryMethod: true,
      deliveryNote: true,
      deliveryFeeKobo: true,
      totalKobo: true,
      cancelReason: true,
      createdAt: true,
      paidAt: true,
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
  return {
    id: o.id,
    code: o.code,
    status: o.status,
    statusLabel: ORDER_STATUS_LABEL[o.status],
    buyerName: o.buyerName,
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
    cancelReason: o.cancelReason ? (CANCEL_REASON_TEXT[o.cancelReason] ?? o.cancelReason) : null,
    payment: o.payment && {
      ...o.payment,
      accountName: o.payment.transferAccountName ?? "CampusPlug",
    },
    events: o.events.map((e) => ({ ...e, label: ORDER_STATUS_LABEL[e.toStatus] })),
  };
}
export type TrackedOrder = NonNullable<Awaited<ReturnType<typeof orderForTracking>>>;
