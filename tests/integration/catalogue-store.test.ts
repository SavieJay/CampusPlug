import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { browseCatalogue, parseCatalogueParams } from "@/server/catalogue/catalogue";
import { createDbClient, type Db } from "@/server/db";
import { myStoreItems, removeStoreItem, resellerForUser, saveStoreItem, updateStoreSettings, type ResellerContext } from "@/server/reseller/store";
import { publicStorefront, publicStoreItem } from "@/server/storefront/public";
import { anyCampus, createUser } from "../support/factories";

const db: Db = createDbClient();
afterAll(() => db.$disconnect());

/** A word unique to this run, put in product titles so searches only see this file's products. */
const TOKEN = `zq${Date.now().toString(36)}${randomInt(0, 1e6).toString(36)}`;
const filters = (extra: Record<string, string> = {}) => parseCatalogueParams({ q: TOKEN, ...extra });

let unilag: { id: string };
let lasu: { id: string };
let snacks: { id: string };
let gadgets: { id: string };

async function supplier(opts: { paused?: boolean; rating?: [number, number] } = {}) {
  const user = await createUser(db, { name: "Cat Supplier" });
  const suffix = `${Date.now().toString(36)}${randomInt(0, 1e6).toString(36)}`;
  return db.supplierProfile.create({
    data: {
      userId: user.id,
      businessName: `Cat ${suffix}`,
      slug: `cat-${suffix}`,
      campusId: unilag.id,
      isPaused: opts.paused ?? false,
      ratingSum: opts.rating?.[0] ?? 0,
      ratingCount: opts.rating?.[1] ?? 0,
    },
  });
}

async function product(
  supplierId: string,
  opts: { title?: string; price?: number; stock?: number; status?: "ACTIVE" | "DRAFT" | "PAUSED"; campusId?: string; categoryId?: string; createdAt?: Date; variants?: { label: string; stock: number; priceOverrideKobo?: number }[] } = {},
) {
  return db.product.create({
    data: {
      supplierId,
      campusId: opts.campusId ?? unilag.id,
      categoryId: opts.categoryId ?? snacks.id,
      title: `${opts.title ?? "Item"} ${TOKEN}`,
      slug: `p-${randomInt(0, 1e9)}`,
      description: "A test product",
      basePriceKobo: opts.price ?? 100_000,
      status: opts.status ?? "ACTIVE",
      createdAt: opts.createdAt,
      variants: { create: opts.variants ?? [{ label: "Default", stock: opts.stock ?? 5 }] },
      images: { create: [{ storageKey: "seed/x.webp", url: "/seed/plantain-chips.webp", width: 600, height: 600, bytes: 0 }] },
    },
  });
}

async function boost(productId: string, supplierId: string, active = true) {
  const plan = await db.boostPlan.findFirstOrThrow();
  const now = Date.now();
  return db.productBoost.create({
    data: {
      productId,
      supplierId,
      planId: plan.id,
      priceKobo: plan.priceKobo,
      durationHours: plan.durationHours,
      status: "ACTIVE",
      startsAt: new Date(now - (active ? 3_600_000 : 7_200_000)),
      endsAt: new Date(now + (active ? 3_600_000 : -3_600_000)),
    },
  });
}

async function reseller(): Promise<ResellerContext> {
  const user = await createUser(db, { name: "Cat Reseller" });
  const slug = `r${randomInt(0, 1e9)}`;
  await db.resellerProfile.create({
    data: { userId: user.id, displayName: "Cat Reseller", storefronts: { create: { slug, name: "Cat Store", campusId: unilag.id } } },
  });
  return resellerForUser(db, user.id);
}

beforeAll(async () => {
  unilag = await anyCampus(db);
  lasu = await db.campus.findUniqueOrThrow({ where: { slug: "lasu" } });
  snacks = await db.category.findUniqueOrThrow({ where: { slug: "snacks-drinks" } });
  gadgets = await db.category.findUniqueOrThrow({ where: { slug: "phones-gadgets" } });
});

describe("catalogue", () => {
  it("shows only live, in-stock products from suppliers whose store is open", async () => {
    const open = await supplier();
    const paused = await supplier({ paused: true });
    const live = await product(open.id, { title: "Live" });
    await product(open.id, { title: "Draft", status: "DRAFT" });
    await product(open.id, { title: "Paused", status: "PAUSED" });
    await product(open.id, { title: "Soldout", stock: 0 });
    await product(paused.id, { title: "Closedshop" });
    const res = await browseCatalogue(db, filters({ campus: "all" }));
    const titles = [...res.promoted, ...res.items].map((c) => c.title.split(" ")[0]);
    expect(titles).toContain("Live");
    for (const hidden of ["Draft", "Paused", "Soldout", "Closedshop"]) expect(titles).not.toContain(hidden);
    expect(res.items.find((c) => c.id === live.id)).toMatchObject({ basePriceKobo: 100_000, stock: 5, promoted: false });
  });

  it("filters by campus (the reseller's own by default), category, price and supplier rating", async () => {
    const s = await supplier();
    const rated = await supplier({ rating: [45, 10] }); // 4.5 stars
    const low = await supplier({ rating: [25, 10] }); // 2.5 stars
    await product(s.id, { title: "Lasuitem", campusId: lasu.id });
    await product(s.id, { title: "Gadget", categoryId: gadgets.id, price: 900_000 });
    await product(rated.id, { title: "Rated" });
    await product(low.id, { title: "Lowrated" });
    const titles = async (extra: Record<string, string>, home?: string) =>
      (await browseCatalogue(db, filters(extra), { homeCampusId: home })).items.map((c) => c.title.split(" ")[0]).sort();

    expect(await titles({}, unilag.id)).not.toContain("Lasuitem");
    expect(await titles({ campus: "lasu" })).toEqual(["Lasuitem"]);
    expect(await titles({ campus: "all" })).toContain("Lasuitem");
    expect(await titles({ campus: "all", category: "phones-gadgets" })).toEqual(["Gadget"]);
    expect(await titles({ campus: "all", min: "5000" })).toEqual(["Gadget"]);
    expect(await titles({ campus: "all", max: "5000" })).not.toContain("Gadget");
    expect(await titles({ campus: "all", rating: "4" })).toEqual(["Rated"]);
    expect(await titles({ campus: "all", rating: "3" })).toEqual(["Rated"]);
  });

  it("sorts by price and pages through results", async () => {
    const s = await supplier();
    const word = `sort${randomInt(0, 1e6)}`;
    for (const price of [300_000, 100_000, 200_000]) await product(s.id, { title: word, price });
    const q = { q: word } as Record<string, string>;
    const asc = await browseCatalogue(db, parseCatalogueParams({ ...q, campus: "all", sort: "price_asc" }));
    expect(asc.items.map((c) => c.basePriceKobo)).toEqual([100_000, 200_000, 300_000]);
    const desc = await browseCatalogue(db, parseCatalogueParams({ ...q, campus: "all", sort: "price_desc" }));
    expect(desc.items.map((c) => c.basePriceKobo)).toEqual([300_000, 200_000, 100_000]);
    const page1 = await browseCatalogue(db, parseCatalogueParams({ ...q, campus: "all", sort: "price_asc" }), { pageSize: 2 });
    const page2 = await browseCatalogue(db, parseCatalogueParams({ ...q, campus: "all", sort: "price_asc", page: "2" }), { pageSize: 2 });
    expect([page1.hasMore, page2.hasMore]).toEqual([true, false]);
    expect(page2.items.map((c) => c.basePriceKobo)).toEqual([300_000]);
  });

  it("shows up to 3 boosted products first, only ones matching the filters, never twice on a page", async () => {
    const s = await supplier();
    const word = `boost${randomInt(0, 1e6)}`;
    const boosted: string[] = [];
    for (let i = 0; i < 4; i++) {
      const p = await product(s.id, { title: word });
      await boost(p.id, s.id);
      boosted.push(p.id);
    }
    const expired = await product(s.id, { title: word });
    await boost(expired.id, s.id, false);
    const otherCategory = await product(s.id, { title: word, categoryId: gadgets.id });
    await boost(otherCategory.id, s.id);
    await product(s.id, { title: word });

    const res = await browseCatalogue(db, parseCatalogueParams({ q: word, campus: "all", category: "snacks-drinks" }));
    expect(res.promoted).toHaveLength(3);
    res.promoted.forEach((c) => {
      expect(boosted).toContain(c.id);
      expect(c.promoted).toBe(true);
    });
    const organicIds = res.items.map((c) => c.id);
    res.promoted.forEach((c) => expect(organicIds).not.toContain(c.id));
    expect(organicIds).toContain(expired.id); // an expired boost is just a normal listing
    expect([...res.promoted, ...res.items].map((c) => c.id)).not.toContain(otherCategory.id);
    expect(res.promoted.length + res.items.length).toBe(6);
  });

  it("marks products already in the reseller's store", async () => {
    const s = await supplier();
    const p = await product(s.id, { title: "Mine" });
    const ctx = await reseller();
    await saveStoreItem(db, ctx, p.id, { mode: "FIXED", value: "100" });
    const res = await browseCatalogue(db, filters({ campus: "all" }), { storefrontId: ctx.storefront.id });
    expect(res.items.find((c) => c.id === p.id)?.inMyStore).toBe(true);
  });
});

describe("store items", () => {
  it("adds a product at any profit, then changes it", async () => {
    const s = await supplier();
    const p = await product(s.id, { price: 250_000 });
    const ctx = await reseller();
    const added = await saveStoreItem(db, ctx, p.id, { mode: "FIXED", value: "300" });
    expect(added.code).toMatch(/^[2-9A-HJKMNP-Z]{6}$/);
    await saveStoreItem(db, ctx, p.id, { mode: "PERCENT", value: "400" }); // 400%: allowed (D32)
    const item = await db.storefrontItem.findFirstOrThrow({ where: { storefrontId: ctx.storefront.id, productId: p.id } });
    expect(item).toMatchObject({ code: added.code, marginType: "PERCENT", marginValue: 40_000 });
    await saveStoreItem(db, ctx, p.id, { mode: "FIXED", value: "0" }); // ₦0 profit is allowed too
  });

  it("refuses a profit that would push any option over the maximum order", async () => {
    const s = await supplier();
    const p = await product(s.id, { variants: [{ label: "S", stock: 1 }, { label: "XL", stock: 1, priceOverrideKobo: 40_000_000 }] });
    const ctx = await reseller();
    // ₦100,000 profit: fine for S (₦1,000 base) but XL (₦400,000) would cost ₦500,001+... over ₦500,000.
    await expect(saveStoreItem(db, ctx, p.id, { mode: "FIXED", value: "100000.01" })).rejects.toMatchObject({ code: "over_max_order" });
    await expect(saveStoreItem(db, ctx, p.id, { mode: "FIXED", value: "100000" })).resolves.toBeTruthy();
    await expect(saveStoreItem(db, ctx, p.id, { mode: "FIXED", value: "abc" })).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("can't add products that aren't for sale, but can still edit ones already in the store", async () => {
    const s = await supplier();
    const draft = await product(s.id, { status: "DRAFT" });
    const live = await product(s.id);
    const ctx = await reseller();
    await expect(saveStoreItem(db, ctx, draft.id, { mode: "FIXED", value: "100" })).rejects.toMatchObject({ code: "not_available" });
    await expect(saveStoreItem(db, ctx, "nope", { mode: "FIXED", value: "100" })).rejects.toMatchObject({ code: "not_found" });
    await saveStoreItem(db, ctx, live.id, { mode: "FIXED", value: "100" });
    await db.product.update({ where: { id: live.id }, data: { status: "PAUSED" } });
    await expect(saveStoreItem(db, ctx, live.id, { mode: "FIXED", value: "150" })).resolves.toBeTruthy();
    const mine = await myStoreItems(db, ctx);
    expect(mine.items.find((i) => i.productId === live.id)?.status).toBe("unavailable");
  });

  it("removes items; another reseller can't touch them", async () => {
    const s = await supplier();
    const p = await product(s.id);
    const me = await reseller();
    const other = await reseller();
    await saveStoreItem(db, me, p.id, { mode: "FIXED", value: "100" });
    await expect(removeStoreItem(db, other, p.id)).rejects.toMatchObject({ code: "not_found" });
    expect((await myStoreItems(db, me)).items).toHaveLength(1);
    const code = (await myStoreItems(db, me)).items[0]!.code;
    await removeStoreItem(db, me, p.id);
    expect((await myStoreItems(db, me)).items).toHaveLength(0);
    await expect(removeStoreItem(db, me, p.id)).rejects.toMatchObject({ code: "not_found" });
    // The old link still resolves (to "no longer available"), and adding it back restores the same link.
    expect((await publicStoreItem(db, me.storefront.slug, code))?.item).toBeNull();
    expect((await saveStoreItem(db, me, p.id, { mode: "FIXED", value: "120" })).code).toBe(code);
  });

  it("lists my items with prices and sold-out status", async () => {
    const s = await supplier();
    const p = await product(s.id, { variants: [{ label: "S", stock: 0 }, { label: "L", stock: 0, priceOverrideKobo: 150_000 }] });
    const ctx = await reseller();
    await saveStoreItem(db, ctx, p.id, { mode: "FIXED", value: "200" });
    const [item] = (await myStoreItems(db, ctx)).items;
    // ₦200 profit on both options; the reseller keeps ₦180 after the 10% fee.
    expect(item).toMatchObject({ status: "sold_out", minPriceKobo: 120_000, maxPriceKobo: 170_000, minKeepKobo: 18_000, maxKeepKobo: 18_000 });
  });
});

describe("store settings", () => {
  it("changes name, tagline and link, refusing taken, reserved and badly formed links", async () => {
    const me = await reseller();
    const other = await reseller();
    await expect(updateStoreSettings(db, me, { name: "Ada", slug: other.storefront.slug })).rejects.toMatchObject({ code: "validation_failed", status: 409 });
    await expect(updateStoreSettings(db, me, { name: "Ada", slug: "admin" })).rejects.toThrow(/reserved/);
    await expect(updateStoreSettings(db, me, { name: "Ada", slug: "a b" })).rejects.toThrow(/lowercase/);
    const slug = `ada${randomInt(0, 1e6)}`;
    expect(await updateStoreSettings(db, me, { name: "Ada's Kitchen", tagline: "Hot food fast", slug: slug.toUpperCase() })).toEqual({
      slug,
      name: "Ada's Kitchen",
      tagline: "Hot food fast",
    });
  });
});

describe("public storefront and product page", () => {
  it("shows selling prices only, with a price range across options", async () => {
    const s = await supplier();
    const p = await product(s.id, { price: 200_000, variants: [{ label: "Small", stock: 3 }, { label: "Big", stock: 0, priceOverrideKobo: 300_000 }] });
    const ctx = await reseller();
    const { code } = await saveStoreItem(db, ctx, p.id, { mode: "PERCENT", value: "10" });

    const found = await publicStoreItem(db, ctx.storefront.slug, code);
    expect(found?.item).toMatchObject({
      minPriceKobo: 220_000,
      maxPriceKobo: 330_000,
      soldOut: false,
      options: [
        { label: "Small", priceKobo: 220_000, inStock: true },
        { label: "Big", priceKobo: 330_000, inStock: false },
      ],
    });
    const leak = /basePrice|margin|priceOverride/i;
    expect(JSON.stringify(found)).not.toMatch(leak);
    expect(JSON.stringify(await publicStorefront(db, ctx.storefront.slug))).not.toMatch(leak);
  });

  it("keeps old share links working with a 'no longer available' state", async () => {
    const s = await supplier();
    const p = await product(s.id);
    const ctx = await reseller();
    const { code } = await saveStoreItem(db, ctx, p.id, { mode: "FIXED", value: "100" });
    await db.product.update({ where: { id: p.id }, data: { status: "REMOVED" } });
    const found = await publicStoreItem(db, ctx.storefront.slug, code);
    expect(found?.store.slug).toBe(ctx.storefront.slug);
    expect(found?.item).toBeNull();
    expect(await publicStoreItem(db, ctx.storefront.slug, "NOPE99")).toBeNull();
    expect((await publicStorefront(db, ctx.storefront.slug))?.items).toHaveLength(0);
  });
});
