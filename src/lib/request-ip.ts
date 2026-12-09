/**
 * Client IP for rate limiting, read from X-Forwarded-For.
 *
 * Each proxy appends the address it received the request from, so only the right-most entries are
 * trustworthy; anything to their left may have been sent by the client itself. With `trustedHops`
 * proxies in front of the app (1 for Vercel, Render, Fly or a single Nginx), the client is the
 * `trustedHops`-th entry from the right. Taking the left-most entry would let anyone dodge the
 * per-IP OTP limit (and run up the SMS bill) by sending a fake header.
 *
 * Returns null when there is no proxy header or `trustedHops` is 0; per-IP limits are then skipped
 * and the per-phone limits still apply.
 */
export function clientIpFromHeaders(headers: Headers, trustedHops: number): string | null {
  if (trustedHops <= 0) return null;
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const hops = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (hops.length > 0) return hops[Math.max(0, hops.length - trustedHops)] ?? null;
  }
  return headers.get("x-real-ip")?.trim() || null;
}
