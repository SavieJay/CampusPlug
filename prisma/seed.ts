/**
 * Idempotent seed. Safe to run repeatedly: everything is upserted by a natural key.
 *   npm run db:seed
 * Reference data (campuses, hostels, pickup points, zones, categories, platform config) is always
 * seeded. Demo users and products are seeded outside production, or when SEED_DEMO_DATA=true.
 */
import "dotenv/config";
import { PRIVACY_NOTICE_VERSION } from "../src/lib/legal";
import { createDbClient, type Db } from "../src/server/db";
import { ensureDefaultDeliveryRates } from "../src/server/catalogue/delivery-rates";
import { BOOST_PLANS, CAMPUSES, CATEGORIES, DEMO_PRODUCTS, DEMO_STORE_ITEMS, DEMO_USERS, ZONES } from "./seed-data";

export async function seedReference(db: Db) {
  await db.platformConfig.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });

  for (const [i, plan] of BOOST_PLANS.entries()) {
    const existing = await db.boostPlan.findFirst({ where: { name: plan.name }, select: { id: true } });
    if (!existing) await db.boostPlan.create({ data: { ...plan, sortOrder: i } });
  }

  for (const [i, c] of CATEGORIES.entries()) {
    await db.category.upsert({
      where: { slug: c.slug },
      update: { name: c.name, namePcm: c.namePcm, sortOrder: i },
      create: { ...c, sortOrder: i },
    });
  }

  for (const c of CAMPUSES) {
    const campus = await db.campus.upsert({
      where: { slug: c.slug },
      update: { name: c.name, shortName: c.shortName, city: c.city, state: c.state },
      create: { slug: c.slug, name: c.name, shortName: c.shortName, city: c.city, state: c.state },
    });
    const zones = [];
    for (const z of ZONES) {
      zones.push(
        await db.deliveryZone.upsert({
          where: { campusId_name: { campusId: campus.id, name: z.name } },
          update: {},
          create: { campusId: campus.id, ...z },
        }),
      );
    }
    for (const [i, name] of c.hostels.entries()) {
      await db.hostel.upsert({
        where: { campusId_name: { campusId: campus.id, name } },
        update: {},
        create: { campusId: campus.id, name, zoneId: zones[i % zones.length].id },
      });
    }
    for (const p of c.pickupPoints) {
      await db.pickupPoint.upsert({
        where: { campusId_name: { campusId: campus.id, name: p.name } },
        update: {},
        create: { campusId: campus.id, name: p.name, description: p.description, zoneId: zones[0].id },
      });
    }
  }
}

export async function seedDemo(db: Db) {
  const unilag = await db.campus.findUniqueOrThrow({ where: { slug: "unilag" } });
  const consent = { privacyConsentAt: new Date(), privacyConsentVersion: PRIVACY_NOTICE_VERSION };

  const upsertUser = (phone: string, name: string, roles: ("SUPPLIER" | "RESELLER" | "RUNNER" | "ADMIN")[]) =>
    db.user.upsert({
      where: { phone },
      update: { roles },
      create: { phone, name, roles, homeCampusId: unilag.id, ...consent },
    });

  await upsertUser(DEMO_USERS.admin.phone, DEMO_USERS.admin.name, ["ADMIN"]);

  const suppliers: Record<string, string> = {};
  for (const key of ["supplierTiti", "supplierKemi", "supplierTunde"] as const) {
    const s = DEMO_USERS[key];
    const user = await upsertUser(s.phone, s.name, ["SUPPLIER"]);
    const profile = await db.supplierProfile.upsert({
      where: { userId: user.id },
      update: {},
      create: {
        userId: user.id,
        businessName: s.businessName,
        slug: s.slug,
        campusId: unilag.id,
        dispatchLocation: "Akoka, near the main gate",
        // Demo only: lets the end-to-end flow pay out without a real BVN/NIN check.
        kycStatus: "VERIFIED",
      },
    });
    await ensureDefaultDeliveryRates(db, profile.id, unilag.id);
    suppliers[key] = profile.id;
  }

  // Gadget Plug also ships to LASU with a dispatch rider.
  const lasu = await db.campus.findUniqueOrThrow({ where: { slug: "lasu" } });
  await db.supplierDeliveryRate.upsert({
    where: { supplierId_campusId_method: { supplierId: suppliers.supplierTunde, campusId: lasu.id, method: "SUPPLIER_ARRANGED" } },
    update: {},
    create: { supplierId: suppliers.supplierTunde, campusId: lasu.id, method: "SUPPLIER_ARRANGED", feeKobo: 150_000, note: "Dispatch rider, same or next day" },
  });

  const categories = new Map((await db.category.findMany()).map((c) => [c.slug, c.id]));
  const products = new Map<string, string>();
  for (const p of DEMO_PRODUCTS) {
    const supplierId = suppliers[p.supplier];
    const existing = await db.product.findUnique({ where: { supplierId_slug: { supplierId, slug: p.slug } } });
    if (existing) {
      products.set(p.slug, existing.id);
      continue;
    }
    const created = await db.product.create({
      data: {
        supplierId,
        categoryId: categories.get(p.category)!,
        campusId: unilag.id,
        slug: p.slug,
        title: p.title,
        description: p.description,
        basePriceKobo: p.basePriceKobo,
        allowPayOnDelivery: p.allowPayOnDelivery ?? false,
        status: "ACTIVE",
        images: { create: [{ storageKey: `seed/${p.slug}.webp`, url: `/seed/${p.slug}.webp`, width: 600, height: 600, bytes: 0, alt: p.title }] },
        variants: {
          create: p.variants.map(([label, options, stock, priceOverrideKobo], position) => ({ label, options, stock, priceOverrideKobo, position })),
        },
      },
    });
    products.set(p.slug, created.id);
  }

  const r = DEMO_USERS.reseller;
  const resellerUser = await upsertUser(r.phone, r.name, ["RESELLER"]);
  const reseller = await db.resellerProfile.upsert({
    where: { userId: resellerUser.id },
    update: {},
    create: { userId: resellerUser.id, displayName: r.name },
  });
  const store = await db.storefront.upsert({
    where: { slug: r.storeSlug },
    update: {},
    create: { resellerId: reseller.id, slug: r.storeSlug, name: r.storeName, tagline: "Snacks, provisions and gadgets delivered to your hall", campusId: unilag.id },
  });
  for (const [position, [slug, marginType, marginValue, code]] of DEMO_STORE_ITEMS.entries()) {
    await db.storefrontItem.upsert({
      where: { storefrontId_productId: { storefrontId: store.id, productId: products.get(slug)! } },
      update: {},
      create: { storefrontId: store.id, productId: products.get(slug)!, marginType, marginValue, code, position },
    });
  }

  // One promoted product so the catalogue's "Promoted" slot has something to show (D22). Renewed on each seed.
  const lampId = products.get("rechargeable-reading-lamp")!;
  const now = new Date();
  const activeBoost = await db.productBoost.findFirst({
    where: { productId: lampId, status: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now } },
    select: { id: true },
  });
  if (!activeBoost) {
    const plan = await db.boostPlan.findFirstOrThrow({ where: { durationHours: 168 } });
    const lamp = await db.product.findUniqueOrThrow({ where: { id: lampId }, select: { supplierId: true } });
    await db.productBoost.create({
      data: {
        productId: lampId,
        supplierId: lamp.supplierId,
        planId: plan.id,
        priceKobo: plan.priceKobo,
        durationHours: plan.durationHours,
        status: "ACTIVE",
        startsAt: now,
        endsAt: new Date(now.getTime() + plan.durationHours * 3_600_000),
      },
    });
  }

  const runnerUser = await upsertUser(DEMO_USERS.runner.phone, DEMO_USERS.runner.name, ["RUNNER"]);
  await db.runnerProfile.upsert({
    where: { userId: runnerUser.id },
    update: {},
    create: { userId: runnerUser.id, campusId: unilag.id, isApproved: true },
  });
}

export async function seed(db: Db, opts: { demo: boolean }) {
  await seedReference(db);
  if (opts.demo) await seedDemo(db);
}

async function main() {
  const demo = process.env.NODE_ENV !== "production" || process.env.SEED_DEMO_DATA === "true";
  const db = createDbClient();
  try {
    await seed(db, { demo });
    const [campuses, hostels, pickupPoints, products] = await Promise.all([db.campus.count(), db.hostel.count(), db.pickupPoint.count(), db.product.count()]);
    console.log(`Seeded: ${campuses} campuses, ${hostels} hostels, ${pickupPoints} pickup points, ${products} products${demo ? " (with demo data)" : ""}.`);
  } finally {
    await db.$disconnect();
  }
}

// Run only when executed directly (tests import the functions).
if (process.argv[1]?.replace(/\\/g, "/").endsWith("prisma/seed.ts")) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
