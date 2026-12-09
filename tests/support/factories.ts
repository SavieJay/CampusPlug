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
