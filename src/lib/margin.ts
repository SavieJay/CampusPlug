import { applyBps, koboToNairaInput, parseNairaInput, type Kobo } from "@/lib/money";
import { unitMarginKobo, type MarginSetting } from "@/server/money/pricing";

/**
 * Reseller profit ("margin") as typed in the calculator: a naira amount per item, or a percentage of
 * the supplier's price. Shared by the browser (live calculator) and the server (saving), so both show
 * the same numbers. Any amount from ₦0 / 0% up is allowed (DECISIONS D32).
 */

export type MarginMode = "FIXED" | "PERCENT";

export type MarginParse = { ok: true; setting: MarginSetting } | { ok: false; error: string };

export function parseMarginInput(mode: MarginMode, raw: string): MarginParse {
  const value = raw.trim();
  if (mode === "FIXED") {
    const kobo = parseNairaInput(value === "" ? "" : value);
    if (kobo === null) return { ok: false, error: "Enter your profit in naira, e.g. 300" };
    return { ok: true, setting: { type: "FIXED", value: kobo } };
  }
  const m = /^(\d{1,6})(?:\.(\d{1,2}))?%?$/.exec(value);
  if (!m) return { ok: false, error: "Enter a percentage, e.g. 20" };
  const bps = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return { ok: true, setting: { type: "PERCENT", value: bps } };
}

/** A saved setting back into the calculator's fields. */
export function marginToInput(setting: MarginSetting): { mode: MarginMode; value: string } {
  if (setting.type === "FIXED") return { mode: "FIXED", value: koboToNairaInput(setting.value) };
  const whole = Math.floor(setting.value / 100);
  const frac = setting.value % 100;
  return { mode: "PERCENT", value: frac ? `${whole}.${frac.toString().padStart(2, "0").replace(/0$/, "")}` : String(whole) };
}

export type ProfitBreakdown = {
  /** What the buyer pays per item (before delivery). */
  sellingKobo: Kobo;
  marginKobo: Kobo;
  /** CampusPlug's cut of the margin. */
  feeKobo: Kobo;
  /** What the reseller keeps per item. */
  keepKobo: Kobo;
};

/** Per-item numbers for one supplier price. Matches the checkout fee split for a single item. */
export function profitBreakdown(unitBaseKobo: Kobo, setting: MarginSetting, platformFeeBps: number): ProfitBreakdown {
  const marginKobo = unitMarginKobo(unitBaseKobo, setting);
  const feeKobo = applyBps(marginKobo, platformFeeBps);
  return { sellingKobo: unitBaseKobo + marginKobo, marginKobo, feeKobo, keepKobo: marginKobo - feeKobo };
}
