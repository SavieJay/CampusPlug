import { applyBps, assertKobo, assertNonNegativeKobo, MoneyError, sumKobo, type Bps, type Kobo } from "./money";

/**
 * Per-unit pricing: `selling price = supplier base price + reseller margin`. Framework-free, so the
 * server (catalogue, storefronts, checkout) and the reseller's margin calculator in the browser use the
 * exact same maths. The order-level fee split lives in `src/server/money/pricing.ts`.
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

/**
 * What the reseller keeps from one unit's margin after the platform fee. A preview only: at checkout
 * the fee is rounded once on the order's total margin, so a multi-item order can differ by a kobo.
 */
export function unitTakeHomeKobo(marginKobo: Kobo, platformFeeBps: Bps): Kobo {
  return marginKobo - applyBps(marginKobo, platformFeeBps);
}

/** The base price a buyer pays for one option: its own price if it has one, else the product's. */
export function optionBaseKobo(productBaseKobo: Kobo, priceOverrideKobo: Kobo | null | undefined): Kobo {
  return priceOverrideKobo ?? productBaseKobo;
}

/** Lowest and highest selling price across a product's options (for "from ₦X" labels). */
export function sellingPriceRange(optionBases: Kobo[], margin: MarginSetting): { minKobo: Kobo; maxKobo: Kobo } {
  if (optionBases.length === 0) throw new MoneyError("a product needs at least one option to have a price");
  const prices = optionBases.map((b) => unitSellingPriceKobo(b, margin));
  return { minKobo: Math.min(...prices), maxKobo: Math.max(...prices) };
}
