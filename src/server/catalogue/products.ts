import { randomBytes } from "node:crypto";
import { z } from "zod";
import { parseNairaInput, type Kobo } from "@/lib/money";
import { screenListing } from "@/lib/moderation";
import { slugify } from "@/lib/slug";
import { AppError } from "@/server/errors";
import type { Db, DbLike } from "@/server/db";
import { IMAGE_RULES, processProductImage } from "@/server/images/process";
import type { StorageProvider } from "@/server/providers/storage";

/**
 * Supplier product management. Every function takes the supplier's id from the session (never from the
 * request) and only touches that supplier's products; another supplier's product id gets a 404, so ids
 * can't be probed.
 */

export const PRODUCT_LIMITS = {
  minPriceKobo: 5_000, // ₦50
  maxPriceKobo: 50_000_000, // ₦500,000, the platform's maximum order
  maxMarginKobo: 50_000_000,
  maxVariants: 20,
  maxStock: 100_000,
} as const;

function nairaIssue(ctx: z.RefinementCtx, message: string) {
  ctx.addIssue({ code: "custom", message });
  return z.NEVER;
}

const requiredNaira = (what: string, min: Kobo, max: Kobo) =>
  z
    .string({ error: `Enter ${what}` })
    .trim()
    .max(20)
    .transform((v, ctx): Kobo => {
      if (v === "") return nairaIssue(ctx, `Enter ${what}`);
      const kobo = parseNairaInput(v);
      if (kobo === null) return nairaIssue(ctx, "Enter an amount in naira, e.g. 1500");
      if (kobo < min) return nairaIssue(ctx, `Must be at least ₦${(min / 100).toLocaleString("en-NG")}`);
      if (kobo > max) return nairaIssue(ctx, `Must be at most ₦${(max / 100).toLocaleString("en-NG")}`);
      return kobo;
    });

const optionalNaira = (min: Kobo, max: Kobo) =>
  z
    .string()
    .trim()
    .max(20)
    .optional()
    .transform((v, ctx): Kobo | null => {
      if (v === undefined || v === "") return null;
      const kobo = parseNairaInput(v);
      if (kobo === null) return nairaIssue(ctx, "Enter an amount in naira, e.g. 1500");
      if (kobo < min) return nairaIssue(ctx, `Must be at least ₦${(min / 100).toLocaleString("en-NG")}`);
      if (kobo > max) return nairaIssue(ctx, `Must be at most ₦${(max / 100).toLocaleString("en-NG")}`);
      return kobo;
    });

const variantSchema = z.object({
  id: z.string().max(40).optional(),
  label: z.string().trim().min(1, "Name this option, e.g. Large or Black").max(40),
  size: z.string().trim().max(20).optional(),
  colour: z.string().trim().max(20).optional(),
  stock: z
    .number({ error: "Enter how many you have" })
    .int("Whole numbers only")
    .min(0, "Stock can't be negative")
    .max(PRODUCT_LIMITS.maxStock, "That's more than we allow for one option"),
  price: optionalNaira(PRODUCT_LIMITS.minPriceKobo, PRODUCT_LIMITS.maxPriceKobo),
  isActive: z.boolean().default(true),
});

export const productInputSchema = z
  .object({
    title: z.string().trim().min(3, "Give your product a name").max(80, "Keep the name under 80 characters"),
    description: z.string().trim().min(10, "Describe it in a sentence or two").max(1500),
    categoryId: z.string().min(1, "Choose a category").max(40),
    basePrice: requiredNaira("your price", PRODUCT_LIMITS.minPriceKobo, PRODUCT_LIMITS.maxPriceKobo),
    marginMin: optionalNaira(0, PRODUCT_LIMITS.maxMarginKobo),
    marginMax: optionalNaira(0, PRODUCT_LIMITS.maxMarginKobo),
    allowPayOnDelivery: z.boolean().default(false),
    variants: z.array(variantSchema).min(1, "Add at least one option").max(PRODUCT_LIMITS.maxVariants, "Up to 20 options"),
  })
  .superRefine((v, ctx) => {
    const min = v.marginMin ?? 0;
    if (v.marginMax !== null && v.marginMax < min) {
      ctx.addIssue({ code: "custom", path: ["marginMax"], message: "Must be at least the minimum profit" });
    }
    const seen = new Map<string, number>();
    v.variants.forEach((variant, i) => {
      const key = variant.label.toLowerCase();
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["variants", i, "label"], message: "Two options have the same name" });
      seen.set(key, i);
    });
    if (v.variants.length > 0 && !v.variants.some((variant) => variant.isActive)) {
      ctx.addIssue({ code: "custom", path: ["variants"], message: "At least one option must be available" });
    }
  });

export type ProductInput = z.input<typeof productInputSchema>;
type ParsedProduct = z.output<typeof productInputSchema>;

export type SupplierContext = { id: string; campusId: string };

/** The signed-in user's supplier profile, or a 403 if they don't have one set up. */
export async function supplierForUser(db: DbLike, userId: string): Promise<SupplierContext & { businessName: string; isPaused: boolean }> {
  const profile = await db.supplierProfile.findUnique({
    where: { userId },
    select: { id: true, campusId: true, businessName: true, isPaused: true },
  });
  if (!profile?.campusId) throw new AppError("no_supplier_profile", "Set up your supplier account first", 403);
  return { ...profile, campusId: profile.campusId };
}

async function ownedProduct(db: DbLike, supplierId: string, productId: string) {
  const product = await db.product.findFirst({
    where: { id: productId, supplierId, status: { not: "REMOVED" } },
    select: { id: true, title: true, description: true, status: true, supplierId: true },
  });
  if (!product) throw new AppError("not_found", "Product not found", 404);
  return product;
}

async function assertCategory(db: DbLike, categoryId: string) {
  const category = await db.category.findUnique({ where: { id: categoryId }, select: { id: true } });
  if (!category) throw new AppError("validation_failed", "Choose a category", 422, { fields: { categoryId: "Choose a category" } });
}

async function uniqueProductSlug(db: DbLike, supplierId: string, title: string, excludeId?: string) {
  const base = slugify(title).slice(0, 60) || "product";
  for (let i = 0; i < 6; i++) {
    const candidate = i === 0 ? base : `${base}-${randomBytes(2).toString("hex")}`;
    const clash = await db.product.findFirst({
      where: { supplierId, slug: candidate, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { id: true },
    });
    if (!clash) return candidate;
  }
  throw new AppError("slug_unavailable", "Try a slightly different product name");
}

function variantData(v: ParsedProduct["variants"][number], position: number) {
  const options: Record<string, string> = {};
  if (v.size) options.size = v.size;
  if (v.colour) options.colour = v.colour;
  return { label: v.label, options, stock: v.stock, priceOverrideKobo: v.price, isActive: v.isActive, position };
}

/** Creates the product as a DRAFT. Photos are added next, then it's published. */
export async function createProduct(db: Db, supplier: SupplierContext, raw: ProductInput) {
  const input = productInputSchema.parse(raw);
  await assertCategory(db, input.categoryId);
  const slug = await uniqueProductSlug(db, supplier.id, input.title);
  return db.product.create({
    data: {
      supplierId: supplier.id,
      campusId: supplier.campusId,
      categoryId: input.categoryId,
      title: input.title,
      slug,
      description: input.description,
      basePriceKobo: input.basePrice,
      marginMinKobo: input.marginMin ?? 0,
      marginMaxKobo: input.marginMax,
      allowPayOnDelivery: input.allowPayOnDelivery,
      status: "DRAFT",
      variants: { create: input.variants.map((v, i) => variantData(v, i)) },
    },
    select: { id: true, status: true, slug: true },
  });
}

/**
 * Saves edits. Options that buyers have already ordered can't be deleted (orders point at them), so
 * removing one hides it instead. A live listing whose new text matches the prohibited-items screen
 * goes back to review.
 */
export async function updateProduct(db: Db, supplierId: string, productId: string, raw: ProductInput, actorUserId: string) {
  const input = productInputSchema.parse(raw);
  const product = await ownedProduct(db, supplierId, productId);
  await assertCategory(db, input.categoryId);

  return db.$transaction(async (tx) => {
    const existing = await tx.productVariant.findMany({
      where: { productId },
      select: { id: true, _count: { select: { orderItems: true } } },
    });
    const existingIds = new Set(existing.map((v) => v.id));
    for (const v of input.variants) {
      if (v.id && !existingIds.has(v.id)) throw new AppError("not_found", "One of the options no longer exists. Reload and try again.", 409);
    }

    const keptIds = new Set(input.variants.map((v) => v.id).filter(Boolean));
    for (const v of existing) {
      if (keptIds.has(v.id)) continue;
      if (v._count.orderItems > 0) await tx.productVariant.update({ where: { id: v.id }, data: { isActive: false } });
      else await tx.productVariant.delete({ where: { id: v.id } });
    }
    for (const [i, v] of input.variants.entries()) {
      const data = variantData(v, i);
      if (v.id) await tx.productVariant.update({ where: { id: v.id }, data });
      else await tx.productVariant.create({ data: { ...data, productId } });
    }

    let status = product.status;
    const screening = screenListing(input.title, input.description);
    if (screening.flagged && (status === "ACTIVE" || status === "PAUSED")) {
      status = "PENDING_REVIEW";
      await tx.auditLog.create({
        data: { actorUserId, action: "product.flagged", entityType: "Product", entityId: productId, meta: { reasons: screening.reasons, matches: screening.matches } },
      });
    }

    const slug = input.title === product.title ? undefined : await uniqueProductSlug(tx, supplierId, input.title, productId);
    return tx.product.update({
      where: { id: productId },
      data: {
        title: input.title,
        ...(slug ? { slug } : {}),
        description: input.description,
        categoryId: input.categoryId,
        basePriceKobo: input.basePrice,
        marginMinKobo: input.marginMin ?? 0,
        marginMaxKobo: input.marginMax,
        allowPayOnDelivery: input.allowPayOnDelivery,
        status,
      },
      select: { id: true, status: true },
    });
  });
}

export type StatusAction = "publish" | "pause" | "remove";

/**
 * publish: DRAFT or PAUSED → ACTIVE (or PENDING_REVIEW if the screen flags it); needs a photo and an
 * available option. pause: ACTIVE → PAUSED. remove: hides the product for good (kept for order history).
 */
export async function setProductStatus(db: Db, supplierId: string, productId: string, action: StatusAction, actorUserId: string) {
  const product = await ownedProduct(db, supplierId, productId);

  if (action === "remove") {
    await db.$transaction([
      db.product.update({ where: { id: productId }, data: { status: "REMOVED" } }),
      db.productBoost.updateMany({ where: { productId, status: { in: ["ACTIVE", "PENDING_PAYMENT"] } }, data: { status: "CANCELLED" } }),
      db.auditLog.create({ data: { actorUserId, action: "product.removed", entityType: "Product", entityId: productId } }),
    ]);
    return { status: "REMOVED" as const };
  }

  if (action === "pause") {
    if (product.status !== "ACTIVE") throw new AppError("invalid_status", "Only live products can be paused", 409);
    await db.product.update({ where: { id: productId }, data: { status: "PAUSED" } });
    return { status: "PAUSED" as const };
  }

  if (product.status === "ACTIVE") return { status: "ACTIVE" as const };
  if (product.status === "PENDING_REVIEW") {
    throw new AppError("in_review", "We're reviewing this listing. You'll be notified when it's approved.", 409);
  }
  const [images, activeVariants] = await Promise.all([
    db.productImage.count({ where: { productId } }),
    db.productVariant.count({ where: { productId, isActive: true } }),
  ]);
  if (images === 0) throw new AppError("needs_photo", "Add at least one photo before publishing", 422);
  if (activeVariants === 0) throw new AppError("needs_variant", "Make at least one option available before publishing", 422);

  const screening = screenListing(product.title, product.description);
  if (screening.flagged) {
    await db.$transaction([
      db.product.update({ where: { id: productId }, data: { status: "PENDING_REVIEW" } }),
      db.auditLog.create({
        data: { actorUserId, action: "product.flagged", entityType: "Product", entityId: productId, meta: { reasons: screening.reasons, matches: screening.matches } },
      }),
    ]);
    return { status: "PENDING_REVIEW" as const };
  }
  await db.product.update({ where: { id: productId }, data: { status: "ACTIVE" } });
  return { status: "ACTIVE" as const };
}

// ───────────────────────────── Photos ─────────────────────────────

function newImageKey(productId: string) {
  const id = randomBytes(8).toString("hex");
  return { main: `products/${productId}/${id}.webp`, thumb: `products/${productId}/${id}-thumb.webp` };
}

/** Keys the app uploaded itself; seed images under public/ are never deleted. */
const isStoredKey = (key: string | null | undefined): key is string => !!key && key.startsWith("products/");

export async function addProductImage(db: Db, storage: StorageProvider, supplierId: string, productId: string, bytes: Uint8Array) {
  const product = await ownedProduct(db, supplierId, productId);
  const count = await db.productImage.count({ where: { productId } });
  if (count >= IMAGE_RULES.maxImagesPerProduct) {
    throw new AppError("too_many_images", `Up to ${IMAGE_RULES.maxImagesPerProduct} photos per product`, 422);
  }

  const processed = await processProductImage(bytes);
  const keys = newImageKey(productId);
  await storage.put(keys.main, processed.main.data, "image/webp");
  try {
    await storage.put(keys.thumb, processed.thumb.data, "image/webp");
    const last = await db.productImage.findFirst({ where: { productId }, orderBy: { position: "desc" }, select: { position: true } });
    return await db.productImage.create({
      data: {
        productId,
        storageKey: keys.main,
        url: storage.publicUrl(keys.main),
        thumbStorageKey: keys.thumb,
        thumbUrl: storage.publicUrl(keys.thumb),
        width: processed.main.width,
        height: processed.main.height,
        bytes: processed.main.bytes,
        position: (last?.position ?? -1) + 1,
        alt: product.title,
      },
      select: { id: true, url: true, thumbUrl: true, width: true, height: true, bytes: true, position: true },
    });
  } catch (err) {
    await Promise.allSettled([storage.delete(keys.main), storage.delete(keys.thumb)]);
    throw err;
  }
}

export async function removeProductImage(db: Db, storage: StorageProvider, supplierId: string, productId: string, imageId: string) {
  const product = await ownedProduct(db, supplierId, productId);
  const images = await db.productImage.findMany({ where: { productId }, orderBy: { position: "asc" } });
  const image = images.find((i) => i.id === imageId);
  if (!image) throw new AppError("not_found", "Photo not found", 404);
  if (images.length === 1 && product.status !== "DRAFT") {
    throw new AppError("last_image", "A listed product needs a photo. Add another photo before removing this one.", 409);
  }
  const rest = images.filter((i) => i.id !== imageId);
  await db.$transaction([
    db.productImage.delete({ where: { id: imageId } }),
    ...rest.map((img, position) => db.productImage.update({ where: { id: img.id }, data: { position } })),
  ]);
  const keys = [image.storageKey, image.thumbStorageKey].filter(isStoredKey);
  await Promise.allSettled(keys.map((k) => storage.delete(k)));
}

/** Sets the photo order; the first photo is the cover shown in lists and share cards. */
export async function reorderProductImages(db: Db, supplierId: string, productId: string, orderedIds: string[]) {
  await ownedProduct(db, supplierId, productId);
  const images = await db.productImage.findMany({ where: { productId }, select: { id: true } });
  const current = new Set(images.map((i) => i.id));
  if (orderedIds.length !== current.size || new Set(orderedIds).size !== orderedIds.length || !orderedIds.every((id) => current.has(id))) {
    throw new AppError("stale_photos", "Your photos changed. Reload and try again.", 409);
  }
  await db.$transaction(orderedIds.map((id, position) => db.productImage.update({ where: { id }, data: { position } })));
}

// ───────────────────────────── Reads ─────────────────────────────

export async function listSupplierProducts(db: DbLike, supplierId: string) {
  const products = await db.product.findMany({
    where: { supplierId, status: { not: "REMOVED" } },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      title: true,
      status: true,
      basePriceKobo: true,
      allowPayOnDelivery: true,
      images: { take: 1, orderBy: { position: "asc" }, select: { url: true, thumbUrl: true } },
      variants: { where: { isActive: true }, select: { stock: true } },
    },
  });
  return products.map(({ variants, images, ...p }) => ({
    ...p,
    image: images[0] ? { url: images[0].thumbUrl ?? images[0].url } : null,
    totalStock: variants.reduce((sum, v) => sum + v.stock, 0),
  }));
}

export async function getProductForEdit(db: DbLike, supplierId: string, productId: string) {
  const product = await db.product.findFirst({
    where: { id: productId, supplierId, status: { not: "REMOVED" } },
    select: {
      id: true,
      title: true,
      description: true,
      categoryId: true,
      status: true,
      basePriceKobo: true,
      marginMinKobo: true,
      marginMaxKobo: true,
      allowPayOnDelivery: true,
      updatedAt: true,
      variants: {
        orderBy: { position: "asc" },
        select: { id: true, label: true, options: true, stock: true, priceOverrideKobo: true, isActive: true, _count: { select: { orderItems: true } } },
      },
      images: { orderBy: { position: "asc" }, select: { id: true, url: true, thumbUrl: true, width: true, height: true } },
    },
  });
  if (!product) return null;
  return {
    ...product,
    variants: product.variants.map(({ _count, options, ...v }) => {
      const o = (options ?? {}) as Record<string, unknown>;
      return {
        ...v,
        size: typeof o.size === "string" ? o.size : "",
        colour: typeof o.colour === "string" ? o.colour : "",
        hasOrders: _count.orderItems > 0,
      };
    }),
  };
}
