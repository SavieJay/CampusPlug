import { describe, expect, it } from "vitest";
import { MoneyError } from "@/lib/money";
import { checkMarginLimits, splitOrderMoney, unitMarginKobo, unitSellingPriceKobo } from "@/server/money/pricing";

describe("unit margin and selling price", () => {
  it("fixed margin is added to the base price", () => {
    expect(unitMarginKobo(150_000, { type: "FIXED", value: 30_000 })).toBe(30_000);
    expect(unitSellingPriceKobo(150_000, { type: "FIXED", value: 30_000 })).toBe(180_000);
  });

  it("percentage margin is bps of the base, rounded half-up to the kobo", () => {
    expect(unitMarginKobo(420_000, { type: "PERCENT", value: 1_000 })).toBe(42_000); // 10%
    expect(unitMarginKobo(333, { type: "PERCENT", value: 1_500 })).toBe(50); // 49.95 → 50
    expect(unitMarginKobo(333, { type: "PERCENT", value: 1_499 })).toBe(50); // 49.9167 → 50
    expect(unitMarginKobo(100, { type: "PERCENT", value: 1_249 })).toBe(12); // 12.49 → 12
  });

  it("supports margins above 100%", () => {
    expect(unitMarginKobo(10_000, { type: "PERCENT", value: 25_000 })).toBe(25_000); // 250%
  });

  it("rejects bad inputs", () => {
    expect(() => unitMarginKobo(0, { type: "FIXED", value: 100 })).toThrow(MoneyError);
    expect(() => unitMarginKobo(100.5, { type: "FIXED", value: 100 })).toThrow(MoneyError);
    expect(() => unitMarginKobo(100, { type: "FIXED", value: -1 })).toThrow(MoneyError);
    expect(() => unitMarginKobo(100, { type: "PERCENT", value: 12.5 })).toThrow(MoneyError);
  });
});

describe("supplier margin limits", () => {
  const limits = { minKobo: 10_000, maxKobo: 80_000 };
  it("accepts margins inside the range, inclusive", () => {
    expect(checkMarginLimits(10_000, limits)).toEqual({ ok: true });
    expect(checkMarginLimits(80_000, limits)).toEqual({ ok: true });
  });
  it("reports which limit was broken", () => {
    expect(checkMarginLimits(9_999, limits)).toEqual({ ok: false, reason: "below_min", limitKobo: 10_000 });
    expect(checkMarginLimits(80_001, limits)).toEqual({ ok: false, reason: "above_max", limitKobo: 80_000 });
  });
  it("treats a null max as no upper limit", () => {
    expect(checkMarginLimits(10_000_000, { minKobo: 0, maxKobo: null })).toEqual({ ok: true });
  });
});

describe("order fee split (2% of the reseller margin; delivery fee to the supplier)", () => {
  it("matches the worked example in PLAN.md", () => {
    // Base ₦1,500 + margin ₦300 + delivery ₦200.
    const m = splitOrderMoney({ itemsBaseKobo: 150_000, itemsMarginKobo: 30_000, deliveryFeeKobo: 20_000, platformFeeBps: 200 });
    expect(m).toEqual({
      itemsBaseKobo: 150_000,
      itemsMarginKobo: 30_000,
      deliveryFeeKobo: 20_000,
      totalKobo: 200_000, // buyer pays ₦2,000
      platformFeeKobo: 600, // ₦6
      resellerEarningsKobo: 29_400, // ₦294
      supplierEarningsKobo: 170_000, // ₦1,700 = base + delivery
    });
  });

  it("every kobo the buyer pays is accounted for", () => {
    for (const [base, margin, delivery, bps] of [
      [1, 0, 0, 200],
      [99_999, 12_345, 15_000, 200],
      [1_150_000, 50_000, 0, 200],
      [333, 77, 1, 1_000],
      [500_000, 49_999, 25_000, 10_000],
    ]) {
      const m = splitOrderMoney({ itemsBaseKobo: base, itemsMarginKobo: margin, deliveryFeeKobo: delivery, platformFeeBps: bps });
      expect(m.supplierEarningsKobo + m.resellerEarningsKobo + m.platformFeeKobo).toBe(m.totalKobo);
      expect(m.platformFeeKobo).toBeLessThanOrEqual(m.itemsMarginKobo);
    }
  });

  it("rounds the fee half-up once, on the order's total margin", () => {
    // 2% of ₦0.25 = 0.5 kobo → 1 kobo; 2% of ₦0.24 = 0.48 kobo → 0.
    expect(splitOrderMoney({ itemsBaseKobo: 100, itemsMarginKobo: 25, deliveryFeeKobo: 0, platformFeeBps: 200 }).platformFeeKobo).toBe(1);
    expect(splitOrderMoney({ itemsBaseKobo: 100, itemsMarginKobo: 24, deliveryFeeKobo: 0, platformFeeBps: 200 }).platformFeeKobo).toBe(0);
  });

  it("a zero margin means no platform fee", () => {
    const m = splitOrderMoney({ itemsBaseKobo: 150_000, itemsMarginKobo: 0, deliveryFeeKobo: 0, platformFeeBps: 200 });
    expect(m.platformFeeKobo).toBe(0);
    expect(m.resellerEarningsKobo).toBe(0);
  });

  it("rejects bad inputs", () => {
    expect(() => splitOrderMoney({ itemsBaseKobo: 0, itemsMarginKobo: 0, deliveryFeeKobo: 0, platformFeeBps: 200 })).toThrow(MoneyError);
    expect(() => splitOrderMoney({ itemsBaseKobo: 100, itemsMarginKobo: -1, deliveryFeeKobo: 0, platformFeeBps: 200 })).toThrow(MoneyError);
    expect(() => splitOrderMoney({ itemsBaseKobo: 100, itemsMarginKobo: 1, deliveryFeeKobo: 0.5, platformFeeBps: 200 })).toThrow(MoneyError);
    expect(() => splitOrderMoney({ itemsBaseKobo: 100, itemsMarginKobo: 1, deliveryFeeKobo: 0, platformFeeBps: 10_001 })).toThrow(MoneyError);
  });
});
