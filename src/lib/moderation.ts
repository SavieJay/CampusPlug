/**
 * First-line screening of listings against the prohibited-items list (src/lib/legal.ts). A match does
 * not block the supplier: the listing goes to admin review (PENDING_REVIEW) instead of going live.
 * Admins decide; this only catches obvious cases. Terms are matched as whole words, case-insensitive.
 */

const FLAGGED_TERMS: { reason: "DRUGS" | "WEAPONS" | "COUNTERFEIT" | "EXAM_MATERIALS"; terms: string[] }[] = [
  // Kept specific on purpose: "gun" would flag glue guns, "expo" Expo markers, "arizona" the iced tea.
  { reason: "DRUGS", terms: ["codeine", "tramadol", "tapentadol", "rohypnol", "cannabis", "marijuana", "weed", "skunk", "colos", "cocaine", "mdma"] },
  { reason: "WEAPONS", terms: ["pistol", "revolver", "firearm", "ammo", "ammunition", "teargas", "pepper spray", "jack knife for defence"] },
  { reason: "COUNTERFEIT", terms: ["replica", "first copy", "1st copy", "master copy", "mirror copy", "fake designer", "clone phone"] },
  { reason: "EXAM_MATERIALS", terms: ["exam expo", "waec expo", "neco expo", "jamb expo", "expo answers", "leaked questions", "leaked exam", "exam answers", "sorted answers"] },
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PATTERNS = FLAGGED_TERMS.map(({ reason, terms }) => ({
  reason,
  regex: new RegExp(`(?<![a-z0-9])(?:${terms.map((t) => escape(t).replace(/ /g, "\\s+")).join("|")})(?![a-z0-9])`, "i"),
}));

export type ScreeningResult = { flagged: false } | { flagged: true; reasons: string[]; matches: string[] };

export function screenListing(...texts: (string | null | undefined)[]): ScreeningResult {
  const text = texts.filter(Boolean).join("\n");
  const reasons: string[] = [];
  const matches: string[] = [];
  for (const { reason, regex } of PATTERNS) {
    const m = text.match(regex);
    if (m) {
      reasons.push(reason);
      matches.push(m[0].toLowerCase());
    }
  }
  return reasons.length ? { flagged: true, reasons, matches } : { flagged: false };
}
