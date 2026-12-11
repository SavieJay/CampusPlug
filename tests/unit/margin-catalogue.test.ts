import { describe, expect, it } from "vitest";
import { marginToInput, parseMarginInput, profitBreakdown } from "@/lib/margin";
import { parseCatalogueParams, pickPromoted } from "@/server/catalogue/catalogue";

describe("margin input (calculator)", () => {
  it("parses naira amounts and percentages, any size", () => {
    expect(parseMarginInput("FIXED", "300")).toEqual({ ok: true, setting: { type: "FIXED", value: 30_000 } });
    expect(parseMarginInput("FIXED", "₦1,250.50")).toEqual({ ok: true, setting: { type: "FIXED", value: 125_050 } });
    expect(parseMarginInput("FIXED", "0")).toEqual({ ok: true, setting: { type: "FIXED", value: 0 } });
    expect(parseMarginInput("PERCENT", "20")).toEqual({ ok: true, setting: { type: "PERCENT", value: 2_000 } });
    expect(parseMarginInput("PERCENT", "12.5%")).toEqual({ ok: true, setting: { type: "PERCENT", value: 1_250 } });
    expect(parseMarginInput("PERCENT", "350")).toEqual({ ok: true, setting: { type: "PERCENT", value: 35_000 } }); // uncapped
  });

  it("explains bad input", () => {
    expect(parseMarginInput("FIXED", "")).toEqual({ ok: false, error: "Enter your profit in naira, e.g. 300" });
    expect(parseMarginInput("FIXED", "-5")).toMatchObject({ ok: false });
    expect(parseMarginInput("PERCENT", "abc")).toEqual({ ok: false, error: "Enter a percentage, e.g. 20" });
    expect(parseMarginInput("PERCENT", "1.234")).toMatchObject({ ok: false });
  });

  it("round-trips saved settings into the form", () => {
    expect(marginToInput({ type: "FIXED", value: 30_050 })).toEqual({ mode: "FIXED", value: "300.50" });
    expect(marginToInput({ type: "PERCENT", value: 1_250 })).toEqual({ mode: "PERCENT", value: "12.5" });
    expect(marginToInput({ type: "PERCENT", value: 2_000 })).toEqual({ mode: "PERCENT", value: "20" });
  });

  it("shows what the buyer pays and what the reseller keeps after the 10% fee", () => {
    expect(profitBreakdown(250_000, { type: "FIXED", value: 30_000 }, 1_000)).toEqual({
      sellingKobo: 280_000, // ₦2,800
      marginKobo: 30_000,
      feeKobo: 3_000, // ₦30
      keepKobo: 27_000, // ₦270
    });
    expect(profitBreakdown(250_000, { type: "PERCENT", value: 2_000 }, 1_000)).toEqual({
      sellingKobo: 300_000,
      marginKobo: 50_000,
      feeKobo: 5_000,
      keepKobo: 45_000,
    });
    expect(profitBreakdown(250_000, { type: "FIXED", value: 0 }, 1_000).keepKobo).toBe(0);
  });
});

describe("promoted slots", () => {
  it("picks at most the number of slots, without repeats", () => {
    const ids = ["a", "b", "c", "d", "e"];
    for (let run = 0; run < 50; run++) {
      const picked = pickPromoted(ids, 3);
      expect(picked).toHaveLength(3);
      expect(new Set(picked).size).toBe(3);
      picked.forEach((id) => expect(ids).toContain(id));
    }
    expect(pickPromoted(["a"], 3)).toEqual(["a"]);
    expect(pickPromoted([], 3)).toEqual([]);
    expect(pickPromoted(ids, 0)).toEqual([]);
  });

  it("rotates: every boosted product gets shown over many page views", () => {
    const seen = new Set<string>();
    for (let run = 0; run < 200; run++) pickPromoted(["a", "b", "c", "d", "e", "f"], 3).forEach((id) => seen.add(id));
    expect(seen.size).toBe(6);
  });
});

describe("catalogue URL parameters", () => {
  it("reads filters and ignores anything malformed", () => {
    expect(parseCatalogueParams({ q: " noodles ", campus: "unilag", category: "provisions", min: "1,000", max: "5000", rating: "4", sort: "price_asc", page: "2" })).toEqual({
      q: "noodles",
      campus: "unilag",
      category: "provisions",
      minKobo: 100_000,
      maxKobo: 500_000,
      minRating: 4,
      sort: "price_asc",
      page: 2,
    });
    expect(parseCatalogueParams({ campus: "../etc", category: "DROP TABLE", min: "abc", rating: "5", sort: "random", page: "-3" })).toEqual({
      q: undefined,
      campus: undefined,
      category: undefined,
      minKobo: undefined,
      maxKobo: undefined,
      minRating: undefined,
      sort: "new",
      page: 1,
    });
  });

  it("swaps a reversed price range", () => {
    expect(parseCatalogueParams({ min: "5000", max: "1000" })).toMatchObject({ minKobo: 100_000, maxKobo: 500_000 });
  });
});
