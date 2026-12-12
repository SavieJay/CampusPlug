import { formatNaira, type Kobo } from "./money";

/**
 * Share links and messages. Resellers sell through WhatsApp, so every share starts there: a wa.me link
 * with the message filled in, which opens WhatsApp's chat picker on the phone.
 */

export function whatsAppHref(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

/** "₦1,800" or "from ₦1,800" when options have different prices. */
export function priceLabel(priceKobo: Kobo, priceVaries: boolean): string {
  return `${priceVaries ? "from " : ""}${formatNaira(priceKobo)}`;
}

export function productShareMessage(p: { title: string; priceKobo: Kobo; priceVaries: boolean; campus: string | null; url: string }): string {
  const price = priceLabel(p.priceKobo, p.priceVaries);
  const where = p.campus ? `, delivered on ${p.campus} campus` : "";
  return `${p.title}\n${price.charAt(0).toUpperCase()}${price.slice(1)}${where}.\nOrder here: ${p.url}`;
}

export function storeShareMessage(s: { storeName: string; url: string }): string {
  return `Check out ${s.storeName} on CampusPlug. Order and get it delivered on campus: ${s.url}`;
}

export function shareCardFileName(code: string): string {
  return `campusplug-${code.toLowerCase()}.jpg`;
}
