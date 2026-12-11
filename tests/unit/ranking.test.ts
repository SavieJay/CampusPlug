import { describe, expect, it } from "vitest";
import { catalogueSearchParams, catalogueWhere, parseCatalogueQuery, searchWords } from "@/server/catalogue/browse";
import { mergeCataloguePage, pickPromoted, rotationSeed, ROTATION_WINDOW_MS } from "@/server/catalogue/ranking";

const items = (...ids: string[]) => ids.map((id) => ({ id }));
const ids = (list: { id: string }[]) => list.map((i) => i.id);

describe("promoted slots (D22)", () => {
  const boosted = items("a", "b", "c", "d", "e");

  it("never shows more than the slots allow", () => {
    expect(pickPromoted(boosted, { slots: 3, page: 1, seed: 0 })).toHaveLength(3);
    expect(pickPromoted(boosted, { slots: 0, page: 1, seed: 0 })).toEqual([]);
    expect(pickPromoted([], { slots: 3, page: 1, seed: 0 })).toEqual([]);
  });

  it("shows every boosted product when fewer qualify than there are slots", () => {
    expect(ids(pickPromoted(items("b", "a"), { slots: 3, page: 1, seed: 0 })).sort()).toEqual(["a", "b"]);
    // ...on every page, with the lead rotating.
    expect(ids(pickPromoted(items("a", "b"), { slots: 3, page: 1, seed: 0 }))).toEqual(["a", "b"]);
    expect(ids(pickPromoted(items("a", "b"), { slots: 3, page: 1, seed: 1 }))).toEqual(["b", "a"]);
  });

  it("rotates through all boosted products across pages when more qualify", () => {
    const page1 = ids(pickPromoted(boosted, { slots: 3, page: 1, seed: 0 }));
    const page2 = ids(pickPromoted(boosted, { slots: 3, page: 2, seed: 0 }));
    expect(page1).toEqual(["a", "b", "c"]);
    expect(page2).toEqual(["d", "e", "a"]);
    expect(new Set([...page1, ...page2]).size).toBe(5);
  });

  it("moves the first page's slots along every hour", () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 5; seed++) seen.add(ids(pickPromoted(boosted, { slots: 3, page: 1, seed }))[0]!);
    expect(seen.size).toBe(5); // every boosted product leads page 1 at some point
    const t = new Date("2026-12-11T10:15:00Z");
    expect(rotationSeed(t)).toBe(rotationSeed(new Date(t.getTime() + 30 * 60_000)));
    expect(rotationSeed(new Date(t.getTime() + ROTATION_WINDOW_MS))).toBe(rotationSeed(t) + 1);
  });

  it("is stable for the same page and hour, whatever order the database returns", () => {
    const a = ids(pickPromoted(items("c", "a", "e", "b", "d"), { slots: 3, page: 1, seed: 7 }));
    const b = ids(pickPromoted(items("e", "d", "c", "b", "a"), { slots: 3, page: 1, seed: 7 }));
    expect(a).toEqual(b);
  });

  it("ignores duplicate candidates", () => {
    expect(ids(pickPromoted(items("a", "a", "b"), { slots: 3, page: 1, seed: 0 }))).toEqual(["a", "b"]);
  });
});

describe("catalogue page merge", () => {
  it("puts promoted products first, labelled, without repeating them below", () => {
    const page = mergeCataloguePage(items("x", "y"), items("p", "x", "q", "r"));
    expect(page.map((p) => [p.id, p.promoted])).toEqual([
      ["x", true],
      ["y", true],
      ["p", false],
      ["q", false],
      ["r", false],
    ]);
  });

  it("only promotes the products it's given (the caller filters them like the organic list)", () => {
    const page = mergeCataloguePage([], items("p", "q"));
    expect(page.every((p) => !p.promoted)).toBe(true);
  });
});

describe("catalogue query", () => {
  const MY_CAMPUS = "cmycampus0000000000000000";

  it("defaults to newest, page 1, the reseller's campus", () => {
    expect(parseCatalogueQuery({}, MY_CAMPUS)).toEqual({ q: "", categoryId: null, campusId: MY_CAMPUS, payOnDelivery: false, sort: "newest", page: 1 });
  });

  it("reads filters, and falls back to defaults for anything malformed", () => {
    const q = parseCatalogueQuery({ q: "  power   bank ", category: "ccat1", campus: "any", pod: "1", sort: "price_asc", page: "3" }, MY_CAMPUS);
    expect(q).toEqual({ q: "power bank", categoryId: "ccat1", campusId: null, payOnDelivery: true, sort: "price_asc", page: 3 });
    const bad = parseCatalogueQuery({ category: "x'; drop", campus: "../../", sort: "random", page: "-2", pod: "yes" }, MY_CAMPUS);
    expect(bad).toEqual({ q: "", categoryId: null, campusId: MY_CAMPUS, payOnDelivery: false, sort: "newest", page: 1 });
    expect(parseCatalogueQuery({ page: "1.5" }, null).page).toBe(1);
    expect(parseCatalogueQuery({ q: ["first", "second"] }, null).q).toBe("first");
    expect(parseCatalogueQuery({ q: "x".repeat(100) }, null).q).toHaveLength(60);
  });

  it("writes short pagination links, leaving out defaults", () => {
    const q = parseCatalogueQuery({ q: "zobo", campus: "any" }, MY_CAMPUS);
    expect(catalogueSearchParams(q, MY_CAMPUS, 2).toString()).toBe("q=zobo&campus=any&page=2");
    expect(catalogueSearchParams(parseCatalogueQuery({}, MY_CAMPUS), MY_CAMPUS, 1).toString()).toBe("");
  });

  it("splits search into at most 5 words, with LIKE wildcards removed", () => {
    expect(searchWords("Power  BANK")).toEqual(["power", "bank"]);
    expect(searchWords("100% cotton_shirt")).toEqual(["100", "cotton", "shirt"]);
    expect(searchWords("a b c d e f g")).toHaveLength(5);
  });

  it("filters to live, in-stock products from active suppliers, whatever the search", () => {
    const where = catalogueWhere({ q: "zobo", categoryId: null, campusId: "c1", payOnDelivery: true });
    expect(where).toMatchObject({
      status: "ACTIVE",
      allowPayOnDelivery: true,
      supplier: { isPaused: false, user: { status: "ACTIVE" }, deliveryRates: { some: { campusId: "c1", isActive: true } } },
      variants: { some: { isActive: true, stock: { gt: 0 } } },
    });
  });
});
