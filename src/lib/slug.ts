/** Lowercase, ASCII, hyphen-separated slug. "Ada's Snacks & Drinks!" → "adas-snacks-drinks". */
export function slugify(input: string, maxLength = 40): string {
  return input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
}

/** Storefront slugs appear in share links: /s/<slug>. 3–30 chars, letters, digits and single hyphens. */
export const STORE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){2,29}$/;

const RESERVED = new Set([
  "admin", "api", "app", "campusplug", "dashboard", "help", "login", "logout", "new", "offline",
  "onboarding", "privacy", "reseller", "s", "settings", "store", "stores", "supplier", "support", "terms",
]);

export type StoreSlugCheck = { ok: true; slug: string } | { ok: false; reason: "format" | "reserved" };

export function checkStoreSlug(raw: string): StoreSlugCheck {
  const slug = raw.trim().toLowerCase();
  if (!STORE_SLUG_PATTERN.test(slug)) return { ok: false, reason: "format" };
  if (RESERVED.has(slug)) return { ok: false, reason: "reserved" };
  return { ok: true, slug };
}
