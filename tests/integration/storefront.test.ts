import { afterAll, describe, expect, it } from "vitest";
import { createDbClient } from "@/server/db";
import { resellerOverview } from "@/server/dashboards";
import { publicProduct, publicStorefront } from "@/server/storefront/public";
import { readCoverPhoto } from "@/server/storefront/share-card";
import {
  addStoreItem,
  moveStoreItem,
  removeStoreItem,
  resellerStoreForUser,
  updateStoreItemMargin,
  updateStoreSettings,
} from "@/server/storefront/store";
import { createProduct, createReseller, createSupplier, createUser, uniqueSuffix } from "../support/factories";

const db = createDbClient();
afterAll(() => db.$disconnect());

async function setup(variants?: Parameters<typeof createProduct>[2]["variants"]) {
  const reseller = await createReseller(db);
  const { supplier, user: supplierUser } = await createSupplier(db);
  const product = await createProduct(db, supplier, { title: `Item ${uniqueSuffix()}`, basePriceKobo: 150_000, variants });
  return { ...reseller, supplier, supplierUser, product };
}

async function storeOrder(storefrontId: string) {
  const items = await db.storefrontItem.findMany({ where: { storefrontId, isActive: true }, orderBy: { position: "asc" }, select: { id: true } });
  return items.map((i) => i.id);
}

describe("reseller store management", () => {
  it("finds the store from the session user, and refuses users without one", async () => {
    const { user, store } = await setup();
    await expect(resellerStoreForUser(db, user.id)).resolves.toMatchObject({ store: { id: store.id, slug: store.slug } });
    const stranger = await createUser(db);
    await expect(resellerStoreForUser(db, stranger.id)).rejects.toMatchObject({ code: "no_reseller_profile", status: 403 });
  });

  it("adds a product with the reseller's profit, in naira or percent", async () => {
    const { store, product } = await setup();
    const item = await addStoreItem(db, store.id, { productId: product.id, marginType: "FIXED", margin: "₦300" });
    expect(item.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(await db.storefrontItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ marginType: "FIXED", marginValue: 30_000, isActive: true });

    const other = await setup();
    const pct = await addStoreItem(db, other.store.id, { productId: product.id, marginType: "PERCENT", margin: "12.5%" });
    expect(await db.storefrontItem.findUniqueOrThrow({ where: { id: pct.id } })).toMatchObject({ marginType: "PERCENT", marginValue: 1_250 });

    const zero = await setup();
    await expect(addStoreItem(db, zero.store.id, { productId: zero.product.id, marginType: "FIXED", margin: "0" })).resolves.toBeTruthy();
  });

  it("rejects a profit it can't read, or one that takes the price over the order limit", async () => {
    const { store, product } = await setup([["Small", 5], ["Large", 5, 400_000]]);
    const bad = (marginType: "FIXED" | "PERCENT", margin: string) => addStoreItem(db, store.id, { productId: product.id, marginType, margin });
    await expect(bad("FIXED", "")).rejects.toMatchObject({ status: 422, details: { fields: { margin: "Enter your profit in naira, e.g. 300" } } });
    await expect(bad("FIXED", "three hundred")).rejects.toMatchObject({ status: 422, details: { fields: { margin: "Enter an amount in naira, e.g. 300" } } });
    await expect(bad("FIXED", "-300")).rejects.toMatchObject({ status: 422 });
    await expect(bad("PERCENT", "12.345")).rejects.toMatchObject({ status: 422, details: { fields: { margin: "Enter a percentage, e.g. 15 or 12.5" } } });
    // ₦4,000 + ₦497,000 = ₦501,000 on the Large option: over the ₦500,000 limit, and the message names it.
    await expect(bad("FIXED", "497000")).rejects.toMatchObject({
      status: 422,
      details: { fields: { margin: `That makes "Large" ₦501,000, over the ₦500,000 limit for one order. Lower your profit.` } },
    });
    await expect(bad("FIXED", "496000")).resolves.toBeTruthy(); // exactly ₦500,000 is fine
    expect(await db.storefrontItem.count({ where: { storefrontId: store.id } })).toBe(1);
  });

  it("only adds products that are live from an active supplier", async () => {
    const { store, supplier } = await setup();
    const add = (productId: string) => addStoreItem(db, store.id, { productId, marginType: "FIXED", margin: "100" });
    for (const status of ["DRAFT", "PENDING_REVIEW", "PAUSED", "REMOVED"] as const) {
      const p = await createProduct(db, supplier, { title: `Not live ${status}`, status });
      await expect(add(p.id)).rejects.toMatchObject({ code: "not_found", status: 404 });
    }
    const paused = await createSupplier(db, { isPaused: true });
    const fromPaused = await createProduct(db, paused.supplier, { title: "From a paused supplier" });
    await expect(add(fromPaused.id)).rejects.toMatchObject({ status: 404 });
    await expect(add("missing")).rejects.toMatchObject({ status: 404 });
    expect(await db.storefrontItem.count({ where: { storefrontId: store.id } })).toBe(0);
  });

  it("updates the profit when a product is added twice, and keeps the share code after remove and re-add", async () => {
    const { store, product } = await setup();
    const first = await addStoreItem(db, store.id, { productId: product.id, marginType: "FIXED", margin: "300" });
    const again = await addStoreItem(db, store.id, { productId: product.id, marginType: "FIXED", margin: "450" });
    expect(again).toEqual(first);
    expect(await db.storefrontItem.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ marginValue: 45_000 });

    await removeStoreItem(db, store.id, first.id);
    expect(await db.storefrontItem.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ isActive: false });
    await expect(removeStoreItem(db, store.id, first.id)).rejects.toMatchObject({ status: 404 });
    await expect(updateStoreItemMargin(db, store.id, first.id, { marginType: "FIXED", margin: "100" })).rejects.toMatchObject({ status: 404 });

    const back = await addStoreItem(db, store.id, { productId: product.id, marginType: "PERCENT", margin: "20" });
    expect(back).toEqual(first);
    expect(await db.storefrontItem.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ isActive: true, marginType: "PERCENT", marginValue: 2_000 });
  });

  it("puts new products at the top and moves them up and down", async () => {
    const { store, supplier } = await setup();
    const ids: string[] = [];
    for (const title of ["A", "B", "C"]) {
      const p = await createProduct(db, supplier, { title });
      ids.push((await addStoreItem(db, store.id, { productId: p.id, marginType: "FIXED", margin: "100" })).id);
    }
    const [a, b, c] = ids as [string, string, string];
    expect(await storeOrder(store.id)).toEqual([c, b, a]);
    await moveStoreItem(db, store.id, a, "up");
    expect(await storeOrder(store.id)).toEqual([c, a, b]);
    await moveStoreItem(db, store.id, c, "up"); // already first: nothing changes
    await moveStoreItem(db, store.id, b, "down"); // already last
    expect(await storeOrder(store.id)).toEqual([c, a, b]);
    await moveStoreItem(db, store.id, c, "down");
    expect(await storeOrder(store.id)).toEqual([a, c, b]);

    // A removed product that comes back goes to the top again.
    await removeStoreItem(db, store.id, b);
    const bProduct = await db.storefrontItem.findUniqueOrThrow({ where: { id: b }, select: { productId: true } });
    await addStoreItem(db, store.id, { productId: bProduct.productId, marginType: "FIXED", margin: "100" });
    expect(await storeOrder(store.id)).toEqual([b, a, c]);
  });

  it("never touches another reseller's items", async () => {
    const mine = await setup();
    const theirs = await setup();
    const item = await addStoreItem(db, theirs.store.id, { productId: theirs.product.id, marginType: "FIXED", margin: "100" });
    await expect(updateStoreItemMargin(db, mine.store.id, item.id, { marginType: "FIXED", margin: "1" })).rejects.toMatchObject({ status: 404 });
    await expect(removeStoreItem(db, mine.store.id, item.id)).rejects.toMatchObject({ status: 404 });
    await expect(moveStoreItem(db, mine.store.id, item.id, "up")).rejects.toMatchObject({ status: 404 });
    expect(await db.storefrontItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ isActive: true, marginValue: 10_000 });
  });

  it("changes the profit on a product in the store, checking the order limit", async () => {
    const { store, product } = await setup();
    const item = await addStoreItem(db, store.id, { productId: product.id, marginType: "FIXED", margin: "300" });
    await updateStoreItemMargin(db, store.id, item.id, { marginType: "PERCENT", margin: "25" });
    expect(await db.storefrontItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ marginType: "PERCENT", marginValue: 2_500 });
    await expect(updateStoreItemMargin(db, store.id, item.id, { marginType: "PERCENT", margin: "40000" })).rejects.toMatchObject({ status: 422 });
  });

  it("saves the store settings; the link never changes and the pause message goes when unpaused", async () => {
    const { store } = await setup();
    const lasu = await db.campus.findUniqueOrThrow({ where: { slug: "lasu" } });
    const settings = { name: "  Ada's Snacks  ", tagline: "Fresh every week", campusId: lasu.id, isPaused: true, pauseMessage: "Back on Monday" };
    await updateStoreSettings(db, store.id, settings);
    expect(await db.storefront.findUniqueOrThrow({ where: { id: store.id } })).toMatchObject({
      slug: store.slug,
      name: "Ada's Snacks",
      tagline: "Fresh every week",
      campusId: lasu.id,
      isPaused: true,
      pauseMessage: "Back on Monday",
    });
    await updateStoreSettings(db, store.id, { ...settings, tagline: "", isPaused: false });
    expect(await db.storefront.findUniqueOrThrow({ where: { id: store.id } })).toMatchObject({ tagline: null, isPaused: false, pauseMessage: null });

    await expect(updateStoreSettings(db, store.id, { ...settings, campusId: "nope" })).rejects.toMatchObject({
      status: 422,
      details: { fields: { campusId: "Choose a campus from the list" } },
    });
    await expect(updateStoreSettings(db, store.id, { ...settings, name: "A" })).rejects.toThrow();
    await expect(updateStoreSettings(db, store.id, { ...settings, slug: "new-link" } as typeof settings)).rejects.toThrow();
  });
});

describe("what buyers see", () => {
  async function listedStore() {
    const { user, store, supplier, supplierUser } = await setup();
    const snack = await createProduct(db, supplier, { title: "Plantain chips", basePriceKobo: 150_000 });
    const jeans = await createProduct(db, supplier, {
      title: "Jeans",
      basePriceKobo: 600_000,
      allowPayOnDelivery: true,
      variants: [["Waist 30", 2], ["Waist 32", 10], ["Waist 36", 0, 650_000]],
    });
    const gone = await createProduct(db, supplier, { title: "Sold out lamp", variants: [["Default", 0]] });
    const paused = await createProduct(db, supplier, { title: "Paused later" });
    const add = (productId: string, margin: string) => addStoreItem(db, store.id, { productId, marginType: "FIXED", margin });
    const items = {
      gone: await add(gone.id, "100"),
      paused: await add(paused.id, "100"),
      jeans: await add(jeans.id, "1000"),
      snack: await add(snack.id, "300"),
    };
    await db.product.update({ where: { id: paused.id }, data: { status: "PAUSED" } });
    return { user, store, supplier, supplierUser, items };
  }

  it("shows the store's live products at selling prices, sold-out ones last", async () => {
    const { store } = await listedStore();
    const page = await publicStorefront(db, store.slug);
    expect(page).toMatchObject({ slug: store.slug, name: store.name, isPaused: false, campus: "UNILAG" });
    expect(page!.items.map((i) => [i.title, i.priceKobo, i.priceVaries, i.soldOut])).toEqual([
      ["Plantain chips", 180_000, false, false],
      ["Jeans", 700_000, false, false], // in-stock options only: Waist 36 (₦6,500 base) is sold out
      ["Sold out lamp", 160_000, false, true],
    ]);
    const json = JSON.stringify(page);
    for (const secret of ["basePriceKobo", "marginValue", "marginType", "150000", "600000", "supplier"]) expect(json).not.toContain(secret);
  });

  it("hides the store when the reseller's account is gone, and unknown or malformed slugs", async () => {
    const { user, store } = await listedStore();
    expect(await publicStorefront(db, "no-such-store-anywhere")).toBeNull();
    expect(await publicStorefront(db, "Bad Slug!")).toBeNull();
    await db.user.update({ where: { id: user.id }, data: { status: "DELETED" } });
    expect(await publicStorefront(db, store.slug)).toBeNull();
  });

  it("shows a product page by share code, with options, stock hints and delivery", async () => {
    const { store, items } = await listedStore();
    const lasu = await db.campus.findUniqueOrThrow({ where: { slug: "lasu" } });
    const supplierId = (await db.storefrontItem.findUniqueOrThrow({ where: { id: items.jeans.id }, select: { product: { select: { supplierId: true } } } })).product.supplierId;
    await db.supplierDeliveryRate.create({ data: { supplierId, campusId: lasu.id, method: "SUPPLIER_ARRANGED", feeKobo: 0, note: "Cheapest, but far" } });

    const page = await publicProduct(db, store.slug, items.jeans.code);
    expect(page).toMatchObject({ available: true, title: "Jeans", payOnDelivery: true, priceKobo: 700_000, priceVaries: false, soldOut: false, showOptions: true });
    if (!page?.available) throw new Error("expected an available product");
    expect(page.options).toEqual([
      { id: expect.any(String), label: "Waist 30", priceKobo: 700_000, inStock: true, lowStock: 2 },
      { id: expect.any(String), label: "Waist 32", priceKobo: 700_000, inStock: true, lowStock: null },
      { id: expect.any(String), label: "Waist 36", priceKobo: 750_000, inStock: false, lowStock: null },
    ]);
    expect(page.delivery.map((d) => [d.campus, d.onStoreCampus])).toEqual([
      ["UNILAG", true],
      ["LASU", false],
    ]);
    expect(page.cover).toEqual({ url: "/seed/plantain-chips.webp", storageKey: "seed/plantain-chips.webp" });
    const json = JSON.stringify(page);
    for (const secret of ["basePriceKobo", "marginValue", "600000", "650000", "stock\":", "supplierId", supplierId]) expect(json).not.toContain(secret);

    const single = await publicProduct(db, store.slug, items.snack.code);
    expect(single).toMatchObject({ available: true, showOptions: false, priceKobo: 180_000 });
  });

  it("says a product is no longer available, but only on its own store's link", async () => {
    const { store, items } = await listedStore();
    const other = await createReseller(db);
    expect(await publicProduct(db, other.store.slug, items.snack.code)).toBeNull();
    expect(await publicProduct(db, store.slug, "ZZZZZZZZ")).toBeNull();
    expect(await publicProduct(db, store.slug, "bad code")).toBeNull();

    expect(await publicProduct(db, store.slug, items.paused.code)).toEqual({
      available: false,
      store: expect.objectContaining({ slug: store.slug, name: store.name }),
      title: "Paused later",
    });
    await removeStoreItem(db, store.id, items.snack.id);
    expect(await publicProduct(db, store.slug, items.snack.code)).toMatchObject({ available: false });
    expect((await publicStorefront(db, store.slug))!.items.map((i) => i.title)).toEqual(["Jeans", "Sold out lamp"]);
  });

  it("hides every product of a supplier who pauses or leaves", async () => {
    const { store, supplier, supplierUser, items } = await listedStore();
    await db.supplierProfile.update({ where: { id: supplier.id }, data: { isPaused: true } });
    expect((await publicStorefront(db, store.slug))!.items).toEqual([]);
    expect(await publicProduct(db, store.slug, items.jeans.code)).toMatchObject({ available: false });
    await db.supplierProfile.update({ where: { id: supplier.id }, data: { isPaused: false } });
    await db.user.update({ where: { id: supplierUser.id }, data: { status: "DELETED" } });
    expect((await publicStorefront(db, store.slug))!.items).toEqual([]);
  });

  it("only says 'delivered on <campus>' when the supplier delivers to the store's campus", async () => {
    const { user, store, items } = await listedStore();
    const lasu = await db.campus.findUniqueOrThrow({ where: { slug: "lasu" } });
    const far = await createSupplier(db, { deliversTo: [lasu.id] });
    const p = await createProduct(db, far.supplier, { title: "From LASU only" });
    const farItem = await addStoreItem(db, store.id, { productId: p.id, marginType: "FIXED", margin: "100" });

    expect(await publicProduct(db, store.slug, items.snack.code)).toMatchObject({ deliveryCampus: "UNILAG" });
    const page = await publicProduct(db, store.slug, farItem.code);
    expect(page).toMatchObject({ available: true, deliveryCampus: null, store: { campus: "UNILAG" } });
    expect(page?.available && page.delivery.map((d) => [d.campus, d.onStoreCampus])).toEqual([["LASU", false]]);

    const overview = await resellerOverview(db, user.id);
    const byCode = Object.fromEntries(overview!.store!.items.map((i) => [i.code, i.deliversToStoreCampus]));
    expect(byCode).toMatchObject({ [items.snack.code]: true, [farItem.code]: false });
  });

  it("tells the reseller which of their products buyers can't order", async () => {
    const { user, items } = await listedStore();
    const overview = await resellerOverview(db, user.id);
    const byCode = Object.fromEntries(overview!.store!.items.map((i) => [i.code, i]));
    expect(byCode[items.snack.code]).toMatchObject({ state: "live", sellingPriceKobo: 180_000, profitKobo: 27_000 });
    expect(byCode[items.jeans.code]).toMatchObject({ state: "live", sellingPriceKobo: 700_000, profitKobo: 90_000 });
    expect(byCode[items.gone.code]).toMatchObject({ state: "sold_out" });
    expect(byCode[items.paused.code]).toMatchObject({ state: "paused" });
    const pausedProduct = byCode[items.paused.code]!.productId;
    await db.product.update({ where: { id: pausedProduct }, data: { status: "REMOVED" } });
    const after = await resellerOverview(db, user.id);
    expect(after!.store!.items.find((i) => i.code === items.paused.code)).toMatchObject({ state: "removed" });
  });
});

describe("share card photo", () => {
  it("reads seed photos from disk and refuses anything else it can't vouch for", async () => {
    const photo = await readCoverPhoto({ url: "/seed/plantain-chips.webp", storageKey: "seed/plantain-chips.webp" });
    expect(photo?.byteLength).toBeGreaterThan(1_000);
    expect(await readCoverPhoto(null)).toBeNull();
    expect(await readCoverPhoto({ url: "/seed/../../.env", storageKey: "seed/x" })).toBeNull();
    expect(await readCoverPhoto({ url: "http://example.com/a.jpg", storageKey: "products/a" })).toBeNull();
    expect(await readCoverPhoto({ url: "file:///etc/passwd", storageKey: "products/a" })).toBeNull();
  });
});

