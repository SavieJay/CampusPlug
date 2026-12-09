import { describe, expect, it } from "vitest";
import { koboToNairaInput } from "@/lib/money";
import { productInputSchema, type ProductInput } from "@/server/catalogue/products";

const valid: ProductInput = {
  title: "Plantain chips (pack of 10)",
  description: "Crunchy, lightly salted, made fresh every week.",
  categoryId: "cat_1",
  basePrice: "2,500",
  marginMin: "100",
  marginMax: "",
  allowPayOnDelivery: true,
  variants: [{ label: "Default", stock: 40 }],
};

function fieldErrors(input: unknown) {
  const r = productInputSchema.safeParse(input);
  if (r.success) return {};
  return Object.fromEntries(r.error.issues.map((i) => [i.path.join("."), i.message]));
}

describe("product input", () => {
  it("parses naira strings to kobo and fills defaults", () => {
    const p = productInputSchema.parse(valid);
    expect(p.basePrice).toBe(250_000);
    expect(p.marginMin).toBe(10_000);
    expect(p.marginMax).toBeNull();
    expect(p.variants[0]).toMatchObject({ label: "Default", stock: 40, price: null, isActive: true });
  });

  it("accepts kobo precision and ₦ prefixes", () => {
    expect(productInputSchema.parse({ ...valid, basePrice: "₦1,500.50" }).basePrice).toBe(150_050);
  });

  it("explains bad prices, per field", () => {
    expect(fieldErrors({ ...valid, basePrice: "" })).toEqual({ basePrice: "Enter your price" });
    expect(fieldErrors({ ...valid, basePrice: "abc" })).toEqual({ basePrice: "Enter an amount in naira, e.g. 1500" });
    expect(fieldErrors({ ...valid, basePrice: "20" })).toEqual({ basePrice: "Must be at least ₦50" });
    expect(fieldErrors({ ...valid, basePrice: "600000" })).toEqual({ basePrice: "Must be at most ₦500,000" });
    expect(fieldErrors({ ...valid, basePrice: "1500.555" })).toEqual({ basePrice: "Enter an amount in naira, e.g. 1500" });
  });

  it("requires the maximum profit to be at least the minimum", () => {
    expect(fieldErrors({ ...valid, marginMin: "500", marginMax: "200" })).toEqual({ marginMax: "Must be at least the minimum profit" });
    expect(productInputSchema.parse({ ...valid, marginMin: "200", marginMax: "200" }).marginMax).toBe(20_000);
  });

  it("checks options: unique names, whole-number stock, at least one available", () => {
    expect(
      fieldErrors({ ...valid, variants: [{ label: "Large", stock: 1 }, { label: "large", stock: 2 }] }),
    ).toEqual({ "variants.1.label": "Two options have the same name" });
    expect(fieldErrors({ ...valid, variants: [{ label: "L", stock: 1.5 }] })).toEqual({ "variants.0.stock": "Whole numbers only" });
    expect(fieldErrors({ ...valid, variants: [{ label: "L", stock: -1 }] })).toEqual({ "variants.0.stock": "Stock can't be negative" });
    expect(fieldErrors({ ...valid, variants: [{ label: "L", stock: 1, isActive: false }] })).toEqual({ variants: "At least one option must be available" });
    expect(fieldErrors({ ...valid, variants: [] })).toEqual({ variants: "Add at least one option" });
  });

  it("variant prices override the base price within the same limits", () => {
    expect(productInputSchema.parse({ ...valid, variants: [{ label: "XL", stock: 1, price: "3000" }] }).variants[0]!.price).toBe(300_000);
    expect(fieldErrors({ ...valid, variants: [{ label: "XL", stock: 1, price: "10" }] })).toEqual({ "variants.0.price": "Must be at least ₦50" });
  });

  it("trims text and enforces lengths", () => {
    expect(fieldErrors({ ...valid, title: "  a " })).toEqual({ title: "Give your product a name" });
    expect(fieldErrors({ ...valid, description: "short" })).toEqual({ description: "Describe it in a sentence or two" });
  });
});

describe("koboToNairaInput", () => {
  it("round-trips with the form fields", () => {
    expect(koboToNairaInput(150_000)).toBe("1500");
    expect(koboToNairaInput(150_050)).toBe("1500.50");
    expect(koboToNairaInput(5)).toBe("0.05");
    expect(koboToNairaInput(null)).toBe("");
  });
});
