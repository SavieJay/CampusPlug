import { describe, expect, it } from "vitest";
import { applyBps, assertKobo, formatNaira, koboFromDb, MoneyError, multiplyKobo, nairaToKobo, parseNairaInput, sumKobo } from "@/lib/money";

describe("kobo validation", () => {
  it("accepts safe integers and rejects floats, NaN and unsafe values", () => {
    expect(() => assertKobo(150_000)).not.toThrow();
    expect(() => assertKobo(-5)).not.toThrow();
    expect(() => assertKobo(1.5)).toThrow(MoneyError);
    expect(() => assertKobo(Number.NaN)).toThrow(MoneyError);
    expect(() => assertKobo(2 ** 53)).toThrow(MoneyError);
    expect(() => assertKobo("100" as unknown)).toThrow(MoneyError);
  });

  it("sumKobo and multiplyKobo refuse floats", () => {
    expect(sumKobo(100, 250, 5)).toBe(355);
    expect(() => sumKobo(100, 0.1)).toThrow(MoneyError);
    expect(multiplyKobo(150_050, 3)).toBe(450_150);
    expect(() => multiplyKobo(150, 1.5)).toThrow(MoneyError);
  });
});

describe("applyBps (round half up, integer maths)", () => {
  it.each([
    [30_000, 1_000, 3_000], // 10% of ₦300 = ₦30
    [33_333, 1_000, 3_333], // 3333.3 → 3333
    [33_335, 1_000, 3_334], // 3333.5 → 3334 (half up)
    [5, 1_000, 1], // 0.5 kobo → 1
    [4, 1_000, 0], // 0.4 kobo → 0
    [1_150_000, 250, 28_750], // 2.5%
    [0, 1_000, 0],
    [12_345, 0, 0],
    [12_345, 10_000, 12_345],
  ])("applyBps(%i, %i) = %i", (amount, bps, expected) => {
    expect(applyBps(amount, bps)).toBe(expected);
  });

  it("never produces a float", () => {
    for (let amount = 0; amount < 2_000; amount += 7) {
      for (const bps of [1, 33, 250, 999, 1_000, 3_333, 9_999]) {
        expect(Number.isInteger(applyBps(amount, bps))).toBe(true);
      }
    }
  });

  it("rejects invalid rates and negative amounts", () => {
    expect(() => applyBps(100, -1)).toThrow(MoneyError);
    expect(() => applyBps(100, 10_001)).toThrow(MoneyError);
    expect(() => applyBps(100, 12.5)).toThrow(MoneyError);
    expect(() => applyBps(-100, 1_000)).toThrow(MoneyError);
  });
});

describe("parseNairaInput", () => {
  it.each([
    ["1500", 150_000],
    ["1,500", 150_000],
    ["₦1,500.50", 150_050],
    ["NGN 2000", 200_000],
    ["0.5", 50],
    ["0.05", 5],
    [" 12 ", 1_200],
  ])("%s → %i kobo", (input, expected) => {
    expect(parseNairaInput(input)).toBe(expected);
  });

  it.each(["", "abc", "1.234", "-5", "1e3", "1,5,0.0.0", "21474837"])("rejects %s", (input) => {
    expect(parseNairaInput(input)).toBeNull();
  });

  it("avoids float drift (0.1 + 0.2 style inputs stay exact)", () => {
    expect(parseNairaInput("0.29")).toBe(29);
    expect(parseNairaInput("1.15")).toBe(115);
    expect(parseNairaInput("4.35")).toBe(435);
  });
});

describe("formatNaira", () => {
  it.each([
    [0, "₦0"],
    [150_000, "₦1,500"],
    [150_050, "₦1,500.50"],
    [5, "₦0.05"],
    [123_456_789, "₦1,234,567.89"],
    [-25_000, "−₦250"],
  ])("%i → %s", (kobo, expected) => {
    expect(formatNaira(kobo)).toBe(expected);
  });

  it("can always show kobo", () => {
    expect(formatNaira(150_000, { alwaysShowKobo: true })).toBe("₦1,500.00");
  });
});

describe("conversions", () => {
  it("nairaToKobo only takes whole naira", () => {
    expect(nairaToKobo(1_500)).toBe(150_000);
    expect(() => nairaToKobo(1.5)).toThrow(MoneyError);
  });

  it("koboFromDb converts bigint sums safely", () => {
    expect(koboFromDb(123n)).toBe(123);
    expect(koboFromDb(null)).toBe(0);
    expect(koboFromDb("-500")).toBe(-500);
    expect(() => koboFromDb(2n ** 60n)).toThrow(MoneyError);
  });
});

describe("formatBps", () => {
  it("formats basis points as a short percentage", async () => {
    const { formatBps } = await import("@/lib/money");
    expect(formatBps(200)).toBe("2%");
    expect(formatBps(250)).toBe("2.5%");
    expect(formatBps(1234)).toBe("12.34%");
    expect(formatBps(0)).toBe("0%");
    expect(formatBps(10_000)).toBe("100%");
  });
});
