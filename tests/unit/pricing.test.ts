import { describe, expect, it } from "vitest";
import { MoneyError } from "@/lib/money";
import { checkMarginLimits, unitMarginKobo, unitSellingPriceKobo } from "@/server/money/pricing";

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
