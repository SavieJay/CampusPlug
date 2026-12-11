import { ratingSummary, supplierBadges, type Badge, type RatingSummary } from "@/lib/badges";
import type { Prisma } from "@/generated/prisma/client";
import type { Kobo } from "@/lib/money";
import { optionBaseKobo } from "@/lib/pricing";
import type { DbLike } from "@/server/db";
import { mergeCataloguePage, pickPromoted, rotationSeed, type Ranked } from "./ranking";

/**
 * The reseller catalogue: live products resellers can add to their store, with search and filters.
 * Boosted products lead each page (see ./ranking.ts). Buyers never see the catalogue.
 */

export const CATALOGUE_PAGE_SIZE = 20;
export const CATALOGUE_SORTS = ["newest", "price_asc", "price_desc"] as const;
export type CatalogueSort = (typeof CATALOGUE_SORTS)[number];
export const SORT_LABEL: Record<CatalogueSort, string> = {
  newest: "Newest",
  price_asc: "Price: low to high",
  price_desc: "Price: high to low",
};

export type CatalogueQuery = {
  q: string;
  categoryId: string | null;
  /** Only products whose supplier delivers to this campus. Null means any campus. */
  campusId: string | null;
  payOnDelivery: boolean;
  sort: CatalogueSort;
  page: number;
};

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const ID = /^[a-z0-9]{1,40}$/;

/**
 * Reads the catalogue's query string leniently: anything malformed falls back to its default, so an
 * edited or truncated link still shows a catalogue. `campus=any` turns the campus filter off; without
 * it, the reseller's own campus is used.
 */
export function parseCatalogueQuery(params: Params, defaultCampusId: string | null): CatalogueQuery {
  const q = (first(params.q) ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  const category = first(params.category);
  const campus = first(params.campus);
  const sort = first(params.sort);
  const page = Number(first(params.page));
  return {
    q,
    categoryId: category && ID.test(category) ? category : null,
    campusId: campus === "any" ? null : campus && ID.test(campus) ? campus : defaultCampusId,
    payOnDelivery: first(params.pod) === "1",
    sort: (CATALOGUE_SORTS as readonly string[]).includes(sort ?? "") ? (sort as CatalogueSort) : "newest",
    page: Number.isSafeInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  };
}

/** The query as URL parameters, for pagination links. Defaults are left out to keep links short. */
export function catalogueSearchParams(query: CatalogueQuery, defaultCampusId: string | null, page = query.page): URLSearchParams {
  const p = new URLSearchParams();
  if (query.q) p.set("q", query.q);
  if (query.categoryId) p.set("category", query.categoryId);
  if (query.campusId !== defaultCampusId) p.set("campus", query.campusId ?? "any");
  if (query.payOnDelivery) p.set("pod", "1");
  if (query.sort !== "newest") p.set("sort", query.sort);
  if (page > 1) p.set("page", String(page));
  return p;
}

/** Up to 5 search words. LIKE wildcards are dropped so they match literally nothing special. */
export function searchWords(q: string): string[] {
  return q
    .toLowerCase()
    .replace(/[%_\\]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .slice(0, 5)
    .map((w) => w.slice(0, 40));
}

/**
 * Products a reseller may add: live, from a supplier who isn't paused or deleted, with at least one
 * available option in stock. Every word of the search must match the title, description, category or
 * supplier name.
 */
export function catalogueWhere(query: Pick<CatalogueQuery, "q" | "categoryId" | "campusId" | "payOnDelivery">): Prisma.ProductWhereInput {
  const words = searchWords(query.q);
  return {
    status: "ACTIVE",
    supplier: {
      isPaused: false,
      user: { status: "ACTIVE" },
      ...(query.campusId ? { deliveryRates: { some: { campusId: query.campusId, isActive: true } } } : {}),
    },
    variants: { some: { isActive: true, stock: { gt: 0 } } },
    ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    ...(query.payOnDelivery ? { allowPayOnDelivery: true } : {}),
    ...(words.length > 0
      ? {
          AND: words.map((w) => ({
            OR: [
              { title: { contains: w, mode: "insensitive" as const } },
              { description: { contains: w, mode: "insensitive" as const } },
              { category: { name: { contains: w, mode: "insensitive" as const } } },
              { supplier: { businessName: { contains: w, mode: "insensitive" as const } } },
            ],
          })),
        }
      : {}),
  };
}

/** The boost is paid for and running right now. Expiry is checked here, not only by the worker. */
export function activeBoostWhere(now: Date): Prisma.ProductBoostWhereInput {
  return { status: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now } };
}

const ORDER_BY: Record<CatalogueSort, Prisma.ProductOrderByWithRelationInput[]> = {
  newest: [{ createdAt: "desc" }, { id: "desc" }],
  price_asc: [{ basePriceKobo: "asc" }, { id: "asc" }],
  price_desc: [{ basePriceKobo: "desc" }, { id: "asc" }],
};

function cardSelect(storefrontId: string) {
  return {
    id: true,
    title: true,
    basePriceKobo: true,
    allowPayOnDelivery: true,
    category: { select: { name: true } },
    supplier: { select: { businessName: true, kycStatus: true, ratingSum: true, ratingCount: true, campus: { select: { shortName: true } } } },
    images: { take: 1, orderBy: { position: "asc" }, select: { url: true, thumbUrl: true } },
    variants: { where: { isActive: true }, select: { priceOverrideKobo: true, stock: true } },
    storefrontItems: { where: { storefrontId, isActive: true }, select: { id: true } },
  } satisfies Prisma.ProductSelect;
}

type CardRow = Prisma.ProductGetPayload<{ select: ReturnType<typeof cardSelect> }>;

export type CatalogueCard = {
  id: string;
  title: string;
  imageUrl: string | null;
  /** Supplier prices across options in stock. Resellers add their profit on top. */
  minBaseKobo: Kobo;
  maxBaseKobo: Kobo;
  inStock: number;
  category: string;
  supplierName: string;
  supplierCampus: string | null;
  /** Trust signals for the reseller choosing what to sell (D62). */
  supplierBadges: Badge[];
  supplierRating: RatingSummary;
  payOnDelivery: boolean;
  inMyStore: boolean;
};

function toCard(p: CardRow): CatalogueCard {
  const available = p.variants.filter((v) => v.stock > 0);
  const bases = (available.length > 0 ? available : p.variants).map((v) => optionBaseKobo(p.basePriceKobo, v.priceOverrideKobo));
  return {
    id: p.id,
    title: p.title,
    imageUrl: p.images[0] ? (p.images[0].thumbUrl ?? p.images[0].url) : null,
    minBaseKobo: bases.length ? Math.min(...bases) : p.basePriceKobo,
    maxBaseKobo: bases.length ? Math.max(...bases) : p.basePriceKobo,
    inStock: available.reduce((sum, v) => sum + v.stock, 0),
    category: p.category.name,
    supplierName: p.supplier.businessName,
    supplierCampus: p.supplier.campus?.shortName ?? null,
    supplierBadges: supplierBadges(p.supplier),
    supplierRating: ratingSummary(p.supplier.ratingSum, p.supplier.ratingCount),
    payOnDelivery: p.allowPayOnDelivery,
    inMyStore: p.storefrontItems.length > 0,
  };
}

export type CataloguePage = {
  items: Ranked<CatalogueCard>[];
  total: number;
  page: number;
  pageCount: number;
};

/**
 * One page of the catalogue for a reseller's store. Organic results follow the chosen sort; the
 * promoted slots come from boosted products matching the same filters.
 */
export async function browseCatalogue(
  db: DbLike,
  input: { query: CatalogueQuery; storefrontId: string; now?: Date; pageSize?: number },
): Promise<CataloguePage> {
  const now = input.now ?? new Date();
  const pageSize = input.pageSize ?? CATALOGUE_PAGE_SIZE;
  const where = catalogueWhere(input.query);
  const select = cardSelect(input.storefrontId);

  const [total, config] = await Promise.all([
    db.product.count({ where }),
    db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { boostSlotsPerPage: true } }),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(input.query.page, pageCount);
  if (total === 0) return { items: [], total, page, pageCount };

  const [organic, boosted] = await Promise.all([
    db.product.findMany({ where, orderBy: ORDER_BY[input.query.sort], skip: (page - 1) * pageSize, take: pageSize, select }),
    config.boostSlotsPerPage > 0
      ? db.product.findMany({ where: { AND: [where, { boosts: { some: activeBoostWhere(now) } }] }, orderBy: { id: "asc" }, take: 100, select })
      : Promise.resolve([]),
  ]);
  const promoted = pickPromoted(boosted, { slots: config.boostSlotsPerPage, page, seed: rotationSeed(now) });
  const items = mergeCataloguePage(promoted.map(toCard), organic.map(toCard));
  return { items, total, page, pageCount };
}

/** Choices for the catalogue's filter menus. */
export async function catalogueFilters(db: DbLike) {
  const [categories, campuses] = await Promise.all([
    db.category.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true } }),
    db.campus.findMany({ where: { isActive: true }, orderBy: { shortName: "asc" }, select: { id: true, shortName: true, name: true } }),
  ]);
  return { categories, campuses };
}

/**
 * One product as a reseller sees it before adding it: every photo, the supplier's prices per option,
 * delivery fees, and their own margin if it's already in their store. Products that left the catalogue
 * (paused, deleted, out of stock) are still shown if they're in this reseller's store, flagged as
 * unavailable, so the reseller can see why and remove them.
 */
export async function catalogueProduct(db: DbLike, productId: string, storefrontId: string) {
  if (!ID.test(productId)) return null;
  const product = await db.product.findFirst({
    where: {
      id: productId,
      OR: [{ status: "ACTIVE", supplier: { isPaused: false, user: { status: "ACTIVE" } } }, { storefrontItems: { some: { storefrontId, isActive: true } } }],
    },
    select: {
      id: true,
      title: true,
      description: true,
      status: true,
      basePriceKobo: true,
      allowPayOnDelivery: true,
      category: { select: { name: true } },
      supplier: {
        select: {
          businessName: true,
          isPaused: true,
          ratingSum: true,
          ratingCount: true,
          user: { select: { status: true } },
          campus: { select: { shortName: true } },
          deliveryRates: {
            where: { isActive: true, campus: { isActive: true } },
            orderBy: [{ campus: { shortName: "asc" } }, { method: "asc" }],
            select: { method: true, feeKobo: true, note: true, campus: { select: { id: true, shortName: true } } },
          },
        },
      },
      images: { orderBy: { position: "asc" }, select: { id: true, url: true, thumbUrl: true, alt: true } },
      variants: { where: { isActive: true }, orderBy: { position: "asc" }, select: { id: true, label: true, priceOverrideKobo: true, stock: true } },
      storefrontItems: { where: { storefrontId }, select: { id: true, code: true, marginType: true, marginValue: true, isActive: true } },
    },
  });
  if (!product) return null;
  const { storefrontItems, supplier, variants, ...rest } = product;
  const item = storefrontItems[0];
  const inStock = variants.some((v) => v.stock > 0);
  const live = product.status === "ACTIVE" && !supplier.isPaused && supplier.user.status === "ACTIVE";
  return {
    ...rest,
    category: product.category.name,
    supplier: {
      businessName: supplier.businessName,
      campus: supplier.campus?.shortName ?? null,
      rating: supplier.ratingCount > 0 ? { average: supplier.ratingSum / supplier.ratingCount, count: supplier.ratingCount } : null,
    },
    deliveryRates: supplier.deliveryRates,
    options: variants.map((v) => ({ id: v.id, label: v.label, baseKobo: optionBaseKobo(product.basePriceKobo, v.priceOverrideKobo), stock: v.stock })),
    availability: !live ? ("unavailable" as const) : !inStock ? ("sold_out" as const) : ("available" as const),
    storeItem: item?.isActive ? { id: item.id, code: item.code, margin: { type: item.marginType, value: item.marginValue } } : null,
  };
}
