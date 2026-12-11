import { describe, expect, it } from "vitest";
import { MoneyError } from "@/lib/money";
import { MAX_ORDER_QUANTITY, quoteOrder } from "@/lib/order-quote";

const base = { unitBaseKobo: 250_000, margin: { type: "FIXED" as const, value: 30_000 }, quantity: 1, deliveryFeeKobo: 20_000, platformFeeBps: 1_000 };

describe("quoteOrder: price and fee split (D19, D20, D31)", () => {
  it("splits one unit: supplier gets base + delivery, platform 10% of the margin, reseller the rest", () => {
    const q = quoteOrder(base);
    expect(q).toMatchObject({
      unitPriceKobo: 280_000,
      lineTotalKobo: 280_000,
      itemsMarginKobo: 30_000,
      totalKobo: 300_000,
      platformFeeKobo: 3_000,
      resellerEarningsKobo: 27_000,
      supplierEarningsKobo: 270_000,
    });
  });

  it("every kobo the buyer pays goes to exactly one party", () => {
    for (const quantity of [1, 2, 3, 7, 20]) {
      for (const margin of [{ type: "FIXED" as const, value: 3_333 }, { type: "PERCENT" as const, value: 1_250 }, { type: "FIXED" as const, value: 0 }]) {
        const q = quoteOrder({ ...base, quantity, margin, unitBaseKobo: 123_457 });
        expect(q.supplierEarningsKobo + q.resellerEarningsKobo + q.platformFeeKobo).toBe(q.totalKobo);
        expect(q.lineTotalKobo + q.deliveryFeeKobo).toBe(q.totalKobo);
        expect(q.itemsBaseKobo + q.itemsMarginKobo).toBe(q.lineTotalKobo);
      }
    }
  });

  it("rounds the platform fee once, half-up, on the order's whole margin (not per unit)", () => {
    // Margin ₦0.05 per unit: per unit 10% would be 0.5 kobo each; on 3 units the fee is 1.5 → 2 kobo.
    const q = quoteOrder({ ...base, margin: { type: "FIXED", value: 5 }, quantity: 3 });
    expect(q.itemsMarginKobo).toBe(15);
    expect(q.platformFeeKobo).toBe(2);
    expect(q.resellerEarningsKobo).toBe(13);
    // 1.4 kobo rounds down.
    expect(quoteOrder({ ...base, margin: { type: "FIXED", value: 7 }, quantity: 2 }).platformFeeKobo).toBe(1);
  });

  it("a zero margin means no platform fee and nothing for the reseller", () => {
    const q = quoteOrder({ ...base, margin: { type: "FIXED", value: 0 }, quantity: 4 });
    expect(q).toMatchObject({ platformFeeKobo: 0, resellerEarningsKobo: 0, supplierEarningsKobo: 4 * 250_000 + 20_000 });
  });

  it("refuses quantities outside 1 to the maximum, and bad amounts", () => {
    for (const quantity of [0, -1, 1.5, MAX_ORDER_QUANTITY + 1, Number.NaN]) {
      expect(() => quoteOrder({ ...base, quantity })).toThrow(MoneyError);
    }
    expect(() => quoteOrder({ ...base, deliveryFeeKobo: -1 })).toThrow(MoneyError);
    expect(() => quoteOrder({ ...base, unitBaseKobo: 10.5 })).toThrow(MoneyError);
    expect(quoteOrder({ ...base, quantity: MAX_ORDER_QUANTITY }).quantity).toBe(MAX_ORDER_QUANTITY);
  });
});
