import type { Prisma } from "@/generated/prisma/client";
import type { Kobo } from "@/lib/money";
import { optionBaseKobo, sellingPriceRange, unitSellingPriceKobo, type MarginSetting } from "@/lib/pricing";
import { ratingSummary, storeBadges } from "@/lib/badges";
import type { DbLike } from "@/server/db";

/**
 * What buyers see: a reseller's storefront and product pages. Only selling prices leave this module;
 * never the supplier's base price, the reseller's margin or the platform fee (PLAN §3).
 */

/** Options with this many or fewer left say "Only N left". Exact stock is not shown to buyers. */
export const BUYER_LOW_STOCK = 3;

const CODE = /^[A-Z0-9]{4,12}$/;
const SLUG = /^[a-z0-9-]{3,60}$/;

/** A store item a buyer can see: listed, and its product live from a supplier who isn't paused or deleted. */
const visibleItem = {
  isActive: true,
  product: { status: "ACTIVE", supplier: { isPaused: false, user: { status: "ACTIVE" } } },
} satisfies Prisma.StorefrontItemWhereInput;

type PricedOption = { priceOverrideKobo: number | null; stock: number };

function priceSummary(baseKobo: Kobo, variants: PricedOption[], margin: MarginSetting) {
  const inStock = variants.filter((v) => v.stock > 0);
  const priced = (inStock.length > 0 ? inStock : variants).map((v) => optionBaseKobo(baseKobo, v.priceOverrideKobo));
  const range = sellingPriceRange(priced.length > 0 ? priced : [baseKobo], margin);
  return { priceKobo: range.minKobo, priceVaries: range.minKobo !== range.maxKobo, soldOut: inStock.length === 0 };
}

export async function publicStorefront(db: DbLike, slug: string) {
  if (!SLUG.test(slug)) return null;
  const store = await db.storefront.findUnique({
    where: { slug },
    select: {
      slug: true,
      name: true,
      tagline: true,
      isPaused: true,
      pauseMessage: true,
      suspendedAt: true,
      campus: { select: { shortName: true } },
      reseller: { select: { ratingSum: true, ratingCount: true, user: { select: { status: true, isVerifiedStudent: true } } } },
      items: {
        where: visibleItem,
        orderBy: [{ position: "asc" }, { createdAt: "desc" }],
        select: {
          code: true,
          marginType: true,
          marginValue: true,
          product: {
            select: {
              title: true,
              basePriceKobo: true,
              images: { take: 1, orderBy: { position: "asc" }, select: { url: true, thumbUrl: true, alt: true } },
              variants: { where: { isActive: true }, select: { priceOverrideKobo: true, stock: true } },
            },
          },
        },
      },
    },
  });
  // A store an admin took down (D63) is gone for buyers, like one whose account isn't active.
  if (!store || store.suspendedAt || store.reseller.user.status !== "ACTIVE") return null;
  const items = store.items.map((i) => ({
    code: i.code,
    title: i.product.title,
    image: i.product.images[0] ? { url: i.product.images[0].thumbUrl ?? i.product.images[0].url, alt: i.product.images[0].alt } : null,
    ...priceSummary(i.product.basePriceKobo, i.product.variants, { type: i.marginType, value: i.marginValue }),
  }));
  return {
    slug: store.slug,
    name: store.name,
    tagline: store.tagline,
    isPaused: store.isPaused,
    pauseMessage: store.pauseMessage,
    campus: store.campus?.shortName ?? null,
    badges: storeBadges({ isVerifiedStudent: store.reseller.user.isVerifiedStudent, ratingSum: store.reseller.ratingSum, ratingCount: store.reseller.ratingCount }),
    rating: ratingSummary(store.reseller.ratingSum, store.reseller.ratingCount),
    // Sold-out products go last; otherwise the reseller's order.
    items: [...items.filter((i) => !i.soldOut), ...items.filter((i) => i.soldOut)],
  };
}

export type PublicProduct = NonNullable<Awaited<ReturnType<typeof publicProduct>>>;

/**
 * A product page reached from a share link: /s/<store>/p/<code>. The code must belong to that store.
 * A product that's no longer listed (removed by the reseller, paused or deleted by the supplier) comes
 * back as `available: false` with only the store's details, so the page can point the buyer to the store.
 */
export async function publicProduct(db: DbLike, slug: string, code: string) {
  if (!SLUG.test(slug) || !CODE.test(code)) return null;
  const item = await db.storefrontItem.findUnique({
    where: { code },
    select: {
      isActive: true,
      marginType: true,
      marginValue: true,
      storefront: {
        select: {
          slug: true,
          name: true,
          isPaused: true,
          pauseMessage: true,
          suspendedAt: true,
          campusId: true,
          campus: { select: { shortName: true, name: true } },
          reseller: { select: { user: { select: { status: true } } } },
        },
      },
      product: {
        select: {
          title: true,
          description: true,
          status: true,
          basePriceKobo: true,
          allowPayOnDelivery: true,
          supplier: {
            select: {
              isPaused: true,
              user: { select: { status: true } },
              deliveryRates: {
                where: { isActive: true, campus: { isActive: true } },
                orderBy: [{ feeKobo: "asc" }],
                select: { method: true, feeKobo: true, note: true, campus: { select: { id: true, shortName: true } } },
              },
            },
          },
          images: { orderBy: { position: "asc" }, select: { url: true, thumbUrl: true, alt: true, width: true, height: true, storageKey: true } },
          variants: { where: { isActive: true }, orderBy: { position: "asc" }, select: { id: true, label: true, priceOverrideKobo: true, stock: true } },
        },
      },
    },
  });
  if (!item || item.storefront.slug !== slug || item.storefront.suspendedAt || item.storefront.reseller.user.status !== "ACTIVE") return null;

  const { storefront: s, product: p } = item;
  const store = { slug: s.slug, name: s.name, isPaused: s.isPaused, pauseMessage: s.pauseMessage, campus: s.campus?.shortName ?? null, campusName: s.campus?.name ?? null };
  const listed = item.isActive && p.status === "ACTIVE" && !p.supplier.isPaused && p.supplier.user.status === "ACTIVE";
  if (!listed) return { available: false as const, store, title: p.title };

  const margin: MarginSetting = { type: item.marginType, value: item.marginValue };
  const options = p.variants.map((v) => ({
    id: v.id,
    label: v.label,
    priceKobo: unitSellingPriceKobo(optionBaseKobo(p.basePriceKobo, v.priceOverrideKobo), margin),
    inStock: v.stock > 0,
    lowStock: v.stock > 0 && v.stock <= BUYER_LOW_STOCK ? v.stock : null,
  }));
  // The store's own campus first: that's where its buyers are.
  const rates = [...p.supplier.deliveryRates].sort((a, b) => Number(b.campus.id === s.campusId) - Number(a.campus.id === s.campusId));
  const deliversToStoreCampus = rates.some((r) => r.campus.id === s.campusId);
  return {
    available: true as const,
    store,
    code,
    title: p.title,
    description: p.description,
    payOnDelivery: p.allowPayOnDelivery,
    /** The store's campus, when the supplier delivers there: "delivered on X campus" is only claimed then. */
    deliveryCampus: deliversToStoreCampus ? store.campus : null,
    images: p.images.map((i) => ({ url: i.url, thumbUrl: i.thumbUrl ?? i.url, alt: i.alt ?? p.title, width: i.width, height: i.height })),
    /** For the share card: the cover photo as stored. */
    cover: p.images[0] ? { url: p.images[0].url, storageKey: p.images[0].storageKey } : null,
    options,
    showOptions: options.length > 1 || (options[0] !== undefined && options[0].label !== "Default"),
    ...priceSummary(p.basePriceKobo, p.variants, margin),
    delivery: rates.map((r) => ({ method: r.method, feeKobo: r.feeKobo, note: r.note, campus: r.campus.shortName, onStoreCampus: r.campus.id === s.campusId })),
  };
}
