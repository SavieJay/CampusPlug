import { assertKobo, type Kobo } from "./money";

/**
 * Who gives up what when part of an order is refunded after a dispute (DECISIONS D59). The refund comes
 * out of the supplier's share first (base price and delivery: the goods and the handover are theirs),
 * then the reseller's earnings, then the platform fee. With no refund the split is the order's own; with a
 * full refund everyone gets nothing.
 */
export type OrderShares = { totalKobo: Kobo; supplierEarningsKobo: Kobo; resellerEarningsKobo: Kobo; platformFeeKobo: Kobo };
export type SharesAfterRefund = { refundKobo: Kobo; supplierKobo: Kobo; resellerKobo: Kobo; platformKobo: Kobo };

export function splitAfterRefund(order: OrderShares, refundKobo: Kobo): SharesAfterRefund {
  assertKobo(refundKobo, "refund");
  if (refundKobo < 0 || refundKobo > order.totalKobo) throw new RangeError(`refund ${refundKobo} is outside 0..${order.totalKobo}`);
  if (order.supplierEarningsKobo + order.resellerEarningsKobo + order.platformFeeKobo !== order.totalKobo) {
    throw new RangeError("order shares don't add up to its total");
  }
  let left = refundKobo;
  const take = (share: Kobo) => {
    const t = Math.min(share, left);
    left -= t;
    return share - t;
  };
  const supplierKobo = take(order.supplierEarningsKobo);
  const resellerKobo = take(order.resellerEarningsKobo);
  const platformKobo = take(order.platformFeeKobo);
  return { refundKobo, supplierKobo, resellerKobo, platformKobo };
}
