import { afterAll, describe, expect, it } from "vitest";
import { seed } from "../../prisma/seed";
import { CAMPUSES, DEMO_PRODUCTS } from "../../prisma/seed-data";
import { createDbClient } from "@/server/db";
import { resellerOverview } from "@/server/dashboards";
import { publicStorefront } from "@/server/storefront/public";

const db = createDbClient();
afterAll(() => db.$disconnect());

describe("seed", () => {
  it("is idempotent and seeds the expected reference + demo data", async () => {
    await seed(db, { demo: true });
    const counts = async () => ({
      campuses: await db.campus.count(),
      hostels: await db.hostel.count(),
      pickupPoints: await db.pickupPoint.count(),
      demoProducts: await db.product.count({ where: { slug: { in: DEMO_PRODUCTS.map((p) => p.slug) } } }),
      variants: await db.productVariant.count({ where: { product: { slug: { in: DEMO_PRODUCTS.map((p) => p.slug) } } } }),
    });
    const first = await counts();
    await seed(db, { demo: true });
    expect(await counts()).toEqual(first);

    expect(first.campuses).toBeGreaterThanOrEqual(CAMPUSES.length);
    expect(first.demoProducts).toBe(DEMO_PRODUCTS.length);
    for (const slug of ["unilag", "ui", "oau", "unn", "abu", "uniben", "lasu", "covenant", "buk"]) {
      const campus = await db.campus.findUnique({ where: { slug }, include: { _count: { select: { hostels: true, pickupPoints: true, zones: true } } } });
      expect(campus, slug).not.toBeNull();
      expect(campus!._count.hostels, slug).toBeGreaterThan(0);
      expect(campus!._count.pickupPoints, slug).toBeGreaterThan(0);
      expect(campus!._count.zones, slug).toBe(2);
    }
  });

  it("re-seeding never undoes what admins changed (campus names, places, boost plans)", async () => {
    const campus = await db.campus.findUniqueOrThrow({ where: { slug: "unn" } });
    const hostel = await db.hostel.findFirstOrThrow({ where: { campusId: campus.id } });
    const plan = await db.boostPlan.findFirstOrThrow({ orderBy: { sortOrder: "asc" } });
    const [plans, hostels] = [await db.boostPlan.count(), await db.hostel.count({ where: { campusId: campus.id } })];
    try {
      await db.campus.update({ where: { id: campus.id }, data: { name: "University of Nigeria (edited)" } });
      await db.hostel.update({ where: { id: hostel.id }, data: { name: `${hostel.name} (renamed)` } });
      await db.boostPlan.update({ where: { id: plan.id }, data: { name: `${plan.name} (renamed)` } });
      await seed(db, { demo: true });
      expect((await db.campus.findUniqueOrThrow({ where: { id: campus.id } })).name).toBe("University of Nigeria (edited)");
      expect(await db.hostel.count({ where: { campusId: campus.id } })).toBe(hostels);
      expect(await db.boostPlan.count()).toBe(plans);
    } finally {
      await db.campus.update({ where: { id: campus.id }, data: { name: campus.name } });
      await db.hostel.update({ where: { id: hostel.id }, data: { name: hostel.name } });
      await db.boostPlan.update({ where: { id: plan.id }, data: { name: plan.name } });
    }
  });

  it("every demo product has at least one variant and an image", async () => {
    const products = await db.product.findMany({
      where: { slug: { in: DEMO_PRODUCTS.map((p) => p.slug) } },
      include: { _count: { select: { variants: true, images: true } } },
    });
    for (const p of products) {
      expect(p._count.variants, p.slug).toBeGreaterThanOrEqual(1);
      expect(p._count.images, p.slug).toBeGreaterThanOrEqual(1);
    }
  });

  it("the demo storefront shows selling prices only", async () => {
    const store = await publicStorefront(db, "ada-snacks");
    expect(store?.items.length).toBe(5);
    const noodles = store!.items.find((i) => i.code === "NDL4KC")!;
    expect(noodles.priceKobo).toBe(1_150_000 + 50_000); // base ₦11,500 + fixed ₦500 margin
    const malt = store!.items.find((i) => i.code === "MALT5H")!;
    expect(malt.priceKobo).toBe(420_000 + 42_000); // base ₦4,200 + 10%
    expect(JSON.stringify(store)).not.toMatch(/basePrice|margin/i);

    const reseller = await db.user.findUniqueOrThrow({ where: { phone: "+2348000000005" } });
    const overview = await resellerOverview(db, reseller.id);
    // ₦500 margin less the 10% platform fee.
    expect(overview?.store?.items.find((i) => i.code === "NDL4KC")?.profitKobo).toBe(45_000);
    expect(overview?.platformFeeBps).toBe(1_000);
  });
});
