import { applyBps, koboToNairaInput, parseNairaInput, type Bps, type Kobo } from "./money";
import { checkResellerMargin, unitMarginKobo, unitTakeHomeKobo, type MarginSetting } from "./pricing";

/**
 * The reseller's margin calculator (DECISIONS D32, D34). Framework-free: the browser uses it for the
 * live preview and the server uses it to validate what gets saved, so both always agree.
 */

export type MarginType = MarginSetting["type"];

/** 100,000%. Far past anything sensible; the platform's maximum order total is the limit that matters. */
const MAX_PERCENT_BPS = 10_000_000;

/** "15" → 1500 bps, "12.5" → 1250, "7.25%" → 725. Up to 2 decimals. Null if it isn't a percentage. */
export function parsePercentInput(input: string): Bps | null {
  if (typeof input !== "string") return null;
  const cleaned = input.trim().replace(/\s*%$/, "").replace(/,/g, "");
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  const bps = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return bps <= MAX_PERCENT_BPS ? bps : null;
}

/** 1500 → "15", 1250 → "12.5", 725 → "7.25". */
export function bpsToPercentInput(bps: Bps): string {
  if (!Number.isSafeInteger(bps) || bps < 0) throw new Error(`invalid bps: ${bps}`);
  const whole = Math.floor(bps / 100);
  const frac = bps % 100;
  if (frac === 0) return String(whole);
  return `${whole}.${frac.toString().padStart(2, "0").replace(/0$/, "")}`;
}

/** What the reseller typed → a margin setting. Naira for FIXED, percent for PERCENT. */
export function parseMarginInput(type: MarginType, input: string): MarginSetting | null {
  const value = type === "FIXED" ? parseNairaInput(input) : parsePercentInput(input);
  return value === null ? null : { type, value };
}

/** A saved margin → the text shown in the calculator's input. */
export function marginToInput(margin: MarginSetting): string {
  return margin.type === "FIXED" ? koboToNairaInput(margin.value) : bpsToPercentInput(margin.value);
}

export type QuoteOption = { label: string; baseKobo: Kobo };
export type QuoteRow = QuoteOption & {
  marginKobo: Kobo;
  /** What the buyer pays for one (before the supplier's delivery fee). */
  sellingKobo: Kobo;
  /** CampusPlug's cut of the margin. */
  feeKobo: Kobo;
  /** What the reseller keeps. */
  takeHomeKobo: Kobo;
};
export type MarginQuote =
  | { ok: true; rows: QuoteRow[] }
  | { ok: false; reason: "over_max_order"; rows: QuoteRow[]; option: string; sellingKobo: Kobo; maxOrderKobo: Kobo };

/**
 * Prices every option of a product with one margin. FIXED adds the same profit to every option;
 * PERCENT is a share of each option's own price. Fails if any option's selling price would pass the
 * platform's maximum order total, the only limit on reseller profit (D32).
 */
export function quoteMargin(input: { options: QuoteOption[]; margin: MarginSetting; platformFeeBps: Bps; maxOrderKobo: Kobo }): MarginQuote {
  const rows = input.options.map((o) => {
    const marginKobo = unitMarginKobo(o.baseKobo, input.margin);
    const takeHomeKobo = unitTakeHomeKobo(marginKobo, input.platformFeeBps);
    return { ...o, marginKobo, sellingKobo: o.baseKobo + marginKobo, feeKobo: marginKobo - takeHomeKobo, takeHomeKobo };
  });
  for (const row of rows) {
    if (!checkResellerMargin(row.baseKobo, row.marginKobo, input.maxOrderKobo).ok) {
      return { ok: false, reason: "over_max_order", rows, option: row.label, sellingKobo: row.sellingKobo, maxOrderKobo: input.maxOrderKobo };
    }
  }
  return { ok: true, rows };
}

/** Default profit suggested to resellers: about 15%, rounded so the selling price is a round number. */
export const SUGGESTED_PROFIT_BPS = 1_500;
/** Selling prices are rounded up to the next ₦50. */
export const ROUND_PRICE_TO_KOBO = 5_000;

/**
 * A fixed profit that lifts the price by about `bps` and lands the selling price on a round ₦50, e.g. a
 * ₦1,500 item at 15% → ₦1,725 → sells at ₦1,750, profit ₦250. Never less than ₦50.
 */
export function suggestedProfitKobo(baseKobo: Kobo, bps: number = SUGGESTED_PROFIT_BPS): Kobo {
  const whole = Math.floor(bps / 10_000);
  const raw = baseKobo + baseKobo * whole + applyBps(baseKobo, bps % 10_000);
  const target = Math.max(raw, baseKobo + ROUND_PRICE_TO_KOBO);
  return Math.ceil(target / ROUND_PRICE_TO_KOBO) * ROUND_PRICE_TO_KOBO - baseKobo;
}
