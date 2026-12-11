/**
 * Trust badges (DECISIONS D62). Worked out from what's stored, never stored themselves, so they can't
 * go stale: a supplier who stops being verified loses "Verified" on the next page view.
 */
export type Badge = "verified_supplier" | "top_rated" | "verified_student";

/** Ratings needed before an average means anything, and the average that earns "Top rated". */
export const TOP_RATED_MIN_RATINGS = 5;
export const TOP_RATED_MIN_AVERAGE = 4.5;

export type RatingSummary = { average: number; count: number } | null;

/** The average to one decimal, or null when there are no ratings yet. */
export function ratingSummary(sum: number, count: number): RatingSummary {
  if (count <= 0) return null;
  return { average: Math.round((sum / count) * 10) / 10, count };
}

export function isTopRated(sum: number, count: number): boolean {
  return count >= TOP_RATED_MIN_RATINGS && sum / count >= TOP_RATED_MIN_AVERAGE;
}

/** Shown to resellers in the catalogue: is this a supplier to trust? */
export function supplierBadges(s: { kycStatus: string; ratingSum: number; ratingCount: number }): Badge[] {
  const out: Badge[] = [];
  if (s.kycStatus === "VERIFIED") out.push("verified_supplier");
  if (isTopRated(s.ratingSum, s.ratingCount)) out.push("top_rated");
  return out;
}

/** Shown to buyers on a store: the reseller is a checked student, and the store's buyers rate it well. */
export function storeBadges(s: { isVerifiedStudent: boolean; ratingSum: number; ratingCount: number }): Badge[] {
  const out: Badge[] = [];
  if (s.isVerifiedStudent) out.push("verified_student");
  if (isTopRated(s.ratingSum, s.ratingCount)) out.push("top_rated");
  return out;
}

export const BADGE_LABEL: Record<Badge, string> = {
  verified_supplier: "Verified supplier",
  top_rated: "Top rated",
  verified_student: "Verified student",
};
