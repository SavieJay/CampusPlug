import { z } from "zod";
import { hasContactDetails } from "@/lib/sms-text";
import { Prisma } from "@/generated/prisma/client";
import { randomShortCode } from "@/lib/crypto";
import { parseMarginInput, quoteMargin, type MarginType } from "@/lib/margin";
import { formatNaira, type Kobo } from "@/lib/money";
import { optionBaseKobo, type MarginSetting } from "@/lib/pricing";
import { AppError } from "@/server/errors";
import type { Db, DbLike } from "@/server/db";

/**
 * A reseller's store: the products they picked from the catalogue, each with their own profit, and the
 * store's public settings. Every function takes the storefront id from the session (via
 * `resellerStoreForUser`), never from the request; another store's item id gets a 404.
 */

/** Most products one store can list at a time. */
export const MAX_STORE_ITEMS = 200;

export async function resellerStoreForUser(db: DbLike, userId: string) {
  const profile = await db.resellerProfile.findUnique({
    where: { userId },
    select: {
      id: true,
      storefronts: {
        take: 1,
        orderBy: { createdAt: "asc" },
        select: { id: true, slug: true, name: true, tagline: true, campusId: true, isPaused: true, pauseMessage: true },
      },
    },
  });
  const store = profile?.storefronts[0];
  if (!profile || !store) throw new AppError("no_reseller_profile", "Set up your reseller store first", 403);
  return { resellerId: profile.id, store };
}

export const marginInputSchema = z.object({
  marginType: z.enum(["FIXED", "PERCENT"], { error: "Choose naira or percent" }),
  margin: z.string({ error: "Enter your profit" }).trim().max(20, "That number is too long"),
});
export type MarginInput = z.input<typeof marginInputSchema>;

export const addStoreItemSchema = marginInputSchema.extend({ productId: z.string().min(1).max(40) });
export type AddStoreItemInput = z.input<typeof addStoreItemSchema>;

function marginFieldError(message: string): AppError {
  return new AppError("validation_failed", message, 422, { fields: { margin: message } });
}

/**
 * Turns the typed profit into a margin, checking that no option's selling price passes the platform's
 * maximum order total (the only ceiling on reseller profit, D32).
 */
export function validateMargin(type: MarginType, raw: string, options: { label: string; baseKobo: Kobo }[], maxOrderKobo: Kobo): MarginSetting {
  if (raw === "") throw marginFieldError(type === "FIXED" ? "Enter your profit in naira, e.g. 300" : "Enter your profit as a percentage, e.g. 15");
  const margin = parseMarginInput(type, raw);
  if (!margin) throw marginFieldError(type === "FIXED" ? "Enter an amount in naira, e.g. 300" : "Enter a percentage, e.g. 15 or 12.5");
  const quote = quoteMargin({ options, margin, platformFeeBps: 0, maxOrderKobo });
  if (!quote.ok) {
    throw marginFieldError(
      `That makes ${options.length > 1 ? `"${quote.option}"` : "the price"} ${formatNaira(quote.sellingKobo)}, over the ${formatNaira(maxOrderKobo)} limit for one order. Lower your profit.`,
    );
  }
  return margin;
}

async function pricingContext(db: DbLike, product: { basePriceKobo: number; variants: { label: string; priceOverrideKobo: number | null }[] }) {
  const config = await db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { maxOrderKobo: true } });
  const options =
    product.variants.length > 0
      ? product.variants.map((v) => ({ label: v.label, baseKobo: optionBaseKobo(product.basePriceKobo, v.priceOverrideKobo) }))
      : [{ label: "Default", baseKobo: product.basePriceKobo }];
  return { options, maxOrderKobo: config.maxOrderKobo };
}

const pricingSelect = {
  id: true,
  basePriceKobo: true,
  variants: { where: { isActive: true }, select: { label: true, priceOverrideKobo: true } },
} satisfies Prisma.ProductSelect;

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

async function topPosition(db: DbLike, storefrontId: string): Promise<number> {
  const top = await db.storefrontItem.findFirst({ where: { storefrontId, isActive: true }, orderBy: { position: "asc" }, select: { position: true } });
  return (top?.position ?? 0) - 1;
}

/**
 * Adds a live product to the store with the reseller's profit, at the top of the list. Adding a product
 * that's already there updates its profit. Adding one back after removing it keeps its old share code,
 * so links sent before still work.
 */
export async function addStoreItem(db: Db, storefrontId: string, raw: AddStoreItemInput) {
  const input = addStoreItemSchema.parse(raw);
  const product = await db.product.findFirst({
    where: { id: input.productId, status: "ACTIVE", supplier: { isPaused: false, user: { status: "ACTIVE" } } },
    select: pricingSelect,
  });
  if (!product) throw new AppError("not_found", "This product isn't available any more", 404);
  const { options, maxOrderKobo } = await pricingContext(db, product);
  const margin = validateMargin(input.marginType, input.margin, options, maxOrderKobo);
  const data = { marginType: margin.type, marginValue: margin.value };

  for (let attempt = 0; attempt < 5; attempt++) {
    const existing = await db.storefrontItem.findUnique({
      where: { storefrontId_productId: { storefrontId, productId: product.id } },
      select: { id: true, isActive: true },
    });
    if (existing) {
      if (!existing.isActive) await assertRoom(db, storefrontId);
      return db.storefrontItem.update({
        where: { id: existing.id },
        data: { ...data, ...(existing.isActive ? {} : { isActive: true, position: await topPosition(db, storefrontId) }) },
        select: { id: true, code: true },
      });
    }
    await assertRoom(db, storefrontId);
    try {
      return await db.storefrontItem.create({
        data: { storefrontId, productId: product.id, code: randomShortCode(6), position: await topPosition(db, storefrontId), ...data },
        select: { id: true, code: true },
      });
    } catch (err) {
      // A share code clash, or the same product added twice at once: look again and retry.
      if (!isUniqueViolation(err)) throw err;
    }
  }
  throw new AppError("try_again", "Couldn't add this product. Please try again.", 409);
}

async function assertRoom(db: DbLike, storefrontId: string) {
  const count = await db.storefrontItem.count({ where: { storefrontId, isActive: true } });
  if (count >= MAX_STORE_ITEMS) {
    throw new AppError("store_full", `Your store can list up to ${MAX_STORE_ITEMS} products. Remove one to add another.`, 409);
  }
}

async function ownedItem(db: DbLike, storefrontId: string, itemId: string) {
  const item = await db.storefrontItem.findFirst({
    where: { id: itemId, storefrontId, isActive: true },
    select: { id: true, product: { select: pricingSelect } },
  });
  if (!item) throw new AppError("not_found", "This product isn't in your store", 404);
  return item;
}

/** Changes the reseller's profit on a product in their store. Orders already placed keep their prices. */
export async function updateStoreItemMargin(db: Db, storefrontId: string, itemId: string, raw: MarginInput) {
  const input = marginInputSchema.parse(raw);
  const item = await ownedItem(db, storefrontId, itemId);
  const { options, maxOrderKobo } = await pricingContext(db, item.product);
  const margin = validateMargin(input.marginType, input.margin, options, maxOrderKobo);
  return db.storefrontItem.update({
    where: { id: item.id },
    data: { marginType: margin.type, marginValue: margin.value },
    select: { id: true, code: true },
  });
}

/**
 * Takes a product off the store. The row is kept (inactive) because orders point at it and so the
 * share code comes back if the product is added again; its link shows "no longer available" meanwhile.
 */
export async function removeStoreItem(db: Db, storefrontId: string, itemId: string) {
  const { count } = await db.storefrontItem.updateMany({ where: { id: itemId, storefrontId, isActive: true }, data: { isActive: false } });
  if (count === 0) throw new AppError("not_found", "This product isn't in your store", 404);
}

/** Moves a product one place up or down in the store. Positions are renumbered 0…n−1. */
export async function moveStoreItem(db: Db, storefrontId: string, itemId: string, direction: "up" | "down") {
  await db.$transaction(async (tx) => {
    const items = await tx.storefrontItem.findMany({
      where: { storefrontId, isActive: true },
      orderBy: [{ position: "asc" }, { createdAt: "desc" }],
      select: { id: true },
    });
    const index = items.findIndex((i) => i.id === itemId);
    if (index === -1) throw new AppError("not_found", "This product isn't in your store", 404);
    const target = direction === "up" ? index - 1 : index + 1;
    if (target < 0 || target >= items.length) return;
    [items[index], items[target]] = [items[target]!, items[index]!];
    for (const [position, item] of items.entries()) {
      await tx.storefrontItem.update({ where: { id: item.id }, data: { position } });
    }
  });
}

export const storeSettingsSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Give your store a name")
      .max(60, "Keep the name under 60 characters")
      .refine((v) => !hasContactDetails(v), "Leave phone numbers, account numbers and links out of the name"),
    tagline: z
      .string()
      .trim()
      .max(120, "Keep it under 120 characters")
      .optional()
      .transform((v) => v || null),
    campusId: z.string().min(1, "Choose your campus").max(40),
    isPaused: z.boolean(),
    pauseMessage: z
      .string()
      .trim()
      .max(140, "Keep it under 140 characters")
      .optional()
      .transform((v) => v || null),
  })
  .strict();
export type StoreSettingsInput = z.input<typeof storeSettingsSchema>;

/** Name, tagline, campus and pause. The store link (slug) can't change: it's already been shared. */
export async function updateStoreSettings(db: Db, storefrontId: string, raw: StoreSettingsInput) {
  const input = storeSettingsSchema.parse(raw);
  const campus = await db.campus.findFirst({ where: { id: input.campusId, isActive: true }, select: { id: true } });
  if (!campus) throw new AppError("validation_failed", "Choose a campus from the list", 422, { fields: { campusId: "Choose a campus from the list" } });
  return db.storefront.update({
    where: { id: storefrontId },
    data: {
      name: input.name,
      tagline: input.tagline,
      campusId: campus.id,
      isPaused: input.isPaused,
      pauseMessage: input.isPaused ? input.pauseMessage : null,
    },
    select: { id: true, slug: true, isPaused: true },
  });
}
