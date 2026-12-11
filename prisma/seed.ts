/**
 * Idempotent seed. Safe to run on every release: it only adds what's missing, and never undoes what admins changed
 * in the app (campus names, hostels and pickup points, boost plans, settings: D66).
 *   npm run db:seed
 * Reference data (campuses, hostels, pickup points, zones, categories, platform config) is always
 * seeded. Demo users and products are seeded outside production, or when SEED_DEMO_DATA=true.
 */
import "dotenv/config";
import { PRIVACY_NOTICE_VERSION } from "../src/lib/legal";
import { createDbClient, type Db } from "../src/server/db";
import { ensureDefaultDeliveryRates } from "../src/server/catalogue/delivery-rates";
import { BOOST_PLANS, CAMPUSES, CATEGORIES, DEMO_BOOSTS, DEMO_PRODUCTS, DEMO_STORE_ITEMS, DEMO_USERS, ZONES } from "./seed-data";

export async function seedReference(db: Db) {
  await db.platformConfig.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });

  // Starter plans only for a fresh database: after that, plans are the admins' (renamed ones aren't re-added).
  if ((await db.boostPlan.count()) === 0) {
    for (const [i, plan] of BOOST_PLANS.entries()) await db.boostPlan.create({ data: { ...plan, sortOrder: i } });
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
      update: {},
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
    // Sample places only for a campus that has none yet: admins correct the lists in the app (D11), and a renamed or
    // switched-off place must not come back.
    const [hostels, pickupPoints] = await Promise.all([db.hostel.count({ where: { campusId: campus.id } }), db.pickupPoint.count({ where: { campusId: campus.id } })]);
    for (const [i, name] of (hostels === 0 ? c.hostels : []).entries()) {
      await db.hostel.upsert({
        where: { campusId_name: { campusId: campus.id, name } },
        update: {},
        create: { campusId: campus.id, name, zoneId: zones[i % zones.length].id },
      });
    }
    for (const p of pickupPoints === 0 ? c.pickupPoints : []) {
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
      // Re-seeding tops demo stock back up (orders placed while trying the app, or by e2e runs, use it up).
      for (const [label, , stock] of p.variants) {
        await db.productVariant.updateMany({ where: { productId: existing.id, label, stock: { lt: stock } }, data: { stock } });
      }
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

  // Demo boosts (no payment behind them: boost purchases arrive in Milestone 4). A new one is started only
  // when the product has no boost running, so re-seeding within the week changes nothing.
  const now = new Date();
  for (const [slug, planName] of DEMO_BOOSTS) {
    const productId = products.get(slug)!;
    const running = await db.productBoost.findFirst({ where: { productId, status: "ACTIVE", endsAt: { gt: now } }, select: { id: true } });
    if (running) continue;
    const plan = await db.boostPlan.findFirstOrThrow({ where: { name: planName } });
    const product = await db.product.findUniqueOrThrow({ where: { id: productId }, select: { supplierId: true } });
    await db.productBoost.create({
      data: {
        productId,
        supplierId: product.supplierId,
        planId: plan.id,
        priceKobo: plan.priceKobo,
        durationHours: plan.durationHours,
        status: "ACTIVE",
        startsAt: now,
        endsAt: new Date(now.getTime() + plan.durationHours * 3_600_000),
      },
    });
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
