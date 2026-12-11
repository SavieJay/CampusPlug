import { describe, expect, it } from "vitest";
import {
  bpsToPercentInput,
  marginToInput,
  parseMarginInput,
  parsePercentInput,
  quoteMargin,
  suggestedProfitKobo,
} from "@/lib/margin";
import { MoneyError } from "@/lib/money";
import { sellingPriceRange, unitTakeHomeKobo } from "@/lib/pricing";
import { priceLabel, productShareMessage, shareCardFileName, storeShareMessage, whatsAppHref } from "@/lib/share";

const FEE = 1_000; // 10% of the reseller's profit (D31)
const MAX_ORDER = 50_000_000; // ₦500,000

describe("percent input", () => {
  it("reads whole and decimal percentages as bps", () => {
    expect(parsePercentInput("15")).toBe(1_500);
    expect(parsePercentInput("12.5")).toBe(1_250);
    expect(parsePercentInput(" 7.25 % ")).toBe(725);
    expect(parsePercentInput("0")).toBe(0);
    expect(parsePercentInput("250")).toBe(25_000); // over 100% is fine (D32)
    expect(parsePercentInput("1,000")).toBe(100_000);
  });

  it("rejects anything that isn't a percentage", () => {
    for (const bad of ["", "abc", "-5", "1.234", "1e3", "15%%", "100001"]) expect(parsePercentInput(bad), bad).toBeNull();
  });

  it("round-trips through the input box", () => {
    for (const bps of [0, 5, 50, 725, 1_250, 1_500, 25_000]) expect(parsePercentInput(bpsToPercentInput(bps))).toBe(bps);
    expect(bpsToPercentInput(1_250)).toBe("12.5");
    expect(bpsToPercentInput(1_500)).toBe("15");
  });
});

describe("margin input", () => {
  it("is naira for FIXED and percent for PERCENT", () => {
    expect(parseMarginInput("FIXED", "300")).toEqual({ type: "FIXED", value: 30_000 });
    expect(parseMarginInput("FIXED", "₦1,250.50")).toEqual({ type: "FIXED", value: 125_050 });
    expect(parseMarginInput("PERCENT", "15")).toEqual({ type: "PERCENT", value: 1_500 });
    expect(parseMarginInput("FIXED", "3.333")).toBeNull();
    expect(parseMarginInput("PERCENT", "abc")).toBeNull();
  });

  it("shows a saved margin the way the reseller typed it", () => {
    expect(marginToInput({ type: "FIXED", value: 30_000 })).toBe("300");
    expect(marginToInput({ type: "FIXED", value: 125_050 })).toBe("1250.50");
    expect(marginToInput({ type: "PERCENT", value: 1_250 })).toBe("12.5");
  });
});

describe("margin calculator quote", () => {
  it("matches the worked example: ₦1,500 + ₦300 profit → buyer pays ₦1,800, reseller keeps ₦270", () => {
    const quote = quoteMargin({ options: [{ label: "Default", baseKobo: 150_000 }], margin: { type: "FIXED", value: 30_000 }, platformFeeBps: FEE, maxOrderKobo: MAX_ORDER });
    expect(quote).toEqual({
      ok: true,
      rows: [{ label: "Default", baseKobo: 150_000, marginKobo: 30_000, sellingKobo: 180_000, feeKobo: 3_000, takeHomeKobo: 27_000 }],
    });
  });

  it("FIXED adds the same profit to every option; PERCENT scales with each option's price", () => {
    const options = [
      { label: "Waist 30", baseKobo: 600_000 },
      { label: "Waist 36", baseKobo: 650_000 },
    ];
    const fixed = quoteMargin({ options, margin: { type: "FIXED", value: 100_000 }, platformFeeBps: FEE, maxOrderKobo: MAX_ORDER });
    expect(fixed.rows.map((r) => [r.sellingKobo, r.takeHomeKobo])).toEqual([
      [700_000, 90_000],
      [750_000, 90_000],
    ]);
    const percent = quoteMargin({ options, margin: { type: "PERCENT", value: 1_000 }, platformFeeBps: FEE, maxOrderKobo: MAX_ORDER });
    expect(percent.rows.map((r) => [r.marginKobo, r.sellingKobo, r.takeHomeKobo])).toEqual([
      [60_000, 660_000, 54_000],
      [65_000, 715_000, 58_500],
    ]);
  });

  it("rounds the fee half-up to the kobo", () => {
    // ₦0.05 profit: 10% is half a kobo, rounded up to 1 kobo.
    const q = quoteMargin({ options: [{ label: "Default", baseKobo: 5_000 }], margin: { type: "FIXED", value: 5 }, platformFeeBps: FEE, maxOrderKobo: MAX_ORDER });
    expect(q.rows[0]).toMatchObject({ feeKobo: 1, takeHomeKobo: 4 });
    expect(unitTakeHomeKobo(33_333, FEE)).toBe(30_000); // fee 3,333.3 → 3,333
  });

  it("allows ₦0 profit", () => {
    const q = quoteMargin({ options: [{ label: "Default", baseKobo: 150_000 }], margin: { type: "FIXED", value: 0 }, platformFeeBps: FEE, maxOrderKobo: MAX_ORDER });
    expect(q).toMatchObject({ ok: true, rows: [{ sellingKobo: 150_000, takeHomeKobo: 0 }] });
  });

  it("only stops a price above the platform's maximum order, naming the option", () => {
    const options = [
      { label: "Small", baseKobo: 100_000 },
      { label: "Large", baseKobo: 49_000_000 },
    ];
    const ok = quoteMargin({ options, margin: { type: "FIXED", value: 1_000_000 }, platformFeeBps: FEE, maxOrderKobo: MAX_ORDER });
    expect(ok.ok).toBe(true);
    const over = quoteMargin({ options, margin: { type: "FIXED", value: 1_000_001 }, platformFeeBps: FEE, maxOrderKobo: MAX_ORDER });
    expect(over).toMatchObject({ ok: false, reason: "over_max_order", option: "Large", sellingKobo: 50_000_001, maxOrderKobo: MAX_ORDER });
  });
});

describe("suggested profit", () => {
  it("is about 15% and makes the selling price a round ₦50", () => {
    expect(suggestedProfitKobo(150_000)).toBe(25_000); // ₦1,725 → sells at ₦1,750
    expect(suggestedProfitKobo(1_150_000)).toBe(175_000); // ₦13,225 → ₦13,250
    expect(suggestedProfitKobo(420_000)).toBe(65_000); // ₦4,830 → ₦4,850
    for (const base of [5_000, 12_345, 150_000, 999_999, 49_000_000]) {
      const sell = base + suggestedProfitKobo(base);
      expect(sell % 5_000, `base ${base}`).toBe(0);
      expect(sell).toBeGreaterThan(base);
    }
  });

  it("takes other percentages for the quick picks, and never suggests less than ₦50", () => {
    expect(suggestedProfitKobo(150_000, 1_000)).toBe(15_000); // ₦1,650
    expect(suggestedProfitKobo(150_000, 3_000)).toBe(45_000); // ₦1,950
    expect(suggestedProfitKobo(170_000, 0)).toBe(5_000);
  });
});

describe("price range across options", () => {
  it("gives the cheapest and dearest selling price", () => {
    expect(sellingPriceRange([600_000, 650_000, 600_000], { type: "FIXED", value: 50_000 })).toEqual({ minKobo: 650_000, maxKobo: 700_000 });
    expect(() => sellingPriceRange([], { type: "FIXED", value: 0 })).toThrow(MoneyError);
  });
});

describe("share messages", () => {
  it("builds a WhatsApp message with the price and link", () => {
    const msg = productShareMessage({ title: "Zobo (pack of 6)", priceKobo: 345_000, priceVaries: false, campus: "UNILAG", url: "https://campusplug.ng/s/ada-snacks/p/ZOBO6P" });
    expect(msg).toBe("Zobo (pack of 6)\n₦3,450, delivered on UNILAG campus.\nOrder here: https://campusplug.ng/s/ada-snacks/p/ZOBO6P");
    expect(productShareMessage({ title: "Jeans", priceKobo: 700_000, priceVaries: true, campus: null, url: "u" })).toBe("Jeans\nFrom ₦7,000.\nOrder here: u");
    expect(storeShareMessage({ storeName: "Ada's", url: "u" })).toContain("Ada's");
    expect(priceLabel(100_000, true)).toBe("from ₦1,000");
    expect(shareCardFileName("ZOBO6P")).toBe("campusplug-zobo6p.jpg");
  });

  it("encodes the message for wa.me", () => {
    const href = whatsAppHref("Zobo & chips\n₦1,000 https://x.ng/s/a?b=1");
    expect(href.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(href.slice("https://wa.me/?text=".length))).toBe("Zobo & chips\n₦1,000 https://x.ng/s/a?b=1");
    expect(href).not.toMatch(/\s/);
    expect(href.slice("https://wa.me/?text=".length)).not.toMatch(/[&?#]/);
  });
});
