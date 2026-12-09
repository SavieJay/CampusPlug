/**
 * Money is always an integer number of kobo (₦1 = 100 kobo). Never use floats for amounts.
 * Rates are integer basis points (1% = 100 bps).
 *
 * Every helper validates its inputs, so a float or unsafe integer fails loudly instead of
 * silently producing a wrong total.
 */

export type Kobo = number;
export type Bps = number;

export const KOBO_PER_NAIRA = 100;
export const BPS_PER_UNIT = 10_000;
/** Largest amount a Postgres `integer` column can hold. */
export const MAX_DB_KOBO = 2_147_483_647;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

export function assertKobo(value: unknown, label = "amount"): asserts value is Kobo {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new MoneyError(`${label} must be an integer number of kobo, got ${String(value)}`);
  }
}

export function assertNonNegativeKobo(value: unknown, label = "amount"): asserts value is Kobo {
  assertKobo(value, label);
  if (value < 0) throw new MoneyError(`${label} must not be negative, got ${value}`);
}

export function assertBps(value: unknown, label = "rate"): asserts value is Bps {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > BPS_PER_UNIT) {
    throw new MoneyError(`${label} must be an integer between 0 and 10000 bps, got ${String(value)}`);
  }
}

export function sumKobo(...amounts: Kobo[]): Kobo {
  let total = 0;
  for (const a of amounts) {
    assertKobo(a);
    total += a;
  }
  assertKobo(total, "sum");
  return total;
}

export function multiplyKobo(amount: Kobo, quantity: number): Kobo {
  assertKobo(amount);
  if (!Number.isSafeInteger(quantity)) throw new MoneyError(`quantity must be an integer, got ${quantity}`);
  const result = amount * quantity;
  assertKobo(result, "product");
  return result;
}

/**
 * amount × bps / 10000, rounded half-up to the kobo, using integer maths only.
 * e.g. applyBps(30_000, 1000) = 3_000 (10% of ₦300 = ₦30); applyBps(5, 1000) = 1 (0.5 kobo rounds up).
 */
export function applyBps(amount: Kobo, bps: Bps): Kobo {
  assertNonNegativeKobo(amount);
  assertBps(bps);
  const scaled = amount * bps;
  if (!Number.isSafeInteger(scaled)) throw new MoneyError("amount too large to apply a rate safely");
  return Math.floor((scaled + BPS_PER_UNIT / 2) / BPS_PER_UNIT);
}

/** Whole or decimal naira (as typed by a user) → kobo. Returns null for anything that isn't a valid amount. */
export function parseNairaInput(input: string): Kobo | null {
  if (typeof input !== "string") return null;
  const cleaned = input.trim().replace(/^₦\s*/, "").replace(/^NGN\s*/i, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  const kobo = Number(whole) * KOBO_PER_NAIRA + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(kobo) || kobo > MAX_DB_KOBO) return null;
  return kobo;
}

export function nairaToKobo(naira: number): Kobo {
  if (!Number.isSafeInteger(naira)) throw new MoneyError("nairaToKobo takes whole naira; use parseNairaInput for user input");
  return naira * KOBO_PER_NAIRA;
}

/** 150050 → "₦1,500.50"; 150000 → "₦1,500". */
export function formatNaira(kobo: Kobo, opts: { alwaysShowKobo?: boolean } = {}): string {
  assertKobo(kobo);
  const negative = kobo < 0;
  const abs = Math.abs(kobo);
  const naira = Math.floor(abs / KOBO_PER_NAIRA);
  const k = abs % KOBO_PER_NAIRA;
  const nairaStr = naira.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const koboStr = k > 0 || opts.alwaysShowKobo ? `.${k.toString().padStart(2, "0")}` : "";
  return `${negative ? "−" : ""}₦${nairaStr}${koboStr}`;
}

/** Postgres SUM() over integer columns returns bigint; convert it safely. */
export function koboFromDb(value: bigint | number | string | null | undefined): Kobo {
  if (value === null || value === undefined) return 0;
  const n = typeof value === "bigint" ? Number(value) : Number(value);
  if (!Number.isSafeInteger(n)) throw new MoneyError(`database amount out of safe range: ${String(value)}`);
  return n;
}

/** 200 → "2%", 250 → "2.5%", 1234 → "12.34%". */
export function formatBps(bps: Bps): string {
  assertBps(bps);
  const whole = Math.floor(bps / 100);
  const frac = (bps % 100).toString().padStart(2, "0").replace(/0+$/, "");
  return `${whole}${frac ? `.${frac}` : ""}%`;
}

/** Kobo → what a user would type in a naira field: 150000 → "1500", 150050 → "1500.50", null → "". */
export function koboToNairaInput(kobo: Kobo | null | undefined): string {
  if (kobo === null || kobo === undefined) return "";
  assertNonNegativeKobo(kobo);
  const naira = Math.floor(kobo / KOBO_PER_NAIRA);
  const k = kobo % KOBO_PER_NAIRA;
  return k === 0 ? String(naira) : `${naira}.${k.toString().padStart(2, "0")}`;
}
