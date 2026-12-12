import { applyBps, assertKobo, assertNonNegativeKobo, MoneyError, sumKobo, type Kobo } from "@/lib/money";

/**
 * Order-level money. Per-unit pricing (margins, selling prices, the profit ceiling) lives in
 * `src/lib/pricing.ts` so the reseller's margin calculator runs the same code in the browser; it is
 * re-exported here for server code.
 */
export {
  checkResellerMargin,
  optionBaseKobo,
  sellingPriceRange,
  unitMarginKobo,
  unitSellingPriceKobo,
  unitTakeHomeKobo,
  type MarginCheck,
  type MarginSetting,
} from "@/lib/pricing";

/** Money for one order, as snapshotted on `Order` at checkout. DB CHECK constraints enforce the same equalities. */
export type OrderMoney = {
  itemsBaseKobo: Kobo;
  itemsMarginKobo: Kobo;
  deliveryFeeKobo: Kobo;
  totalKobo: Kobo;
  /** Platform's cut: `platformFeeBps` (10% by default) of the reseller margin. */
  platformFeeKobo: Kobo;
  resellerEarningsKobo: Kobo;
  /** The supplier arranges delivery, so they earn the base price plus the delivery fee. */
  supplierEarningsKobo: Kobo;
};

/**
 * Splits an order's money (DECISIONS D19, D20):
 *   buyer pays   = items base + items margin + delivery fee
 *   platform fee = platformFeeBps of the margin, rounded half-up once on the order's total margin
 *   reseller     = margin − platform fee
 *   supplier     = base + delivery fee
 */
export function splitOrderMoney(input: {
  itemsBaseKobo: Kobo;
  itemsMarginKobo: Kobo;
  deliveryFeeKobo: Kobo;
  platformFeeBps: number;
}): OrderMoney {
  const { itemsBaseKobo, itemsMarginKobo, deliveryFeeKobo, platformFeeBps } = input;
  assertKobo(itemsBaseKobo, "items base");
  if (itemsBaseKobo <= 0) throw new MoneyError("items base must be positive");
  assertNonNegativeKobo(itemsMarginKobo, "items margin");
  assertNonNegativeKobo(deliveryFeeKobo, "delivery fee");
  const platformFeeKobo = applyBps(itemsMarginKobo, platformFeeBps);
  return {
    itemsBaseKobo,
    itemsMarginKobo,
    deliveryFeeKobo,
    totalKobo: sumKobo(itemsBaseKobo, itemsMarginKobo, deliveryFeeKobo),
    platformFeeKobo,
    resellerEarningsKobo: itemsMarginKobo - platformFeeKobo,
    supplierEarningsKobo: sumKobo(itemsBaseKobo, deliveryFeeKobo),
  };
}
