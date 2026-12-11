import { applyBps, assertKobo, assertNonNegativeKobo, MoneyError, multiplyKobo, sumKobo, type Bps, type Kobo } from "./money";
import { unitMarginKobo, type MarginSetting } from "./pricing";

/** Most units of one product a buyer can order at once. */
export const MAX_ORDER_QUANTITY = 20;

export type OrderQuote = {
  quantity: number;
  unitBaseKobo: Kobo;
  unitMarginKobo: Kobo;
  /** What the buyer pays per unit: base + margin. */
  unitPriceKobo: Kobo;
  /** unitPriceKobo × quantity. */
  lineTotalKobo: Kobo;
  itemsBaseKobo: Kobo;
  itemsMarginKobo: Kobo;
  deliveryFeeKobo: Kobo;
  /** What the buyer pays in all: items + delivery. */
  totalKobo: Kobo;
  /** The platform's cut: `platformFeeBps` of the order's total margin, rounded half-up once (D19, D31). */
  platformFeeKobo: Kobo;
  resellerEarningsKobo: Kobo;
  /** Base price + delivery fee: the supplier arranges delivery (D20). */
  supplierEarningsKobo: Kobo;
};

/**
 * Prices one order line (one option of one product, any quantity) plus delivery, and splits the money.
 * Framework-free so the checkout form shows exactly what the server will charge. The DB CHECKs on
 * `Order` and `OrderItem` enforce the same equalities.
 */
export function quoteOrder(input: {
  unitBaseKobo: Kobo;
  margin: MarginSetting;
  quantity: number;
  deliveryFeeKobo: Kobo;
  platformFeeBps: Bps;
}): OrderQuote {
  const { unitBaseKobo, margin, quantity, deliveryFeeKobo, platformFeeBps } = input;
  assertKobo(unitBaseKobo, "base price");
  assertNonNegativeKobo(deliveryFeeKobo, "delivery fee");
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_ORDER_QUANTITY) {
    throw new MoneyError(`quantity must be 1 to ${MAX_ORDER_QUANTITY}`);
  }
  const unitMargin = unitMarginKobo(unitBaseKobo, margin);
  const unitPriceKobo = sumKobo(unitBaseKobo, unitMargin);
  const itemsBaseKobo = multiplyKobo(unitBaseKobo, quantity);
  const itemsMarginKobo = multiplyKobo(unitMargin, quantity);
  const platformFeeKobo = applyBps(itemsMarginKobo, platformFeeBps);
  return {
    quantity,
    unitBaseKobo,
    unitMarginKobo: unitMargin,
    unitPriceKobo,
    lineTotalKobo: multiplyKobo(unitPriceKobo, quantity),
    itemsBaseKobo,
    itemsMarginKobo,
    deliveryFeeKobo,
    totalKobo: sumKobo(itemsBaseKobo, itemsMarginKobo, deliveryFeeKobo),
    platformFeeKobo,
    resellerEarningsKobo: itemsMarginKobo - platformFeeKobo,
    supplierEarningsKobo: sumKobo(itemsBaseKobo, deliveryFeeKobo),
  };
}

/** Buyer-facing words for each order status. */
export const ORDER_STATUS_LABEL = {
  PENDING_PAYMENT: "Waiting for payment",
  PLACED: "Order placed",
  PAID_ESCROW: "Paid",
  SUPPLIER_ACCEPTED: "Accepted by the seller",
  PACKED: "Packed",
  OUT_FOR_DELIVERY: "On its way",
  READY_FOR_PICKUP: "Ready for pickup",
  DELIVERED: "Delivered",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  REFUNDED: "Refunded",
  DISPUTED: "Under review",
} as const;

export type OrderStatusKey = keyof typeof ORDER_STATUS_LABEL;

