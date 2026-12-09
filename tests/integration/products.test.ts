import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { completeOnboarding } from "@/server/auth/accounts";
import {
  addProductImage,
  createProduct,
  getProductForEdit,
  listSupplierProducts,
  removeProductImage,
  reorderProductImages,
  setProductStatus,
  supplierForUser,
  updateProduct,
  type ProductInput,
} from "@/server/catalogue/products";
import { createDbClient } from "@/server/db";
import { LocalStorage } from "@/server/providers/storage";
import { anyCampus, createCatalogueFixture, createUser } from "../support/factories";

const db = createDbClient();
let uploadDir: string;
let storage: LocalStorage;

beforeAll(async () => {
  uploadDir = await mkdtemp(join(tmpdir(), "cp-products-"));
  storage = new LocalStorage(uploadDir);
});
afterAll(async () => {
  await db.$disconnect();
  await rm(uploadDir, { recursive: true, force: true });
});

async function newSupplier(name = "Product Tester") {
  const campus = await anyCampus(db);
  const user = await createUser(db, { onboarded: false });
  await completeOnboarding(
    db,
    user.id,
    { name, homeCampusId: campus.id, consent: true, becomeSupplier: true, businessName: `${name} ${user.id.slice(-6)}` },
    { consentVersion: "test" },
  );
  return { user, supplier: await supplierForUser(db, user.id) };
}

async function input(overrides: Partial<ProductInput> = {}): Promise<ProductInput> {
  const category = await db.category.findFirstOrThrow({ where: { slug: "snacks-drinks" } });
  return {
    title: "Zobo drink 50cl (pack of 6)",
    description: "Fresh zobo with ginger and pineapple. Chilled on request.",
    categoryId: category.id,
    basePrice: "3000",
    marginMin: "200",
    marginMax: "1000",
    allowPayOnDelivery: true,
    variants: [{ label: "Default", stock: 12 }],
    ...overrides,
  };
}

const photo = (w = 900, h = 700, colour = "#c0392b") =>
  sharp({ create: { width: w, height: h, channels: 3, background: colour } }).jpeg().toBuffer();

describe("creating and editing products", () => {
  it("creates a draft on the supplier's campus with kobo prices and one variant", async () => {
    const { supplier } = await newSupplier();
    const created = await createProduct(db, supplier, await input());
    expect(created.status).toBe("DRAFT");
    const p = await db.product.findUniqueOrThrow({ where: { id: created.id }, include: { variants: true } });
    expect(p).toMatchObject({ campusId: supplier.campusId, basePriceKobo: 300_000, marginMinKobo: 20_000, marginMaxKobo: 100_000, allowPayOnDelivery: true });
    expect(p.variants).toHaveLength(1);
    expect(p.variants[0]).toMatchObject({ label: "Default", stock: 12, priceOverrideKobo: null });
  });

  it("gives products with the same name different slugs", async () => {
    const { supplier } = await newSupplier();
    const a = await createProduct(db, supplier, await input());
    const b = await createProduct(db, supplier, await input());
    expect(a.slug).toBe("zobo-drink-50cl-pack-of-6");
    expect(b.slug).not.toBe(a.slug);
  });

  it("edits fields and options; ordered options are hidden instead of deleted", async () => {
    const { user, supplier } = await newSupplier();
    const created = await createProduct(
      db,
      supplier,
      await input({ variants: [{ label: "Small", stock: 5 }, { label: "Large", stock: 3, price: "4500" }] }),
    );
    const before = await getProductForEdit(db, supplier.id, created.id);
    const [small, large] = before!.variants;

    // Pretend "Small" has been ordered.
    const fx = await createCatalogueFixture(db);
    const order = await db.order.create({
      data: {
        code: `CP-V${Date.now()}`,
        trackingToken: `tv-${Date.now()}`,
        storefrontId: fx.storefront.id,
        resellerId: fx.reseller.id,
        supplierId: supplier.id,
        buyerPhone: "+2348093334444",
        buyerName: "Buyer",
        campusId: supplier.campusId,
        deliveryMethod: "PICKUP_POINT",
        paymentMethod: "BANK_TRANSFER",
        itemsBaseKobo: 300_000,
        itemsMarginKobo: 0,
        deliveryFeeKobo: 0,
        totalKobo: 300_000,
        platformFeeKobo: 0,
        supplierEarningsKobo: 300_000,
        resellerEarningsKobo: 0,
        feeSnapshot: {},
        items: {
          create: [{ productId: created.id, variantId: small!.id, titleSnapshot: "x", variantLabel: "Small", quantity: 1, unitBaseKobo: 300_000, unitMarginKobo: 0, unitPriceKobo: 300_000, lineTotalKobo: 300_000 }],
        },
      },
    });

    await updateProduct(
      db,
      supplier.id,
      created.id,
      await input({ title: "Zobo drink 1L", basePrice: "3500", variants: [{ id: large!.id, label: "Large", stock: 9 }, { label: "Family", stock: 2, size: "2L" }] }),
      user.id,
    );
    const after = await getProductForEdit(db, supplier.id, created.id);
    expect(after).toMatchObject({ title: "Zobo drink 1L", basePriceKobo: 350_000 });
    const byLabel = Object.fromEntries(after!.variants.map((v) => [v.label, v]));
    expect(byLabel.Small).toMatchObject({ isActive: false, hasOrders: true }); // hidden, kept for the order
    expect(byLabel.Large).toMatchObject({ stock: 9, priceOverrideKobo: null, isActive: true });
    expect(byLabel.Family).toMatchObject({ stock: 2, size: "2L", isActive: true });

    // An option that was never ordered is really deleted.
    await updateProduct(db, supplier.id, created.id, await input({ variants: [{ id: large!.id, label: "Large", stock: 9 }] }), user.id);
    expect((await getProductForEdit(db, supplier.id, created.id))!.variants.map((v) => v.label).sort()).toEqual(["Large", "Small"]);
    await db.order.delete({ where: { id: order.id } });
  });

  it("refuses option ids from another product", async () => {
    const { user, supplier } = await newSupplier();
    const a = await createProduct(db, supplier, await input());
    const fx = await createCatalogueFixture(db);
    await expect(
      updateProduct(db, supplier.id, a.id, await input({ variants: [{ id: fx.product.variants[0]!.id, label: "Hijack", stock: 1 }] }), user.id),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("ownership", () => {
  it("another supplier can't read, edit, publish, remove or add photos to a product", async () => {
    const owner = await newSupplier("Owner");
    const other = await newSupplier("Other");
    const product = await createProduct(db, owner.supplier, await input());

    expect(await getProductForEdit(db, other.supplier.id, product.id)).toBeNull();
    await expect(updateProduct(db, other.supplier.id, product.id, await input(), other.user.id)).rejects.toMatchObject({ code: "not_found", status: 404 });
    await expect(setProductStatus(db, other.supplier.id, product.id, "remove", other.user.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(addProductImage(db, storage, other.supplier.id, product.id, await photo())).rejects.toMatchObject({ code: "not_found" });
    await expect(reorderProductImages(db, other.supplier.id, product.id, [])).rejects.toMatchObject({ code: "not_found" });
    expect((await listSupplierProducts(db, other.supplier.id)).map((p) => p.id)).not.toContain(product.id);

    expect((await db.product.findUniqueOrThrow({ where: { id: product.id } })).status).toBe("DRAFT");
  });

  it("users without a supplier profile get a 403", async () => {
    const user = await createUser(db);
    await expect(supplierForUser(db, user.id)).rejects.toMatchObject({ code: "no_supplier_profile", status: 403 });
  });
});

describe("photos and publishing", () => {
  it("stores a WebP photo and thumbnail, then publishes", async () => {
    const { user, supplier } = await newSupplier();
    const product = await createProduct(db, supplier, await input());
    await expect(setProductStatus(db, supplier.id, product.id, "publish", user.id)).rejects.toMatchObject({ code: "needs_photo" });

    const image = await addProductImage(db, storage, supplier.id, product.id, await photo());
    expect(image.url).toMatch(new RegExp(`^/media/products/${product.id}/[0-9a-f]{16}\\.webp$`));
    expect(image.thumbUrl).toMatch(/-thumb\.webp$/);
    const files = await readdir(join(uploadDir, "products", product.id));
    expect(files).toHaveLength(2);

    expect(await setProductStatus(db, supplier.id, product.id, "publish", user.id)).toEqual({ status: "ACTIVE" });
    expect(await setProductStatus(db, supplier.id, product.id, "pause", user.id)).toEqual({ status: "PAUSED" });
    expect(await setProductStatus(db, supplier.id, product.id, "publish", user.id)).toEqual({ status: "ACTIVE" });
  });

  it("keeps at least one photo on a listed product, reorders, and deletes files", async () => {
    const { user, supplier } = await newSupplier();
    const product = await createProduct(db, supplier, await input());
    const first = await addProductImage(db, storage, supplier.id, product.id, await photo(900, 700, "#2980b9"));
    await setProductStatus(db, supplier.id, product.id, "publish", user.id);
    await expect(removeProductImage(db, storage, supplier.id, product.id, first.id)).rejects.toMatchObject({ code: "last_image" });

    const second = await addProductImage(db, storage, supplier.id, product.id, await photo(700, 900, "#27ae60"));
    await reorderProductImages(db, supplier.id, product.id, [second.id, first.id]);
    expect((await getProductForEdit(db, supplier.id, product.id))!.images.map((i) => i.id)).toEqual([second.id, first.id]);
    await expect(reorderProductImages(db, supplier.id, product.id, [second.id])).rejects.toMatchObject({ code: "stale_photos" });

    await removeProductImage(db, storage, supplier.id, product.id, second.id);
    expect(await readdir(join(uploadDir, "products", product.id))).toHaveLength(2); // first photo's main + thumb
    const left = await getProductForEdit(db, supplier.id, product.id);
    expect(left!.images).toEqual([expect.objectContaining({ id: first.id })]);
  });

  it("allows at most 6 photos", async () => {
    const { supplier } = await newSupplier();
    const product = await createProduct(db, supplier, await input());
    const img = await photo(400, 400);
    for (let i = 0; i < 6; i++) await addProductImage(db, storage, supplier.id, product.id, img);
    await expect(addProductImage(db, storage, supplier.id, product.id, img)).rejects.toMatchObject({ code: "too_many_images" });
  });

  it("sends listings that look prohibited to review instead of going live", async () => {
    const { user, supplier } = await newSupplier();
    const product = await createProduct(db, supplier, await input({ title: "Designer bag first copy", description: "Looks original, top quality." }));
    await addProductImage(db, storage, supplier.id, product.id, await photo());
    expect(await setProductStatus(db, supplier.id, product.id, "publish", user.id)).toEqual({ status: "PENDING_REVIEW" });
    await expect(setProductStatus(db, supplier.id, product.id, "publish", user.id)).rejects.toMatchObject({ code: "in_review" });
    const log = await db.auditLog.findFirstOrThrow({ where: { entityId: product.id, action: "product.flagged" } });
    expect(log.meta).toMatchObject({ reasons: ["COUNTERFEIT"] });

    // Editing a live listing into something prohibited also sends it to review.
    const ok = await createProduct(db, supplier, await input());
    await addProductImage(db, storage, supplier.id, ok.id, await photo());
    await setProductStatus(db, supplier.id, ok.id, "publish", user.id);
    const edited = await updateProduct(db, supplier.id, ok.id, await input({ description: "Also selling tramadol on request" }), user.id);
    expect(edited.status).toBe("PENDING_REVIEW");
  });

  it("removing a product hides it for good and cancels its boosts", async () => {
    const { user, supplier } = await newSupplier();
    const product = await createProduct(db, supplier, await input());
    const plan = await db.boostPlan.findFirstOrThrow();
    await db.productBoost.create({ data: { productId: product.id, supplierId: supplier.id, planId: plan.id, priceKobo: plan.priceKobo, durationHours: plan.durationHours } });
    expect(await setProductStatus(db, supplier.id, product.id, "remove", user.id)).toEqual({ status: "REMOVED" });
    expect(await getProductForEdit(db, supplier.id, product.id)).toBeNull();
    expect((await listSupplierProducts(db, supplier.id)).map((p) => p.id)).not.toContain(product.id);
    expect(await db.productBoost.count({ where: { productId: product.id, status: "CANCELLED" } })).toBe(1);
    await expect(updateProduct(db, supplier.id, product.id, await input(), user.id)).rejects.toMatchObject({ code: "not_found" });
  });
});
