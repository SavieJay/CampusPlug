import "server-only";
import { formatBps, koboToNairaInput } from "@/lib/money";
import type { DbLike } from "@/server/db";
import type { getProductForEdit } from "./products";

/** Pay-on-delivery terms shown next to the product form's switch. */
export async function podTerms(db: DbLike) {
  const c = await db.platformConfig.findUniqueOrThrow({
    where: { id: 1 },
    select: { podMaxOrderKobo: true, podTrustedMinOrders: true, platformFeeBps: true },
  });
  return { maxOrderKobo: c.podMaxOrderKobo, trustedMinOrders: c.podTrustedMinOrders, feePercent: formatBps(c.platformFeeBps) };
}

export function categoriesForForm(db: DbLike) {
  return db.category.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true } });
}

type EditableProduct = NonNullable<Awaited<ReturnType<typeof getProductForEdit>>>;

/** Server data → the product form's string fields. */
export function toFormValues(p: EditableProduct) {
  const hasOptions = p.variants.length > 1 || (p.variants[0] !== undefined && p.variants[0].label !== "Default");
  return {
    title: p.title,
    description: p.description,
    categoryId: p.categoryId,
    basePrice: koboToNairaInput(p.basePriceKobo),
    marginMin: p.marginMinKobo ? koboToNairaInput(p.marginMinKobo) : "",
    marginMax: koboToNairaInput(p.marginMaxKobo),
    allowPayOnDelivery: p.allowPayOnDelivery,
    hasOptions,
    variants: p.variants.map((v) => ({
      key: v.id,
      id: v.id,
      label: v.label,
      stock: String(v.stock),
      price: koboToNairaInput(v.priceOverrideKobo),
      isActive: v.isActive,
      hasOrders: v.hasOrders,
    })),
  };
}

export const PRODUCT_NOTICES: Record<string, { tone: "success" | "info" | "warning"; text: string }> = {
  published: { tone: "success", text: "Your product is live. Resellers can now add it to their stores." },
  in_review: {
    tone: "info",
    text: "Thanks! This listing may match our prohibited-items list, so we're checking it before it goes live. You'll be notified.",
  },
  draft_saved: { tone: "success", text: "Saved as a draft. Publish it when you're ready." },
  needs_photo: { tone: "warning", text: "Saved as a draft. Add at least one photo, then publish." },
  photo_failed: { tone: "warning", text: "Your product was saved, but a photo didn't upload. Add it again below, then publish." },
  saved: { tone: "success", text: "Changes saved." },
  paused: { tone: "info", text: "Paused. Resellers and buyers can't see it until you make it live again." },
  removed: { tone: "success", text: "Product deleted." },
};

export const STATUS_BADGE: Record<string, { label: string; tone: "brand" | "neutral" | "accent" }> = {
  ACTIVE: { label: "Live", tone: "brand" },
  DRAFT: { label: "Draft", tone: "neutral" },
  PAUSED: { label: "Paused", tone: "neutral" },
  PENDING_REVIEW: { label: "In review", tone: "accent" },
};
