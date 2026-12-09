import { describe, expect, it } from "vitest";
import { screenListing } from "@/lib/moderation";

describe("prohibited-items screening", () => {
  it("flags obvious prohibited listings for review", () => {
    expect(screenListing("Codeine syrup, original")).toMatchObject({ flagged: true, reasons: ["DRUGS"] });
    expect(screenListing("Gucci bag", "Master copy, looks original")).toMatchObject({ flagged: true, reasons: ["COUNTERFEIT"] });
    expect(screenListing("WAEC expo 2026 available")).toMatchObject({ flagged: true, reasons: ["EXAM_MATERIALS"] });
    expect(screenListing("Pepper spray for self defence")).toMatchObject({ flagged: true, reasons: ["WEAPONS"] });
  });

  it("does not flag normal campus goods that share words with prohibited ones", () => {
    for (const text of [
      "Hot glue gun with 10 sticks",
      "Expo dry-erase markers, pack of 4",
      "Arizona iced tea, 680ml",
      "Lean beef suya spice",
      "Weeding fork for the farm practical", // "weed" only as a whole word
      "Past questions and answers for GST 101",
      "Original Tecno charger",
    ]) {
      expect(screenListing(text), text).toEqual({ flagged: false });
    }
  });

  it("matches across line breaks and extra spaces", () => {
    expect(screenListing("first\n  copy sneakers")).toMatchObject({ flagged: true, matches: ["first\n  copy"] });
  });
});
