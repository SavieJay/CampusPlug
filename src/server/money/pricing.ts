import { applyBps, assertKobo, MoneyError, sumKobo, type Kobo } from "@/lib/money";

/**
 * Pricing for one unit. `selling price = supplier base price + reseller margin`.
 * Full checkout pricing (quantities, delivery, fee split) arrives with checkout; this module holds
 * the per-unit rules shared by the catalogue, the margin calculator and storefronts.
 */

export type MarginSetting = { type: "FIXED" | "PERCENT"; value: number };
export type MarginLimits = { minKobo: Kobo; maxKobo: Kobo | null };

/** Reseller margin per unit in kobo. PERCENT values are bps of the base price, rounded half-up. */
export function unitMarginKobo(unitBaseKobo: Kobo, margin: MarginSetting): Kobo {
  assertKobo(unitBaseKobo, "base price");
  if (unitBaseKobo <= 0) throw new MoneyError("base price must be positive");
  if (!Number.isSafeInteger(margin.value) || margin.value < 0) throw new MoneyError("margin must be a non-negative integer");
  if (margin.type === "FIXED") return margin.value;
  if (margin.value > 100_000) throw new MoneyError("percentage margin is capped at 1000%");
  // applyBps only takes 0–10000 bps; split larger percentages into whole multiples + remainder.
  const whole = Math.floor(margin.value / 10_000);
  return sumKobo(unitBaseKobo * whole, applyBps(unitBaseKobo, margin.value % 10_000));
}

export type MarginCheck = { ok: true } | { ok: false; reason: "below_min" | "above_max"; limitKobo: Kobo };

export function checkMarginLimits(marginKobo: Kobo, limits: MarginLimits): MarginCheck {
  if (marginKobo < limits.minKobo) return { ok: false, reason: "below_min", limitKobo: limits.minKobo };
  if (limits.maxKobo !== null && marginKobo > limits.maxKobo) return { ok: false, reason: "above_max", limitKobo: limits.maxKobo };
  return { ok: true };
}

export function unitSellingPriceKobo(unitBaseKobo: Kobo, margin: MarginSetting): Kobo {
  return sumKobo(unitBaseKobo, unitMarginKobo(unitBaseKobo, margin));
}
