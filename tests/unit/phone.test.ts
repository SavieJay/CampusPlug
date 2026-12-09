import { describe, expect, it } from "vitest";
import { formatNgPhone, maskNgPhone, normalizeNgPhone, toIntlDigits } from "@/lib/phone";

describe("normalizeNgPhone", () => {
  it.each([
    ["08031234567", "+2348031234567"],
    ["0803 123 4567", "+2348031234567"],
    ["0803-123-4567", "+2348031234567"],
    ["(0803) 123 4567", "+2348031234567"],
    ["8031234567", "+2348031234567"],
    ["2348031234567", "+2348031234567"],
    ["+2348031234567", "+2348031234567"],
    ["+234 803 123 4567", "+2348031234567"],
    ["+234 0803 123 4567", "+2348031234567"],
    ["07061234567", "+2347061234567"],
    ["09151234567", "+2349151234567"],
    ["08131234567", "+2348131234567"],
  ])("%s → %s", (input, expected) => {
    expect(normalizeNgPhone(input)).toBe(expected);
  });

  it.each([
    ["", "empty"],
    ["0803123456", "too short"],
    ["080312345678", "too long"],
    ["06031234567", "bad prefix"],
    ["08531234567", "bad second digit"],
    ["+447911123456", "UK number"],
    ["+18031234567", "US number"],
    ["0803abc4567", "letters"],
    ["0803123456 7 8", "extra digits"],
  ])("rejects %s (%s)", (input) => {
    expect(normalizeNgPhone(input)).toBeNull();
  });
});

describe("display helpers", () => {
  it("formats the local way", () => {
    expect(formatNgPhone("+2348031234567")).toBe("0803 123 4567");
  });
  it("masks the middle digits", () => {
    expect(maskNgPhone("+2348031234567")).toBe("0803 *** 4567");
  });
  it("produces gateway digits without +", () => {
    expect(toIntlDigits("+2348031234567")).toBe("2348031234567");
  });
});
