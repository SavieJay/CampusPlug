import { randomInt } from "node:crypto";
import { parseNairaInput, type Kobo } from "@/lib/money";
import type { DbLike } from "@/server/db";
import type { Prisma } from "@/generated/prisma/client";

/**
 * The catalogue resellers browse to pick products for their stores. Shows live, in-stock products
 * from suppliers whose store isn't paused. Up to `boostSlotsPerPage` boosted products that match the
 * same filters are shown first, marked "Promoted", picked at random each time when more qualify
 * (DECISIONS D22). A boost never brings in a product that doesn't match the filters.
 */

export const CATALOGUE_PAGE_SIZE = 20;

export type CatalogueSort = "new" | "price_asc" | "price_desc";

export type CatalogueFilters = {
  q?: string;
  /** Campus slug; "all" for every campus; undefined → the reseller's own campus. */
  campus?: string;
  /** Category slug. */
  category?: string;
  minKobo?: Kobo;
  maxKobo?: Kobo;
  /** Minimum average supplier rating (stars). */
  minRating?: 3 | 4;
  sort: CatalogueSort;
  page: number;
};

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

/** Reads filters from the URL. Anything malformed is ignored rather than shown as an error. */
export function parseCatalogueParams(params: Params): CatalogueFilters {
  const q = one(params.q)?.slice(0, 60);
  const slug = (v?: string) => (v && /^[a-z0-9-]{1,40}$/.test(v) ? v : undefined);
  const price = (v?: string) => {
    const k = v ? parseNairaInput(v) : null;
    return k !== null && k > 0 ? k : undefined;
  };
  const rating = one(params.rating);
  const sort = one(params.sort);
  const page = Number(one(params.page) ?? 1);
  let minKobo = price(one(params.min));
  let maxKobo = price(one(params.max));
  if (minKobo !== undefined && maxKobo !== undefined && minKobo > maxKobo) [minKobo, maxKobo] = [maxKobo, minKobo];
  return {
    q,
    campus: slug(one(params.campus)),
    category: slug(one(params.category)),
    minKobo,
    maxKobo,
    minRating: rating === "4" ? 4 : rating === "3" ? 3 : undefined,
    sort: sort === "price_asc" || sort === "price_desc" ? sort : "new",
    page: Number.isInteger(page) && page >= 1 && page <= 50 ? page : 1,
  };
}

/** Picks up to `slots` ids at random (partial Fisher–Yates). */
export function pickPromoted<T>(ids: T[], slots: number, random: (max: number) => number = (max) => randomInt(max)): T[] {
  const pool = [...ids];
  const n = Math.min(slots, pool.length);
  for (let i = 0; i < n; i++) {
    const j = i + random(pool.length - i);
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, n);
}

const CARD_SELECT = {
  id: true,
  title: true,
  basePriceKobo: true,
  allowPayOnDelivery: true,
  createdAt: true,
  category: { select: { name: true } },
  campus: { select: { shortName: true } },
  images: { take: 1, orderBy: { position: "asc" }, select: { url: true, thumbUrl: true } },
  variants: { where: { isActive: true }, select: { stock: true } },
  supplier: { select: { businessName: true, ratingSum: true, ratingCount: true } },
} satisfies Prisma.ProductSelect;

type CardRow = Prisma.ProductGetPayload<{ select: typeof CARD_SELECT }>;

function toCard(p: CardRow, promoted: boolean, inStore: Set<string>) {
  return {
    id: p.id,
    title: p.title,
    basePriceKobo: p.basePriceKobo,
    allowPayOnDelivery: p.allowPayOnDelivery,
    category: p.category.name,
    campus: p.campus.shortName,
    image: p.images[0] ? (p.images[0].thumbUrl ?? p.images[0].url) : null,
    stock: p.variants.reduce((s, v) => s + v.stock, 0),
    supplier: p.supplier.businessName,
    rating: p.supplier.ratingCount > 0 ? Math.round((p.supplier.ratingSum / p.supplier.ratingCount) * 10) / 10 : null,
    ratingCount: p.supplier.ratingCount,
    promoted,
    inMyStore: inStore.has(p.id),
  };
}

export type CatalogueCard = ReturnType<typeof toCard>;

export async function browseCatalogue(
  db: DbLike,
  filters: CatalogueFilters,
  opts: { homeCampusId?: string | null; storefrontId?: string | null; now?: Date; random?: (max: number) => number; pageSize?: number } = {},
) {
  const now = opts.now ?? new Date();
  const pageSize = opts.pageSize ?? CATALOGUE_PAGE_SIZE;

  const [campus, category, config] = await Promise.all([
    filters.campus && filters.campus !== "all" ? db.campus.findUnique({ where: { slug: filters.campus }, select: { id: true } }) : null,
    filters.category ? db.category.findUnique({ where: { slug: filters.category }, select: { id: true } }) : null,
    db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { boostSlotsPerPage: true } }),
  ]);
  const campusId = filters.campus === "all" ? undefined : (campus?.id ?? (filters.campus ? "__none__" : (opts.homeCampusId ?? undefined)));

  let supplierIds: string[] | undefined;
  if (filters.minRating) {
    const rows = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM "SupplierProfile" WHERE "ratingCount" > 0 AND "ratingSum" >= ${filters.minRating} * "ratingCount"`;
    supplierIds = rows.map((r) => r.id);
  }

  const where: Prisma.ProductWhereInput = {
    status: "ACTIVE",
    supplier: { isPaused: false, user: { status: "ACTIVE" }, ...(supplierIds ? { id: { in: supplierIds } } : {}) },
    variants: { some: { isActive: true, stock: { gt: 0 } } },
    ...(campusId ? { campusId } : {}),
    ...(filters.category ? { categoryId: category?.id ?? "__none__" } : {}),
    ...(filters.minKobo !== undefined || filters.maxKobo !== undefined
      ? { basePriceKobo: { ...(filters.minKobo !== undefined ? { gte: filters.minKobo } : {}), ...(filters.maxKobo !== undefined ? { lte: filters.maxKobo } : {}) } }
      : {}),
    ...(filters.q
      ? { OR: [{ title: { contains: filters.q, mode: "insensitive" } }, { description: { contains: filters.q, mode: "insensitive" } }] }
      : {}),
  };

  const boosted = await db.product.findMany({
    where: { AND: [where, { boosts: { some: { status: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now } } } }] },
    select: { id: true },
  });
  const promotedIds = pickPromoted(
    boosted.map((b) => b.id),
    config.boostSlotsPerPage,
    opts.random,
  );

  const orderBy: Prisma.ProductOrderByWithRelationInput[] =
    filters.sort === "price_asc"
      ? [{ basePriceKobo: "asc" }, { id: "asc" }]
      : filters.sort === "price_desc"
        ? [{ basePriceKobo: "desc" }, { id: "asc" }]
        : [{ createdAt: "desc" }, { id: "asc" }];

  const [organic, promotedRows, storeItems] = await Promise.all([
    db.product.findMany({
      where: { AND: [where, { id: { notIn: promotedIds } }] },
      orderBy,
      skip: (filters.page - 1) * pageSize,
      take: pageSize + 1,
      select: CARD_SELECT,
    }),
    promotedIds.length ? db.product.findMany({ where: { id: { in: promotedIds } }, select: CARD_SELECT }) : [],
    opts.storefrontId
      ? db.storefrontItem.findMany({ where: { storefrontId: opts.storefrontId, isActive: true }, select: { productId: true } })
      : [],
  ]);
  const inStore = new Set(storeItems.map((i) => i.productId));
  const byId = new Map(promotedRows.map((p) => [p.id, p]));

  return {
    promoted: promotedIds.map((id) => byId.get(id)).filter((p): p is CardRow => !!p).map((p) => toCard(p, true, inStore)),
    items: organic.slice(0, pageSize).map((p) => toCard(p, false, inStore)),
    page: filters.page,
    hasMore: organic.length > pageSize,
  };
}

/** Options for the filter controls. */
export async function catalogueFilterOptions(db: DbLike) {
  const [campuses, categories] = await Promise.all([
    db.campus.findMany({ where: { isActive: true }, orderBy: { shortName: "asc" }, select: { slug: true, shortName: true } }),
    db.category.findMany({ orderBy: { sortOrder: "asc" }, select: { slug: true, name: true } }),
  ]);
  return { campuses, categories };
}

/**
 * A product as a reseller sees it before adding it to their store: supplier prices per option, stock,
 * delivery and the reseller's current profit setting if it's already in their store. Products that
 * aren't for sale are only shown if they're already in the reseller's store (so they can see why).
 */
export async function productForReseller(db: DbLike, productId: string, storefrontId: string) {
  const p = await db.product.findUnique({
    where: { id: productId },
    select: {
      id: true,
      title: true,
      description: true,
      status: true,
      basePriceKobo: true,
      allowPayOnDelivery: true,
      category: { select: { name: true } },
      campus: { select: { shortName: true } },
      images: { orderBy: { position: "asc" }, select: { id: true, url: true, thumbUrl: true, alt: true, width: true, height: true } },
      variants: { where: { isActive: true }, orderBy: { position: "asc" }, select: { id: true, label: true, stock: true, priceOverrideKobo: true } },
      supplier: {
        select: {
          businessName: true,
          isPaused: true,
          ratingSum: true,
          ratingCount: true,
          deliveryRates: {
            where: { isActive: true },
            orderBy: { feeKobo: "asc" },
            select: { method: true, feeKobo: true, note: true, campus: { select: { shortName: true } } },
          },
        },
      },
      storefrontItems: { where: { storefrontId }, select: { code: true, isActive: true, marginType: true, marginValue: true } },
    },
  });
  if (!p || p.status === "REMOVED") return null;
  const item = p.storefrontItems[0];
  const inStore = !!item?.isActive;
  const forSale = p.status === "ACTIVE" && !p.supplier.isPaused;
  if (!forSale && !inStore) return null;
  return {
    id: p.id,
    title: p.title,
    description: p.description,
    forSale,
    allowPayOnDelivery: p.allowPayOnDelivery,
    category: p.category.name,
    campus: p.campus.shortName,
    images: p.images,
    options: p.variants.map((v) => ({ id: v.id, label: v.label, stock: v.stock, baseKobo: v.priceOverrideKobo ?? p.basePriceKobo })),
    supplier: {
      name: p.supplier.businessName,
      rating: p.supplier.ratingCount > 0 ? Math.round((p.supplier.ratingSum / p.supplier.ratingCount) * 10) / 10 : null,
      ratingCount: p.supplier.ratingCount,
    },
    delivery: p.supplier.deliveryRates.map((r) => ({ method: r.method, feeKobo: r.feeKobo, note: r.note, campus: r.campus.shortName })),
    storeItem: inStore && item ? { code: item.code, margin: { type: item.marginType, value: item.marginValue } } : null,
  };
}
