import { z } from "zod";
import { randomShortCode } from "@/lib/crypto";
import { parseMarginInput, profitBreakdown } from "@/lib/margin";
import { checkStoreSlug } from "@/lib/slug";
import { AppError } from "@/server/errors";
import type { Db, DbLike } from "@/server/db";
import { checkResellerMargin, unitSellingPriceKobo, type MarginSetting } from "@/server/money/pricing";

/**
 * A reseller's store: which products it sells and the profit on each. Every function works on the
 * signed-in reseller's own storefront only (looked up from the session), so another reseller's items
 * can't be touched.
 */

export type ResellerContext = { resellerId: string; storefront: { id: string; slug: string; name: string; tagline: string | null; campusId: string | null } };

export async function resellerForUser(db: DbLike, userId: string): Promise<ResellerContext> {
  const profile = await db.resellerProfile.findUnique({
    where: { userId },
    select: { id: true, storefronts: { take: 1, orderBy: { createdAt: "asc" }, select: { id: true, slug: true, name: true, tagline: true, campusId: true } } },
  });
  const storefront = profile?.storefronts[0];
  if (!profile || !storefront) throw new AppError("no_reseller_profile", "Set up your reseller store first", 403);
  return { resellerId: profile.id, storefront };
}

export const marginBodySchema = z.object({
  mode: z.enum(["FIXED", "PERCENT"]),
  value: z.string().max(20),
});

/**
 * Adds a product to the store, or changes its profit. Any profit is allowed (D32); the one limit is
 * that no option's selling price may go over the platform's maximum order.
 */
export async function saveStoreItem(db: Db, ctx: ResellerContext, productId: string, raw: z.input<typeof marginBodySchema>) {
  const body = marginBodySchema.parse(raw);
  const parsed = parseMarginInput(body.mode, body.value);
  if (!parsed.ok) throw new AppError("validation_failed", parsed.error, 422, { fields: { value: parsed.error } });
  const margin: MarginSetting = parsed.setting;

  const [product, existing, config] = await Promise.all([
    db.product.findUnique({
      where: { id: productId },
      select: { status: true, basePriceKobo: true, supplier: { select: { isPaused: true } }, variants: { where: { isActive: true }, select: { priceOverrideKobo: true } } },
    }),
    db.storefrontItem.findUnique({ where: { storefrontId_productId: { storefrontId: ctx.storefront.id, productId } } }),
    db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { maxOrderKobo: true } }),
  ]);
  if (!product || product.status === "REMOVED") throw new AppError("not_found", "Product not found", 404);
  const forSale = product.status === "ACTIVE" && !product.supplier.isPaused;
  // A new item needs a product that's for sale; an existing one can have its profit changed anytime.
  if (!forSale && !existing?.isActive) throw new AppError("not_available", "This product isn't available right now", 409);

  const bases = product.variants.map((v) => v.priceOverrideKobo ?? product.basePriceKobo);
  for (const base of bases.length ? bases : [product.basePriceKobo]) {
    const check = checkResellerMargin(base, unitSellingPriceKobo(base, margin) - base, config.maxOrderKobo);
    if (!check.ok) {
      const message = `That makes the price more than ₦${(config.maxOrderKobo / 100).toLocaleString("en-NG")}, the most one order can be`;
      throw new AppError("over_max_order", message, 422, { fields: { value: message } });
    }
  }

  if (existing) {
    return db.storefrontItem.update({
      where: { id: existing.id },
      data: { marginType: margin.type, marginValue: margin.value, isActive: true },
      select: { code: true, isActive: true },
    });
  }
  const last = await db.storefrontItem.findFirst({ where: { storefrontId: ctx.storefront.id }, orderBy: { position: "desc" }, select: { position: true } });
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomShortCode(6);
    const clash = await db.storefrontItem.findUnique({ where: { code }, select: { id: true } });
    if (clash) continue;
    return db.storefrontItem.create({
      data: { storefrontId: ctx.storefront.id, productId, code, marginType: margin.type, marginValue: margin.value, position: (last?.position ?? -1) + 1 },
      select: { code: true, isActive: true },
    });
  }
  throw new AppError("code_unavailable", "Please try again", 503);
}

/**
 * Takes a product out of the store. The item is hidden rather than deleted, so links already shared
 * show "no longer available" instead of a dead page, its short code is never reused for another
 * product, and adding the product back restores the same link.
 */
export async function removeStoreItem(db: Db, ctx: ResellerContext, productId: string) {
  const item = await db.storefrontItem.findUnique({
    where: { storefrontId_productId: { storefrontId: ctx.storefront.id, productId } },
    select: { id: true, isActive: true },
  });
  if (!item?.isActive) throw new AppError("not_found", "That product isn't in your store", 404);
  await db.storefrontItem.update({ where: { id: item.id }, data: { isActive: false } });
}

export const storeSettingsSchema = z.object({
  name: z.string().trim().min(2, "Give your store a name").max(40, "Keep it under 40 characters"),
  tagline: z.string().trim().max(80, "Keep it under 80 characters").optional().transform((v) => v || null),
  slug: z.string().trim().toLowerCase().max(30),
});

/** Store name, tagline and link. Changing the link breaks links already shared, which the page warns about. */
export async function updateStoreSettings(db: Db, ctx: ResellerContext, raw: z.input<typeof storeSettingsSchema>) {
  const input = storeSettingsSchema.parse(raw);
  const slug = checkStoreSlug(input.slug);
  if (!slug.ok) {
    const message = slug.reason === "reserved" ? "That link is reserved, try another" : "Use 3–30 lowercase letters, numbers and single hyphens";
    throw new AppError("validation_failed", message, 422, { fields: { slug: message } });
  }
  if (slug.slug !== ctx.storefront.slug) {
    const taken = await db.storefront.findUnique({ where: { slug: slug.slug }, select: { id: true } });
    if (taken) throw new AppError("validation_failed", "That store link is taken, try another", 409, { fields: { slug: "That store link is taken, try another" } });
  }
  return db.storefront.update({
    where: { id: ctx.storefront.id },
    data: { name: input.name, tagline: input.tagline, slug: slug.slug },
    select: { slug: true, name: true, tagline: true },
  });
}

export type StoreItemStatus = "live" | "sold_out" | "unavailable";

/** The reseller's own view of their store, with what they keep per sale after the platform fee. */
export async function myStoreItems(db: DbLike, ctx: ResellerContext) {
  const [items, config] = await Promise.all([
    db.storefrontItem.findMany({
      where: { storefrontId: ctx.storefront.id, isActive: true },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: {
        code: true,
        productId: true,
        marginType: true,
        marginValue: true,
        product: {
          select: {
            title: true,
            status: true,
            basePriceKobo: true,
            supplier: { select: { isPaused: true } },
            images: { take: 1, orderBy: { position: "asc" }, select: { url: true, thumbUrl: true } },
            variants: { where: { isActive: true }, select: { stock: true, priceOverrideKobo: true } },
          },
        },
      },
    }),
    db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { platformFeeBps: true } }),
  ]);
  return {
    platformFeeBps: config.platformFeeBps,
    items: items.map((i) => {
      const margin: MarginSetting = { type: i.marginType, value: i.marginValue };
      const p = i.product;
      const bases = (p.variants.length ? p.variants : [{ priceOverrideKobo: null }]).map((v) => v.priceOverrideKobo ?? p.basePriceKobo);
      const prices = bases.map((b) => unitSellingPriceKobo(b, margin));
      const keeps = bases.map((b) => profitBreakdown(b, margin, config.platformFeeBps).keepKobo);
      const status: StoreItemStatus =
        p.status !== "ACTIVE" || p.supplier.isPaused ? "unavailable" : p.variants.some((v) => v.stock > 0) ? "live" : "sold_out";
      return {
        code: i.code,
        productId: i.productId,
        title: p.title,
        image: p.images[0] ? (p.images[0].thumbUrl ?? p.images[0].url) : null,
        margin,
        minPriceKobo: Math.min(...prices),
        maxPriceKobo: Math.max(...prices),
        /** What the reseller keeps per sale, after the platform fee (range when options differ). */
        minKeepKobo: Math.min(...keeps),
        maxKeepKobo: Math.max(...keeps),
        status,
      };
    }),
  };
}
