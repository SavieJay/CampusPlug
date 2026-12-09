/**
 * Nigerian phone numbers. Stored as E.164 (+234XXXXXXXXXX).
 * The national significant number is 10 digits and starts with 7, 8 or 9 (070x, 080x, 081x, 090x, 091x, …).
 */

export type NgPhone = `+234${string}`;

const NSN = /^[789][01]\d{8}$/;

export function normalizeNgPhone(input: string): NgPhone | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  // Allow a single leading + then digits with common separators.
  if (!/^\+?[\d\s\-().]+$/.test(trimmed)) return null;
  let digits = trimmed.replace(/\D/g, "");

  if (digits.startsWith("234")) digits = digits.slice(3);
  else if (trimmed.startsWith("+")) return null; // another country code
  if (digits.startsWith("0")) digits = digits.slice(1);

  if (!NSN.test(digits)) return null;
  return `+234${digits}`;
}

export function isNgPhone(input: string): boolean {
  return normalizeNgPhone(input) !== null;
}

/** "+2348031234567" → "0803 123 4567" (how people write numbers locally). */
export function formatNgPhone(e164: string): string {
  const n = normalizeNgPhone(e164);
  if (!n) return e164;
  const local = "0" + n.slice(4);
  return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
}

/** "+2348031234567" → "0803 *** 4567" for showing in UI and logs. */
export function maskNgPhone(e164: string): string {
  const n = normalizeNgPhone(e164);
  if (!n) return "***";
  const local = "0" + n.slice(4);
  return `${local.slice(0, 4)} *** ${local.slice(7)}`;
}

/** Digits without "+", the format most Nigerian SMS gateways and wa.me links expect: "2348031234567". */
export function toIntlDigits(e164: NgPhone): string {
  return e164.slice(1);
}
