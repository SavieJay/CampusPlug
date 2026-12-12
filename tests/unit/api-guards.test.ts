import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Security checklist, enforced (README "Security checklist", DECISIONS D68): every API route either checks who is
 * calling or is on the short list of deliberately public routes below, and every mutating route checks the
 * request's Origin unless it is authenticated another way (signed webhook, cron secret). A new route that skips
 * either check fails here until it's added to a list with a reason.
 */
const API = path.resolve(import.meta.dirname, "../../src/app/api");
const routes = readdirSync(API, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith("route.ts"))
  .map((f) => ({ route: path.dirname(f).replace(/\\/g, "/"), source: readFileSync(path.join(API, f), "utf8") }));

const AUTH = /requireApiUser|requireApiArea|requireApiEarner|adminHandler|orderForToken|orderIdForToken|trackingToken/;

/** Public on purpose, with the reason. */
const PUBLIC: Record<string, string> = {
  health: "uptime check, returns only ok/db status",
  "auth/otp/request": "starts sign-in; rate limited per phone and IP",
  "auth/otp/verify": "finishes sign-in; attempts limited per code",
  "auth/logout": "ends the caller's own session",
  "account/locale": "sets the language cookie; saves it to the account if signed in",
  "checkout/code": "texts a code to the buyer's phone at checkout; rate limited",
  orders: "places a buyer order; needs an SMS code or a signed-in session with that phone",
  "orders/[token]/check": "buyer asks for a payment check; the secret tracking token is the credential",
  "orders/[token]/confirm": "buyer confirms receipt; the secret tracking token is the credential",
  reports: "anyone may report a listing; rate limited per IP or user",
  "webhooks/payments/[provider]": "payment provider; signature checked, then status confirmed with the provider",
  "cron/run": "scheduler; Bearer CRON_SECRET compared in constant time, off when unset",
  "dev/outbox": "mock SMS outbox; 404 unless the mock provider is exposed (never in a real deployment)",
  "dev/payments/simulate": "mock payments; 404 unless the mock gateway is exposed",
};

/** Mutating routes that don't use Origin checks because something stronger authenticates them. */
const NO_ORIGIN_CHECK: Record<string, string> = {
  "webhooks/payments/[provider]": "called by the provider's servers; HMAC signature",
  "cron/run": "called by a scheduler; secret bearer token",
};

describe("API route guards", () => {
  it("finds the API routes", () => {
    expect(routes.length).toBeGreaterThan(50);
  });

  it("every route checks the caller, or is public on purpose", () => {
    for (const r of routes) {
      if (r.route in PUBLIC) continue;
      expect(AUTH.test(r.source), `${r.route} has no auth check and isn't listed as public`).toBe(true);
    }
    for (const route of Object.keys(PUBLIC)) expect(routes.some((r) => r.route === route), `stale entry ${route}`).toBe(true);
  });

  it("every mutating route checks the request's Origin", () => {
    for (const r of routes) {
      const mutating = /export (const|async function) (POST|PUT|PATCH|DELETE)\b/.test(r.source);
      if (!mutating || r.route in NO_ORIGIN_CHECK) continue;
      expect(/assertSameOrigin\(|adminHandler\(/.test(r.source), `${r.route} mutates without an Origin check`).toBe(true);
    }
  });

  it("bodies are read through the size-limited readers", () => {
    for (const r of routes) {
      expect(/request\.(json|formData|arrayBuffer|blob)\(\)/.test(r.source), `${r.route} reads the body without a size limit`).toBe(false);
    }
  });
});
