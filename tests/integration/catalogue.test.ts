import { afterAll, describe, expect, it } from "vitest";
import { browseCatalogue, catalogueProduct, parseCatalogueQuery, type CatalogueQuery } from "@/server/catalogue/browse";
import { createDbClient } from "@/server/db";
import { addStoreItem } from "@/server/storefront/store";
import { anyCampus, boostProduct, createProduct, createReseller, createSupplier, uniqueSuffix } from "../support/factories";

const db = createDbClient();
afterAll(() => db.$disconnect());

/** Every test's products carry a unique word, so other tests' data never shows up in its searches. */
function token() {
  return `zq${uniqueSuffix()}`;
}

async function browse(storefrontId: string, query: Partial<CatalogueQuery> & { q: string }, opts: { now?: Date; pageSize?: number } = {}) {
  const campus = await anyCampus(db);
  const full = { ...parseCatalogueQuery({}, campus.id), ...query };
  return browseCatalogue(db, { query: full, storefrontId, ...opts });
}

describe("reseller catalogue", () => {
  it("lists only live, in-stock products from active suppliers that deliver to the campus", async () => {
    const t = token();
    const unilag = await anyCampus(db);
    const lasu = await db.campus.findUniqueOrThrow({ where: { slug: "lasu" } });
    const { store } = await createReseller(db);
    const { supplier } = await createSupplier(db);
    const live = await createProduct(db, supplier, { title: `${t} live` });
    for (const status of ["DRAFT", "PENDING_REVIEW", "PAUSED", "REMOVED"] as const) await createProduct(db, supplier, { title: `${t} ${status}`, status });
    await createProduct(db, supplier, { title: `${t} sold out`, variants: [["Default", 0]] });
    await createProduct(db, supplier, { title: `${t} hidden option`, variants: [["Hidden", 5, null, false]] });
    const someInStock = await createProduct(db, supplier, { title: `${t} one option left`, variants: [["S", 0], ["M", 2]] });

    const paused = await createSupplier(db, { isPaused: true });
    await createProduct(db, paused.supplier, { title: `${t} paused supplier` });
    const deleted = await createSupplier(db);
    await db.user.update({ where: { id: deleted.user.id }, data: { status: "DELETED" } });
    await createProduct(db, deleted.supplier, { title: `${t} deleted supplier` });
    const lasuOnly = await createSupplier(db, { deliversTo: [lasu.id] });
    const elsewhere = await createProduct(db, lasuOnly.supplier, { title: `${t} lasu only` });

    const mine = await browse(store.id, { q: t, campusId: unilag.id });
    expect(mine.items.map((i) => i.id).sort()).toEqual([live.id, someInStock.id].sort());
    expect(mine.total).toBe(2);
    expect(mine.items.find((i) => i.id === someInStock.id)).toMatchObject({ inStock: 2, minBaseKobo: 150_000 });

    const anyCampusResult = await browse(store.id, { q: t, campusId: null });
    expect(anyCampusResult.items.map((i) => i.id).sort()).toEqual([live.id, someInStock.id, elsewhere.id].sort());
    const atLasu = await browse(store.id, { q: t, campusId: lasu.id });
    expect(atLasu.items.map((i) => i.id)).toEqual([elsewhere.id]);
  });

  it("matches every search word against the title, description, category or supplier", async () => {
    const t = token();
    const { store } = await createReseller(db);
    const { supplier } = await createSupplier(db, { businessName: `Denim House ${t}` });
    const jacket = await createProduct(db, supplier, {
      title: `Blue jacket ${t}`,
      description: "Heavy cotton, great for harmattan",
      categorySlug: "fashion-thrift",
    });
    const run = async (q: string) => (await browse(store.id, { q, campusId: null })).items.map((i) => i.id);
    expect(await run(`${t} JACKET`)).toEqual([jacket.id]);
    expect(await run(`${t} harmattan`)).toEqual([jacket.id]); // description
    expect(await run(`${t} thrift`)).toEqual([jacket.id]); // category name
    expect(await run(`denim ${t}`)).toEqual([jacket.id]); // supplier name
    expect(await run(`${t} jacket red`)).toEqual([]); // every word must match
    expect(await run(`${t} %`)).toEqual([jacket.id]); // "%" and "_" are dropped, never used as SQL wildcards
  });

  it("filters by category and pay on delivery, and sorts by price or newest", async () => {
    const t = token();
    const { store } = await createReseller(db);
    const { supplier } = await createSupplier(db);
    const now = Date.now();
    const cheap = await createProduct(db, supplier, { title: `${t} cheap`, basePriceKobo: 50_000, allowPayOnDelivery: true, createdAt: new Date(now - 3000) });
    const mid = await createProduct(db, supplier, { title: `${t} mid`, basePriceKobo: 150_000, categorySlug: "provisions", createdAt: new Date(now - 1000) });
    const dear = await createProduct(db, supplier, { title: `${t} dear`, basePriceKobo: 900_000, allowPayOnDelivery: true, createdAt: new Date(now - 2000) });
    const ids = async (q: Partial<CatalogueQuery>) => (await browse(store.id, { q: t, campusId: null, ...q })).items.map((i) => i.id);

    expect(await ids({ sort: "price_asc" })).toEqual([cheap.id, mid.id, dear.id]);
    expect(await ids({ sort: "price_desc" })).toEqual([dear.id, mid.id, cheap.id]);
    expect(await ids({ sort: "newest" })).toEqual([mid.id, dear.id, cheap.id]);
    expect(await ids({ payOnDelivery: true, sort: "price_asc" })).toEqual([cheap.id, dear.id]);
    const provisions = await db.category.findUniqueOrThrow({ where: { slug: "provisions" } });
    expect(await ids({ categoryId: provisions.id })).toEqual([mid.id]);
  });

  it("pages through results", async () => {
    const t = token();
    const { store } = await createReseller(db);
    const { supplier } = await createSupplier(db);
    for (let i = 0; i < 5; i++) await createProduct(db, supplier, { title: `${t} item ${i}`, basePriceKobo: 10_000 * (i + 1) });
    const page = (n: number) => browse(store.id, { q: t, campusId: null, sort: "price_asc", page: n }, { pageSize: 2 });
    const [p1, p2, p3, p9] = await Promise.all([page(1), page(2), page(3), page(9)]);
    expect([p1.items.length, p2.items.length, p3.items.length]).toEqual([2, 2, 1]);
    expect(p1.pageCount).toBe(3);
    expect(new Set([...p1.items, ...p2.items, ...p3.items].map((i) => i.id)).size).toBe(5);
    expect(p9.page).toBe(3); // past the end: the last page
  });

  it("flags products already in the reseller's store", async () => {
    const t = token();
    const { store } = await createReseller(db);
    const { supplier } = await createSupplier(db);
    const a = await createProduct(db, supplier, { title: `${t} a` });
    const b = await createProduct(db, supplier, { title: `${t} b` });
    await addStoreItem(db, store.id, { productId: a.id, marginType: "FIXED", margin: "200" });
    const result = await browse(store.id, { q: t, campusId: null });
    expect(Object.fromEntries(result.items.map((i) => [i.id, i.inMyStore]))).toEqual({ [a.id]: true, [b.id]: false });
  });
});

describe("boosted products in the catalogue (D22)", () => {
  it("lead the page, labelled Promoted, up to the slot limit, rotating through pages", async () => {
    const t = token();
    const now = new Date();
    const { store } = await createReseller(db);
    const { supplier } = await createSupplier(db);
    const boosted = [];
    for (let i = 0; i < 4; i++) {
      const p = await createProduct(db, supplier, { title: `${t} boosted ${i}`, basePriceKobo: 900_000 + i });
      await boostProduct(db, p, "active", now);
      boosted.push(p.id);
    }
    const plain = [];
    for (const when of ["expired", "future", "pending"] as const) {
      const p = await createProduct(db, supplier, { title: `${t} ${when} boost`, basePriceKobo: 10_000 });
      await boostProduct(db, p, when, now);
      plain.push(p.id);
    }
    for (let i = 0; i < 3; i++) plain.push((await createProduct(db, supplier, { title: `${t} plain ${i}`, basePriceKobo: 20_000 })).id);

    const config = await db.platformConfig.findUniqueOrThrow({ where: { id: 1 } });
    expect(config.boostSlotsPerPage).toBe(3);

    const seenPromoted = new Set<string>();
    for (const page of [1, 2, 3]) {
      const result = await browse(store.id, { q: t, campusId: null, sort: "price_asc", page }, { now, pageSize: 4 });
      const promoted = result.items.filter((i) => i.promoted);
      expect(promoted).toHaveLength(3);
      expect(result.items.slice(0, 3).every((i) => i.promoted)).toBe(true); // first on the page
      for (const p of promoted) {
        expect(boosted).toContain(p.id); // only running, paid boosts
        seenPromoted.add(p.id);
      }
      // A product never appears twice on one page.
      expect(new Set(result.items.map((i) => i.id)).size).toBe(result.items.length);
    }
    expect(seenPromoted.size).toBe(4); // every boosted product got a turn

    // Expired, future and unpaid boosts don't promote: those products keep their normal place.
    const first = await browse(store.id, { q: t, campusId: null, sort: "price_asc", page: 1 }, { now, pageSize: 4 });
    expect(first.items[3]).toMatchObject({ id: plain[0], promoted: false }); // the cheapest organic product
    expect(first.total).toBe(10);
  });

  it("never override filters, search, stock, moderation or a paused supplier", async () => {
    const t = token();
    const now = new Date();
    const { store } = await createReseller(db);
    const { supplier } = await createSupplier(db);
    const visible = await createProduct(db, supplier, { title: `${t} visible`, basePriceKobo: 10_000 });

    const soldOut = await createProduct(db, supplier, { title: `${t} boosted sold out`, variants: [["Default", 0]] });
    const inReview = await createProduct(db, supplier, { title: `${t} boosted in review`, status: "PENDING_REVIEW" });
    const otherCategory = await createProduct(db, supplier, { title: `${t} boosted other category`, categorySlug: "provisions" });
    const pausedSupplier = await createSupplier(db, { isPaused: true });
    const fromPaused = await createProduct(db, pausedSupplier.supplier, { title: `${t} boosted paused supplier` });
    const unrelated = await createProduct(db, supplier, { title: `unrelated ${token()} boosted` });
    for (const p of [soldOut, inReview, otherCategory, fromPaused, unrelated]) await boostProduct(db, p, "active", now);

    const snacks = await db.category.findUniqueOrThrow({ where: { slug: "snacks-drinks" } });
    const result = await browse(store.id, { q: t, campusId: null, categoryId: snacks.id }, { now });
    expect(result.items.map((i) => [i.id, i.promoted])).toEqual([[visible.id, false]]);

    const allCategories = await browse(store.id, { q: t, campusId: null }, { now });
    expect(allCategories.items.map((i) => [i.id, i.promoted])).toEqual([
      [otherCategory.id, true],
      [visible.id, false],
    ]);
  });

  it("can be switched off by setting the slots to 0", async () => {
    const t = token();
    const { store } = await createReseller(db);
    const { supplier } = await createSupplier(db);
    const p = await createProduct(db, supplier, { title: `${t} boosted` });
    await boostProduct(db, p);
    await db.platformConfig.update({ where: { id: 1 }, data: { boostSlotsPerPage: 0 } });
    try {
      const result = await browse(store.id, { q: t, campusId: null });
      expect(result.items.map((i) => [i.id, i.promoted])).toEqual([[p.id, false]]);
    } finally {
      await db.platformConfig.update({ where: { id: 1 }, data: { boostSlotsPerPage: 3 } });
    }
  });
});

describe("catalogue product page", () => {
  it("shows options, delivery and the reseller's margin once added", async () => {
    const t = token();
    const { store } = await createReseller(db);
    const lasu = await db.campus.findUniqueOrThrow({ where: { slug: "lasu" } });
    const unilag = await anyCampus(db);
    const { supplier } = await createSupplier(db, { deliversTo: [unilag.id, lasu.id] });
    const p = await createProduct(db, supplier, { title: `${t} jeans`, basePriceKobo: 600_000, variants: [["Waist 30", 2], ["Waist 36", 0, 650_000]] });

    const before = await catalogueProduct(db, p.id, store.id);
    expect(before).toMatchObject({ availability: "available", storeItem: null });
    expect(before!.options.map((o) => [o.label, o.baseKobo, o.stock])).toEqual([
      ["Waist 30", 600_000, 2],
      ["Waist 36", 650_000, 0],
    ]);
    expect(before!.deliveryRates.map((r) => r.campus.shortName).sort()).toEqual(["LASU", "UNILAG"]);

    await addStoreItem(db, store.id, { productId: p.id, marginType: "PERCENT", margin: "12.5" });
    const after = await catalogueProduct(db, p.id, store.id);
    expect(after?.storeItem).toMatchObject({ margin: { type: "PERCENT", value: 1_250 } });
    expect(after?.storeItem?.code).toMatch(/^[A-Z0-9]{6}$/);
  });

  it("hides products that left the catalogue, unless they're in this reseller's store", async () => {
    const t = token();
    const mine = await createReseller(db);
    const other = await createReseller(db);
    const { supplier } = await createSupplier(db);
    const p = await createProduct(db, supplier, { title: `${t} soon paused` });
    const draft = await createProduct(db, supplier, { title: `${t} draft`, status: "DRAFT" });
    await addStoreItem(db, mine.store.id, { productId: p.id, marginType: "FIXED", margin: "100" });
    await db.product.update({ where: { id: p.id }, data: { status: "PAUSED" } });

    expect(await catalogueProduct(db, p.id, mine.store.id)).toMatchObject({ availability: "unavailable" });
    expect(await catalogueProduct(db, p.id, other.store.id)).toBeNull();
    expect(await catalogueProduct(db, draft.id, mine.store.id)).toBeNull();
    expect(await catalogueProduct(db, "not-an-id!", mine.store.id)).toBeNull();
  });
});
