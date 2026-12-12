/**
 * Ranking for the reseller catalogue (DECISIONS D22, D33). Pure functions, so the rules are unit-tested
 * without a database.
 *
 * Boosted products are shown first on each catalogue page, labelled "Promoted", in up to
 * `boostSlotsPerPage` slots. The caller passes only boosted products that already match the page's
 * filters, search, stock and moderation rules, so a boost changes the order of results, never which
 * products qualify.
 */

/** Promoted slots move along once an hour, so the first page isn't always led by the same products. */
export const ROTATION_WINDOW_MS = 60 * 60 * 1000;

export function rotationSeed(now: Date): number {
  return Math.floor(now.getTime() / ROTATION_WINDOW_MS);
}

/**
 * Picks the promoted products for one page. When more products qualify than there are slots, pages take
 * turns: each page continues where the previous one stopped, and the starting point moves every hour,
 * so every boosted product gets shown. When fewer qualify, all of them are shown, in rotating order.
 */
export function pickPromoted<T extends { id: string }>(candidates: readonly T[], opts: { slots: number; page: number; seed: number }): T[] {
  const slots = Math.max(0, Math.floor(opts.slots));
  const unique = [...new Map(candidates.map((c) => [c.id, c])).values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const n = unique.length;
  if (slots === 0 || n === 0) return [];
  const page = Math.max(1, Math.floor(opts.page));
  const start = (((opts.seed + (page - 1) * slots) % n) + n) % n;
  return Array.from({ length: Math.min(slots, n) }, (_, i) => unique[(start + i) % n]!);
}

export type Ranked<T> = T & { promoted: boolean };

/** Promoted products first, then the page's own results without repeating them. */
export function mergeCataloguePage<T extends { id: string }>(promoted: readonly T[], organic: readonly T[]): Ranked<T>[] {
  const promotedIds = new Set(promoted.map((p) => p.id));
  return [
    ...promoted.map((p) => ({ ...p, promoted: true })),
    ...organic.filter((p) => !promotedIds.has(p.id)).map((p) => ({ ...p, promoted: false })),
  ];
}
