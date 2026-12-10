import { describe, expect, it } from "vitest";
import { MoneyError } from "@/lib/money";
import { checkResellerMargin, splitOrderMoney, unitMarginKobo, unitSellingPriceKobo } from "@/server/money/pricing";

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

describe("reseller profit is uncapped (D32)", () => {
  const maxOrder = 50_000_000; // ₦500,000

  it("accepts any profit from ₦0 up, set by the reseller alone", () => {
    expect(checkResellerMargin(150_000, 0, maxOrder)).toEqual({ ok: true });
    expect(checkResellerMargin(150_000, 3_000_000, maxOrder)).toEqual({ ok: true }); // ₦30,000 on a ₦1,500 item
    expect(checkResellerMargin(5_000, 49_995_000, maxOrder)).toEqual({ ok: true }); // exactly the order maximum
  });

  it("only stops a selling price above the platform's maximum order", () => {
    expect(checkResellerMargin(5_000, 49_995_001, maxOrder)).toEqual({ ok: false, reason: "over_max_order", maxMarginKobo: 49_995_000 });
  });

  it("percentage profit can go well past 100% (no 1000% cap)", () => {
    expect(unitMarginKobo(5_000, { type: "PERCENT", value: 250_000 })).toBe(125_000); // 2500% of ₦50
  });

  it("rejects negative or fractional profit", () => {
    expect(() => checkResellerMargin(150_000, -1, maxOrder)).toThrow(MoneyError);
    expect(() => checkResellerMargin(150_000, 0.5, maxOrder)).toThrow(MoneyError);
  });
});

describe("order fee split (10% of the reseller margin; delivery fee to the supplier)", () => {
  it("matches the worked example in PLAN.md", () => {
    // Base ₦1,500 + margin ₦300 + delivery ₦200.
    const m = splitOrderMoney({ itemsBaseKobo: 150_000, itemsMarginKobo: 30_000, deliveryFeeKobo: 20_000, platformFeeBps: 1_000 });
    expect(m).toEqual({
      itemsBaseKobo: 150_000,
      itemsMarginKobo: 30_000,
      deliveryFeeKobo: 20_000,
      totalKobo: 200_000, // buyer pays ₦2,000
      platformFeeKobo: 3_000, // ₦30
      resellerEarningsKobo: 27_000, // ₦270
      supplierEarningsKobo: 170_000, // ₦1,700 = base + delivery
    });
  });

  it("every kobo the buyer pays is accounted for", () => {
    for (const [base, margin, delivery, bps] of [
      [1, 0, 0, 1_000],
      [99_999, 12_345, 15_000, 1_000],
      [1_150_000, 50_000, 0, 1_000],
      [5_000, 49_995_000, 0, 1_000], // a very large, uncapped profit
      [333, 77, 1, 1_000],
      [500_000, 49_999, 25_000, 10_000],
    ]) {
      const m = splitOrderMoney({ itemsBaseKobo: base, itemsMarginKobo: margin, deliveryFeeKobo: delivery, platformFeeBps: bps });
      expect(m.supplierEarningsKobo + m.resellerEarningsKobo + m.platformFeeKobo).toBe(m.totalKobo);
      expect(m.platformFeeKobo).toBeLessThanOrEqual(m.itemsMarginKobo);
    }
  });

  it("rounds the fee half-up once, on the order's total margin", () => {
    // 10% of 5 kobo = 0.5 kobo → 1 kobo; 10% of 4 kobo = 0.4 kobo → 0; 10% of ₦1,234.55 = ₦123.455 → ₦123.46.
    expect(splitOrderMoney({ itemsBaseKobo: 100, itemsMarginKobo: 5, deliveryFeeKobo: 0, platformFeeBps: 1_000 }).platformFeeKobo).toBe(1);
    expect(splitOrderMoney({ itemsBaseKobo: 100, itemsMarginKobo: 4, deliveryFeeKobo: 0, platformFeeBps: 1_000 }).platformFeeKobo).toBe(0);
    expect(splitOrderMoney({ itemsBaseKobo: 100, itemsMarginKobo: 123_455, deliveryFeeKobo: 0, platformFeeBps: 1_000 }).platformFeeKobo).toBe(12_346);
  });

  it("a zero margin means no platform fee", () => {
    const m = splitOrderMoney({ itemsBaseKobo: 150_000, itemsMarginKobo: 0, deliveryFeeKobo: 0, platformFeeBps: 1_000 });
    expect(m.platformFeeKobo).toBe(0);
    expect(m.resellerEarningsKobo).toBe(0);
  });

  it("rejects bad inputs", () => {
    expect(() => splitOrderMoney({ itemsBaseKobo: 0, itemsMarginKobo: 0, deliveryFeeKobo: 0, platformFeeBps: 1_000 })).toThrow(MoneyError);
    expect(() => splitOrderMoney({ itemsBaseKobo: 100, itemsMarginKobo: -1, deliveryFeeKobo: 0, platformFeeBps: 1_000 })).toThrow(MoneyError);
    expect(() => splitOrderMoney({ itemsBaseKobo: 100, itemsMarginKobo: 1, deliveryFeeKobo: 0.5, platformFeeBps: 1_000 })).toThrow(MoneyError);
    expect(() => splitOrderMoney({ itemsBaseKobo: 100, itemsMarginKobo: 1, deliveryFeeKobo: 0, platformFeeBps: 10_001 })).toThrow(MoneyError);
  });
});
