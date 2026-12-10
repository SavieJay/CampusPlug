import { applyBps, assertKobo, assertNonNegativeKobo, MoneyError, sumKobo, type Kobo } from "@/lib/money";

/**
 * Pricing for one unit. `selling price = supplier base price + reseller margin`.
 * Holds the per-unit rules shared by the catalogue, margin calculator and storefronts, and the
 * order-level fee split used at checkout.
 */

export type MarginSetting = { type: "FIXED" | "PERCENT"; value: number };

/** Reseller margin per unit in kobo. PERCENT values are bps of the base price, rounded half-up. */
export function unitMarginKobo(unitBaseKobo: Kobo, margin: MarginSetting): Kobo {
  assertKobo(unitBaseKobo, "base price");
  if (unitBaseKobo <= 0) throw new MoneyError("base price must be positive");
  if (!Number.isSafeInteger(margin.value) || margin.value < 0) throw new MoneyError("margin must be a non-negative integer");
  if (margin.type === "FIXED") return margin.value;
  // applyBps only takes 0–10000 bps; split larger percentages into whole multiples + remainder.
  const whole = Math.floor(margin.value / 10_000);
  return sumKobo(unitBaseKobo * whole, applyBps(unitBaseKobo, margin.value % 10_000));
}

export type MarginCheck = { ok: true } | { ok: false; reason: "over_max_order"; maxMarginKobo: Kobo };

/**
 * Resellers set any profit they like, from ₦0 up (DECISIONS D32); suppliers don't limit it. The only
 * ceiling is the platform's maximum order total (`PlatformConfig.maxOrderKobo`), which one item's
 * selling price can't exceed.
 */
export function checkResellerMargin(unitBaseKobo: Kobo, marginKobo: Kobo, maxOrderKobo: Kobo): MarginCheck {
  assertKobo(unitBaseKobo, "base price");
  assertNonNegativeKobo(marginKobo, "margin");
  const maxMarginKobo = Math.max(0, maxOrderKobo - unitBaseKobo);
  return marginKobo <= maxMarginKobo ? { ok: true } : { ok: false, reason: "over_max_order", maxMarginKobo };
}

export function unitSellingPriceKobo(unitBaseKobo: Kobo, margin: MarginSetting): Kobo {
  return sumKobo(unitBaseKobo, unitMarginKobo(unitBaseKobo, margin));
}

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
