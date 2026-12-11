/**
 * Text that people typed (store and business names, product titles) going into a CampusPlug-branded SMS.
 * A buyer trusts these messages, so they must not carry someone else's account or phone number, or a link:
 * a store renamed "Ada. NEW ACCT Opay 8012345678" would otherwise put a second account next to the real one
 * (security review, M7). Runs of 7 or more digits (spaces, dots and dashes between them included) and anything
 * that looks like a link are dropped, and the text is cut to `max` characters.
 */
const LONG_NUMBER = /\+?\d(?:[\s.\-]*\d){6,}/g;
const LINK = /\b(?:https?:\/\/|www\.)\S*|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|ng|net|org|io|co|me|app|link|ly|xyz|info|biz|site|online|store|shop)\b\S*/gi;

export function smsSafe(text: string, max = 40): string {
  const cleaned = text.replace(LINK, " ").replace(LONG_NUMBER, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, max - 1).trimEnd()}…`;
}

/** True when a name people will see as "official" (store, business) carries a long number or a link. */
export function hasContactDetails(text: string): boolean {
  LINK.lastIndex = 0;
  LONG_NUMBER.lastIndex = 0;
  const found = LINK.test(text) || LONG_NUMBER.test(text);
  LINK.lastIndex = 0;
  LONG_NUMBER.lastIndex = 0;
  return found;
}
