import { randomInt } from "node:crypto";
import type { Db } from "../../src/server/db";
import type { NgPhone } from "../../src/lib/phone";

/** A random valid Nigerian number in the 0809 range, unique enough for one test run. */
export function randomPhone(): NgPhone {
  return `+234809${String(randomInt(0, 10_000_000)).padStart(7, "0")}`;
}

export async function anyCampus(db: Db) {
  return db.campus.findFirstOrThrow({ where: { slug: "unilag" } });
}

export async function createUser(db: Db, overrides: { phone?: NgPhone; name?: string; onboarded?: boolean } = {}) {
  const campus = await anyCampus(db);
  return db.user.create({
    data: {
      phone: overrides.phone ?? randomPhone(),
      name: overrides.name ?? "Test User",
      homeCampusId: campus.id,
      privacyConsentAt: overrides.onboarded === false ? null : new Date(),
      privacyConsentVersion: overrides.onboarded === false ? null : "test",
    },
  });
}

/** A supplier with one active product (one variant) on UNILAG, plus a reseller storefront. */
export async function createCatalogueFixture(db: Db) {
  const campus = await anyCampus(db);
  const category = await db.category.findFirstOrThrow();
  const suffix = `${Date.now().toString(36)}${randomInt(0, 1_000_000).toString(36)}`;
  const supplierUser = await createUser(db, { name: "Fixture Supplier" });
  const supplier = await db.supplierProfile.create({
    data: { userId: supplierUser.id, businessName: `Fixture ${suffix}`, slug: `fixture-${suffix}`, campusId: campus.id },
  });
  const product = await db.product.create({
    data: {
      supplierId: supplier.id,
      categoryId: category.id,
      campusId: campus.id,
      title: "Fixture product",
      slug: `fixture-product-${suffix}`,
      description: "A product for tests",
      basePriceKobo: 150_000,
      status: "ACTIVE",
      variants: { create: [{ label: "Default", stock: 10 }] },
    },
    include: { variants: true },
  });
  const resellerUser = await createUser(db, { name: "Fixture Reseller" });
  const reseller = await db.resellerProfile.create({
    data: { userId: resellerUser.id, displayName: "Fixture Reseller", storefronts: { create: { slug: `fx-${suffix}`, name: "Fixture Store" } } },
    include: { storefronts: true },
  });
  return { campus, supplierUser, supplier, product, resellerUser, reseller, storefront: reseller.storefronts[0]! };
}

export function uniqueSuffix(): string {
  return `${Date.now().toString(36)}${randomInt(0, 1_000_000).toString(36)}`;
}

/** A reseller with an empty store on the given campus (UNILAG by default). */
export async function createReseller(db: Db, opts: { campusId?: string } = {}) {
  const campus = opts.campusId ? { id: opts.campusId } : await anyCampus(db);
  const suffix = uniqueSuffix();
  const user = await createUser(db, { name: "Test Reseller" });
  await db.user.update({ where: { id: user.id }, data: { roles: ["RESELLER"] } });
  const reseller = await db.resellerProfile.create({
    data: { userId: user.id, displayName: "Test Reseller", storefronts: { create: { slug: `rs-${suffix}`, name: `Store ${suffix}`, campusId: campus.id } } },
    include: { storefronts: true },
  });
  return { user, reseller, store: reseller.storefronts[0]! };
}

/** A supplier on UNILAG who delivers (pickup point) to each campus in `deliversTo` (UNILAG by default). */
export async function createSupplier(db: Db, opts: { businessName?: string; deliversTo?: string[]; isPaused?: boolean } = {}) {
  const campus = await anyCampus(db);
  const suffix = uniqueSuffix();
  const user = await createUser(db, { name: "Test Supplier" });
  const supplier = await db.supplierProfile.create({
    data: {
      userId: user.id,
      businessName: opts.businessName ?? `Supplier ${suffix}`,
      slug: `sup-${suffix}`,
      campusId: campus.id,
      isPaused: opts.isPaused ?? false,
      deliveryRates: { create: (opts.deliversTo ?? [campus.id]).map((campusId) => ({ campusId, method: "PICKUP_POINT" as const, feeKobo: 0 })) },
    },
  });
  return { user, supplier, campus };
}

type ProductStatus = "DRAFT" | "PENDING_REVIEW" | "ACTIVE" | "PAUSED" | "REMOVED";

/** A product with one photo and the given options ([label, stock, priceOverrideKobo?, isActive?]). */
export async function createProduct(
  db: Db,
  supplier: { id: string; campusId: string | null },
  opts: {
    title: string;
    description?: string;
    basePriceKobo?: number;
    status?: ProductStatus;
    allowPayOnDelivery?: boolean;
    categorySlug?: string;
    variants?: [string, number, (number | null)?, boolean?][];
    createdAt?: Date;
  },
) {
  const category = await db.category.findUniqueOrThrow({ where: { slug: opts.categorySlug ?? "snacks-drinks" } });
  return db.product.create({
    data: {
      supplierId: supplier.id,
      categoryId: category.id,
      campusId: supplier.campusId!,
      title: opts.title,
      slug: `p-${uniqueSuffix()}`,
      description: opts.description ?? "A product made for tests",
      basePriceKobo: opts.basePriceKobo ?? 150_000,
      status: opts.status ?? "ACTIVE",
      allowPayOnDelivery: opts.allowPayOnDelivery ?? false,
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
      images: { create: [{ storageKey: "seed/plantain-chips.webp", url: "/seed/plantain-chips.webp", width: 600, height: 600, bytes: 0, alt: opts.title }] },
      variants: {
        create: (opts.variants ?? [["Default", 10]]).map(([label, stock, priceOverrideKobo, isActive], position) => ({
          label,
          stock,
          priceOverrideKobo: priceOverrideKobo ?? null,
          isActive: isActive ?? true,
          position,
        })),
      },
    },
    include: { variants: true },
  });
}

/** A boost on a product. "active" runs now; "expired" ended an hour ago; "future" starts tomorrow. */
export async function boostProduct(db: Db, product: { id: string; supplierId: string }, when: "active" | "expired" | "future" | "pending" = "active", now = new Date()) {
  const plan = await db.boostPlan.findFirstOrThrow({ orderBy: { sortOrder: "asc" } });
  const hour = 3_600_000;
  const window = {
    active: { status: "ACTIVE" as const, startsAt: new Date(now.getTime() - hour), endsAt: new Date(now.getTime() + 24 * hour) },
    expired: { status: "ACTIVE" as const, startsAt: new Date(now.getTime() - 25 * hour), endsAt: new Date(now.getTime() - hour) },
    future: { status: "ACTIVE" as const, startsAt: new Date(now.getTime() + 24 * hour), endsAt: new Date(now.getTime() + 48 * hour) },
    pending: { status: "PENDING_PAYMENT" as const, startsAt: null, endsAt: null },
  }[when];
  return db.productBoost.create({
    data: { productId: product.id, supplierId: product.supplierId, planId: plan.id, priceKobo: plan.priceKobo, durationHours: plan.durationHours, ...window },
  });
}
