import { applyBps, koboFromDb } from "@/lib/money";
import type { DbLike } from "@/server/db";
import { userBalanceKobo } from "@/server/ledger/balances";
import { listSupplierProducts } from "@/server/catalogue/products";
import { unitSellingPriceKobo } from "@/server/money/pricing";

/** Orders a supplier still has to act on. */
const SUPPLIER_TODO = ["PAID_ESCROW", "SUPPLIER_ACCEPTED", "PACKED"] as const;
/** Orders whose money is still held in escrow (shows as "pending" earnings). */
const IN_ESCROW = ["PAID_ESCROW", "SUPPLIER_ACCEPTED", "PACKED", "OUT_FOR_DELIVERY", "READY_FOR_PICKUP", "DELIVERED", "DISPUTED"] as const;
export const LOW_STOCK_THRESHOLD = 3;

export async function supplierOverview(db: DbLike, userId: string) {
  const profile = await db.supplierProfile.findUnique({
    where: { userId },
    select: { id: true, businessName: true, kycStatus: true, isPaused: true, campus: { select: { shortName: true } } },
  });
  if (!profile) return null;

  const [ordersToFulfil, lowStock, available, pendingPayouts, products, deliveryRates] = await Promise.all([
    db.order.count({ where: { supplierId: profile.id, status: { in: [...SUPPLIER_TODO] } } }),
    db.productVariant.count({
      where: { isActive: true, stock: { lte: LOW_STOCK_THRESHOLD }, product: { supplierId: profile.id, status: "ACTIVE" } },
    }),
    userBalanceKobo(db, userId, "SUPPLIER_BALANCE"),
    db.payout.aggregate({ where: { userId, source: "SUPPLIER", status: { in: ["REQUESTED", "PROCESSING"] } }, _sum: { amountKobo: true } }),
    listSupplierProducts(db, profile.id),
    db.supplierDeliveryRate.findMany({
      where: { supplierId: profile.id, isActive: true },
      orderBy: { feeKobo: "asc" },
      select: { method: true, feeKobo: true, campus: { select: { shortName: true } } },
    }),
  ]);

  return {
    profile,
    ordersToFulfil,
    lowStock,
    availableKobo: available,
    pendingPayoutsKobo: koboFromDb(pendingPayouts._sum.amountKobo),
    products,
    deliveryRates,
  };
}

export async function resellerOverview(db: DbLike, userId: string) {
  const profile = await db.resellerProfile.findUnique({
    where: { userId },
    select: {
      id: true,
      displayName: true,
      storefronts: {
        take: 1,
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          slug: true,
          name: true,
          isPaused: true,
          items: {
            where: { isActive: true },
            orderBy: { position: "asc" },
            select: {
              id: true,
              code: true,
              marginType: true,
              marginValue: true,
              product: { select: { title: true, basePriceKobo: true, status: true, images: { take: 1, orderBy: { position: "asc" }, select: { url: true, thumbUrl: true } } } },
            },
          },
        },
      },
    },
  });
  if (!profile) return null;
  const store = profile.storefronts[0] ?? null;

  const [config, pending, available, paidOut, ordersCount] = await Promise.all([
    db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { platformFeeBps: true } }),
    db.order.aggregate({ where: { resellerId: profile.id, status: { in: [...IN_ESCROW] } }, _sum: { resellerEarningsKobo: true } }),
    userBalanceKobo(db, userId, "RESELLER_BALANCE"),
    db.payout.aggregate({ where: { userId, source: "RESELLER", status: "PAID" }, _sum: { amountKobo: true } }),
    db.order.count({ where: { resellerId: profile.id, status: { not: "PENDING_PAYMENT" } } }),
  ]);

  return {
    profile,
    platformFeeBps: config.platformFeeBps,
    store: store && {
      ...store,
      items: store.items.map((i) => {
        const margin = { type: i.marginType, value: i.marginValue };
        const price = unitSellingPriceKobo(i.product.basePriceKobo, margin);
        const marginKobo = price - i.product.basePriceKobo;
        return {
          id: i.id,
          code: i.code,
          title: i.product.title,
          imageUrl: i.product.images[0] ? (i.product.images[0].thumbUrl ?? i.product.images[0].url) : null,
          sellingPriceKobo: price,
          /** What the reseller keeps per unit after the platform's cut of the margin. */
          profitKobo: marginKobo - applyBps(marginKobo, config.platformFeeBps),
          available: i.product.status === "ACTIVE",
        };
      }),
    },
    pendingKobo: koboFromDb(pending._sum.resellerEarningsKobo),
    availableKobo: available,
    paidOutKobo: koboFromDb(paidOut._sum.amountKobo),
    ordersCount,
  };
}

export async function adminOverview(db: DbLike) {
  const [users, suppliers, resellers, activeProducts, openReports, openDisputes, campuses] = await Promise.all([
    db.user.count({ where: { status: "ACTIVE" } }),
    db.supplierProfile.count(),
    db.resellerProfile.count(),
    db.product.count({ where: { status: "ACTIVE" } }),
    db.report.count({ where: { status: "OPEN" } }),
    db.dispute.count({ where: { status: "OPEN" } }),
    db.campus.findMany({
      orderBy: { shortName: "asc" },
      select: { id: true, shortName: true, name: true, city: true, state: true, isActive: true, _count: { select: { hostels: true, pickupPoints: true, zones: true } } },
    }),
  ]);
  return { users, suppliers, resellers, activeProducts, openReports, openDisputes, campuses };
}

export async function publicStorefront(db: DbLike, slug: string) {
  const store = await db.storefront.findUnique({
    where: { slug },
    select: {
      name: true,
      tagline: true,
      isPaused: true,
      pauseMessage: true,
      campus: { select: { shortName: true } },
      reseller: { select: { user: { select: { status: true } } } },
      items: {
        where: { isActive: true, product: { status: "ACTIVE", supplier: { isPaused: false } } },
        orderBy: { position: "asc" },
        select: {
          code: true,
          marginType: true,
          marginValue: true,
          product: { select: { title: true, basePriceKobo: true, images: { take: 1, orderBy: { position: "asc" }, select: { url: true, thumbUrl: true, alt: true } } } },
        },
      },
    },
  });
  if (!store || store.reseller.user.status !== "ACTIVE") return null;
  return {
    name: store.name,
    tagline: store.tagline,
    isPaused: store.isPaused,
    pauseMessage: store.pauseMessage,
    campus: store.campus?.shortName ?? null,
    // The buyer sees only the selling price, never the base price or margin split.
    items: store.items.map((i) => ({
      code: i.code,
      title: i.product.title,
      image: i.product.images[0] ? { url: i.product.images[0].thumbUrl ?? i.product.images[0].url, alt: i.product.images[0].alt } : null,
      priceKobo: unitSellingPriceKobo(i.product.basePriceKobo, { type: i.marginType, value: i.marginValue }),
    })),
  };
}
