import { readFile } from "node:fs/promises";
import { join, normalize, sep } from "node:path";
import type { DbLike } from "@/server/db";
import { unitSellingPriceKobo, type MarginSetting } from "@/server/money/pricing";
import { storageProvider, LocalStorage } from "@/server/providers/storage";

/**
 * Data for the public storefront and its product pages. Buyers see selling prices only: nothing
 * returned from here may contain the supplier's base price or the reseller's margin.
 */

/** A storefront item is for sale when the item, product and supplier are all live. */
const AVAILABLE_ITEM = { isActive: true, product: { status: "ACTIVE" as const, supplier: { isPaused: false } } };

function variantPrices(basePriceKobo: number, margin: MarginSetting, variants: { priceOverrideKobo: number | null; stock: number; isActive: boolean }[]) {
  const active = variants.filter((v) => v.isActive);
  const prices = active.map((v) => unitSellingPriceKobo(v.priceOverrideKobo ?? basePriceKobo, margin));
  const fallback = unitSellingPriceKobo(basePriceKobo, margin);
  return {
    minPriceKobo: prices.length ? Math.min(...prices) : fallback,
    maxPriceKobo: prices.length ? Math.max(...prices) : fallback,
    soldOut: !active.some((v) => v.stock > 0),
  };
}

export function priceLabel(p: { minPriceKobo: number; maxPriceKobo: number }, format: (k: number) => string) {
  return p.minPriceKobo === p.maxPriceKobo ? format(p.minPriceKobo) : `From ${format(p.minPriceKobo)}`;
}

export async function publicStorefront(db: DbLike, slug: string) {
  const store = await db.storefront.findUnique({
    where: { slug },
    select: {
      slug: true,
      name: true,
      tagline: true,
      isPaused: true,
      pauseMessage: true,
      campus: { select: { shortName: true } },
      reseller: { select: { user: { select: { status: true } } } },
      items: {
        where: AVAILABLE_ITEM,
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: {
          code: true,
          marginType: true,
          marginValue: true,
          product: {
            select: {
              title: true,
              basePriceKobo: true,
              images: { take: 1, orderBy: { position: "asc" }, select: { url: true, thumbUrl: true, alt: true } },
              variants: { select: { priceOverrideKobo: true, stock: true, isActive: true } },
            },
          },
        },
      },
    },
  });
  if (!store || store.reseller.user.status !== "ACTIVE") return null;
  return {
    slug: store.slug,
    name: store.name,
    tagline: store.tagline,
    isPaused: store.isPaused,
    pauseMessage: store.pauseMessage,
    campus: store.campus?.shortName ?? null,
    items: store.items.map((i) => {
      const prices = variantPrices(i.product.basePriceKobo, { type: i.marginType, value: i.marginValue }, i.product.variants);
      return {
        code: i.code,
        title: i.product.title,
        image: i.product.images[0] ? { url: i.product.images[0].thumbUrl ?? i.product.images[0].url, alt: i.product.images[0].alt } : null,
        priceKobo: prices.minPriceKobo,
        ...prices,
      };
    }),
  };
}

/**
 * One shared product: /s/<slug>/p/<code>. `item` is null when the link exists but the product is no
 * longer for sale (removed, paused, or taken out of the store), so the page can say so instead of 404.
 */
export async function publicStoreItem(db: DbLike, slug: string, code: string) {
  const row = await db.storefrontItem.findFirst({
    where: { code, storefront: { slug } },
    select: {
      code: true,
      isActive: true,
      marginType: true,
      marginValue: true,
      updatedAt: true,
      storefront: {
        select: {
          slug: true,
          name: true,
          isPaused: true,
          pauseMessage: true,
          campus: { select: { shortName: true } },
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
          updatedAt: true,
          supplier: {
            select: {
              isPaused: true,
              campus: { select: { shortName: true } },
              deliveryRates: {
                where: { isActive: true },
                orderBy: { feeKobo: "asc" },
                select: { method: true, feeKobo: true, note: true, campus: { select: { shortName: true } } },
              },
            },
          },
          images: { orderBy: { position: "asc" }, select: { url: true, thumbUrl: true, alt: true, width: true, height: true, storageKey: true } },
          variants: { orderBy: { position: "asc" }, select: { id: true, label: true, priceOverrideKobo: true, stock: true, isActive: true } },
        },
      },
    },
  });
  if (!row || row.storefront.reseller.user.status !== "ACTIVE") return null;
  const store = {
    slug: row.storefront.slug,
    name: row.storefront.name,
    isPaused: row.storefront.isPaused,
    pauseMessage: row.storefront.pauseMessage,
    campus: row.storefront.campus?.shortName ?? null,
  };
  const p = row.product;
  const available = row.isActive && p.status === "ACTIVE" && !p.supplier.isPaused;
  if (!available) return { store, item: null };

  const margin: MarginSetting = { type: row.marginType, value: row.marginValue };
  const prices = variantPrices(p.basePriceKobo, margin, p.variants);
  const activeVariants = p.variants.filter((v) => v.isActive);
  return {
    store,
    item: {
      code: row.code,
      title: p.title,
      description: p.description,
      images: p.images,
      ...prices,
      // Products without sizes or colours have one "Default" option, which isn't shown as a choice.
      options:
        activeVariants.length === 1 && activeVariants[0]!.label === "Default"
          ? []
          : activeVariants.map((v) => ({
              id: v.id,
              label: v.label,
              priceKobo: unitSellingPriceKobo(v.priceOverrideKobo ?? p.basePriceKobo, margin),
              inStock: v.stock > 0,
            })),
      allowPayOnDelivery: p.allowPayOnDelivery,
      supplierCampus: p.supplier.campus?.shortName ?? null,
      delivery: p.supplier.deliveryRates.map((r) => ({ method: r.method, feeKobo: r.feeKobo, note: r.note, campus: r.campus.shortName })),
      /** Changes whenever anything shown on the share card changes. */
      version: `${row.updatedAt.getTime()}-${p.updatedAt.getTime()}`,
    },
  };
}

/** Bytes of a product photo, wherever it's stored (uploads, S3, or the demo images in public/). */
export async function readProductImageBytes(image: { storageKey: string; url: string }): Promise<Uint8Array | null> {
  try {
    if (image.storageKey.startsWith("products/")) {
      const storage = storageProvider();
      if (storage instanceof LocalStorage) return await storage.read(image.storageKey);
      const res = await fetch(storage.publicUrl(image.storageKey), { signal: AbortSignal.timeout(5000) });
      return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
    }
    if (image.url.startsWith("/")) {
      const root = join(process.cwd(), "public");
      const path = normalize(join(root, image.url));
      if (!path.startsWith(root + sep)) return null;
      return await readFile(path);
    }
    const res = await fetch(image.url, { signal: AbortSignal.timeout(5000) });
    return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
  } catch {
    return null;
  }
}
