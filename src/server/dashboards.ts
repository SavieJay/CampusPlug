import { koboFromDb } from "@/lib/money";
import { optionBaseKobo, sellingPriceRange, unitMarginKobo, unitTakeHomeKobo } from "@/lib/pricing";
import type { DbLike } from "@/server/db";
import { userBalanceKobo } from "@/server/ledger/balances";
import { listSupplierProducts } from "@/server/catalogue/products";

/** Orders a supplier still has to act on (PLACED: pay on delivery, waiting for them to accept). */
const SUPPLIER_TODO = ["PLACED", "PAID_ESCROW", "SUPPLIER_ACCEPTED", "PACKED"] as const;
/** Orders still in progress whose earnings aren't paid out yet (shows as "pending" earnings). */
const IN_ESCROW = ["PLACED", "PAID_ESCROW", "SUPPLIER_ACCEPTED", "PACKED", "OUT_FOR_DELIVERY", "READY_FOR_PICKUP", "DELIVERED", "DISPUTED"] as const;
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

/** Why a product in a reseller's store isn't on sale right now, if it isn't. */
export type StoreItemState = "live" | "sold_out" | "paused" | "removed";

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
          tagline: true,
          isPaused: true,
          campusId: true,
          campus: { select: { shortName: true } },
          items: {
            where: { isActive: true },
            orderBy: [{ position: "asc" }, { createdAt: "desc" }],
            select: {
              id: true,
              code: true,
              marginType: true,
              marginValue: true,
              product: {
                select: {
                  id: true,
                  title: true,
                  basePriceKobo: true,
                  status: true,
                  supplier: {
                    select: {
                      isPaused: true,
                      user: { select: { status: true } },
                      deliveryRates: { where: { isActive: true }, select: { campusId: true } },
                    },
                  },
                  images: { take: 1, orderBy: { position: "asc" }, select: { url: true, thumbUrl: true } },
                  variants: { where: { isActive: true }, select: { priceOverrideKobo: true, stock: true } },
                },
              },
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
    db.order.count({ where: { resellerId: profile.id, status: { notIn: ["PENDING_PAYMENT", "CANCELLED", "REFUNDED"] } } }),
  ]);

  return {
    profile,
    platformFeeBps: config.platformFeeBps,
    store: store && {
      ...store,
      campus: store.campus?.shortName ?? null,
      items: store.items.map((i) => {
        const p = i.product;
        const margin = { type: i.marginType, value: i.marginValue };
        const inStock = p.variants.filter((v) => v.stock > 0);
        const bases = (inStock.length > 0 ? inStock : p.variants).map((v) => optionBaseKobo(p.basePriceKobo, v.priceOverrideKobo));
        const range = sellingPriceRange(bases.length > 0 ? bases : [p.basePriceKobo], margin);
        // Take-home shown for the cheapest option; FIXED profit is the same on every option.
        const cheapest = Math.min(...(bases.length > 0 ? bases : [p.basePriceKobo]));
        const state: StoreItemState =
          p.status === "REMOVED"
            ? "removed"
            : p.status !== "ACTIVE" || p.supplier.isPaused || p.supplier.user.status !== "ACTIVE"
              ? "paused"
              : inStock.length === 0
                ? "sold_out"
                : "live";
        return {
          id: i.id,
          code: i.code,
          productId: p.id,
          title: p.title,
          imageUrl: p.images[0] ? (p.images[0].thumbUrl ?? p.images[0].url) : null,
          sellingPriceKobo: range.minKobo,
          priceVaries: range.minKobo !== range.maxKobo,
          /** What the reseller keeps per unit after the platform's cut of the margin. */
          profitKobo: unitTakeHomeKobo(unitMarginKobo(cheapest, margin), config.platformFeeBps),
          /** Whether the supplier delivers to the store's campus (so a share can say "delivered on X campus"). */
          deliversToStoreCampus: p.supplier.deliveryRates.some((r) => r.campusId === store.campusId),
          state,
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
