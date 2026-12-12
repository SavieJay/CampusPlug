import { describe, expect, it } from "vitest";
import { hasContactDetails, smsSafe } from "@/lib/sms-text";

describe("text people typed, going into our SMS", () => {
  it("drops account and phone numbers and links", () => {
    expect(smsSafe("Ada. NEW ACCT: Opay 8012345678 pay here")).toBe("Ada. NEW ACCT: Opay pay here");
    expect(smsSafe("Call 0803 123 4567")).toBe("Call");
    expect(smsSafe("Call +234-803-123-4567 now")).toBe("Call now");
    expect(smsSafe("Pay at https://evil.example/pay now")).toBe("Pay at now");
    expect(smsSafe("see www.evil.example")).toBe("see");
    expect(smsSafe("pay.adashop.ng today")).toBe("today");
  });

  it("keeps ordinary names, short numbers and model names", () => {
    expect(smsSafe("Ada's Snacks")).toBe("Ada's Snacks");
    expect(smsSafe("20000mAh power bank")).toBe("20000mAh power bank");
    expect(smsSafe("Malt x 6 (33cl)")).toBe("Malt x 6 (33cl)");
    expect(smsSafe("24/7 Gadgets")).toBe("24/7 Gadgets");
  });

  it("cuts long text", () => {
    expect(smsSafe("a".repeat(50), 10)).toBe(`${"a".repeat(9)}…`);
  });

  it("flags names that carry contact details", () => {
    expect(hasContactDetails("Ada 08031234567")).toBe(true);
    expect(hasContactDetails("ada.ng")).toBe(true);
    expect(hasContactDetails("Ada's Snacks")).toBe(false);
    // The regexes are global: repeated calls must give the same answer.
    expect(hasContactDetails("Ada 08031234567")).toBe(true);
    expect(hasContactDetails("Ada 08031234567")).toBe(true);
  });
});
