import { describe, expect, it } from "vitest";
import { hmac, randomNumericCode, randomShortCode, randomToken, safeEqualHex, sha256 } from "@/lib/crypto";
import { clientIpFromHeaders } from "@/lib/request-ip";
import { checkStoreSlug, slugify } from "@/lib/slug";
import { canAccessArea, hasRole, homePathFor, isOnboarded, safeNextPath } from "@/server/auth/rbac";

describe("crypto helpers", () => {
  it("random tokens are long and unique", () => {
    const a = randomToken();
    const b = randomToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("numeric codes keep leading zeros and are always the right length", () => {
    for (let i = 0; i < 200; i++) expect(randomNumericCode(6)).toMatch(/^\d{6}$/);
  });

  it("short codes avoid ambiguous characters", () => {
    for (let i = 0; i < 200; i++) expect(randomShortCode(6)).toMatch(/^[2-9A-HJKMNP-Z]{6}$/);
  });

  it("hmac is domain-separated", () => {
    expect(hmac("k", "otp", "123")).not.toBe(hmac("k", "ip", "123"));
    expect(hmac("k", "otp", "123")).toBe(hmac("k", "otp", "123"));
  });

  it("safeEqualHex compares digests", () => {
    expect(safeEqualHex(sha256("a"), sha256("a"))).toBe(true);
    expect(safeEqualHex(sha256("a"), sha256("b"))).toBe(false);
    expect(safeEqualHex("", "")).toBe(false);
    expect(safeEqualHex("abcd", "abcdef")).toBe(false);
  });
});

describe("slugs", () => {
  it("slugify", () => {
    expect(slugify("Ada's Snacks & Drinks!")).toBe("adas-snacks-and-drinks");
    expect(slugify("  Mama Titi  Provisions ")).toBe("mama-titi-provisions");
    expect(slugify("Ọjà Ìbàdàn")).toBe("oja-ibadan");
  });

  it("store slug rules", () => {
    expect(checkStoreSlug("ada-snacks")).toEqual({ ok: true, slug: "ada-snacks" });
    expect(checkStoreSlug("Ada-Snacks")).toEqual({ ok: true, slug: "ada-snacks" });
    expect(checkStoreSlug("ab")).toEqual({ ok: false, reason: "format" });
    expect(checkStoreSlug("-ada")).toEqual({ ok: false, reason: "format" });
    expect(checkStoreSlug("ada-")).toEqual({ ok: false, reason: "format" });
    expect(checkStoreSlug("ada--snacks")).toEqual({ ok: false, reason: "format" });
    expect(checkStoreSlug("ada snacks")).toEqual({ ok: false, reason: "format" });
    expect(checkStoreSlug("a".repeat(31))).toEqual({ ok: false, reason: "format" });
    expect(checkStoreSlug("admin")).toEqual({ ok: false, reason: "reserved" });
  });
});

describe("role-based access", () => {
  const supplier = { roles: ["SUPPLIER" as const], status: "ACTIVE" as const };
  const admin = { roles: ["ADMIN" as const], status: "ACTIVE" as const };

  it("grants areas by role only", () => {
    expect(canAccessArea(supplier, "supplier")).toBe(true);
    expect(canAccessArea(supplier, "reseller")).toBe(false);
    expect(canAccessArea(supplier, "admin")).toBe(false);
    expect(canAccessArea(admin, "admin")).toBe(true);
    expect(canAccessArea(admin, "supplier")).toBe(false);
    expect(canAccessArea(null, "supplier")).toBe(false);
  });

  it("denies suspended users even with the role", () => {
    expect(hasRole({ roles: ["ADMIN"], status: "SUSPENDED" }, "ADMIN")).toBe(false);
  });

  it("sends users without consent or name to onboarding", () => {
    expect(isOnboarded({ privacyConsentAt: null, name: "Ada" })).toBe(false);
    expect(isOnboarded({ privacyConsentAt: new Date(), name: null })).toBe(false);
    expect(homePathFor({ roles: [], privacyConsentAt: null, name: null })).toBe("/onboarding");
    expect(homePathFor({ roles: [], privacyConsentAt: new Date(), name: "Ada" })).toBe("/dashboard");
  });

  it("only allows same-site relative redirect targets", () => {
    expect(safeNextPath("/reseller")).toBe("/reseller");
    expect(safeNextPath("/s/ada-snacks?x=1")).toBe("/s/ada-snacks?x=1");
    expect(safeNextPath("https://evil.example")).toBe("/dashboard");
    expect(safeNextPath("//evil.example")).toBe("/dashboard");
    expect(safeNextPath("/\\evil.example")).toBe("/dashboard");
    expect(safeNextPath("/api/account")).toBe("/dashboard");
    expect(safeNextPath(undefined)).toBe("/dashboard");
    // Browsers strip tabs and newlines, which would turn these into //evil.example (security review, M7).
    expect(safeNextPath("/\t/evil.example")).toBe("/dashboard");
    expect(safeNextPath("/\n/evil.example")).toBe("/dashboard");
    expect(safeNextPath("/\r\n/evil.example")).toBe("/dashboard");
    expect(safeNextPath(decodeURIComponent("/%09/evil.example"))).toBe("/dashboard");
    expect(safeNextPath("/./api/account")).toBe("/dashboard");
    expect(safeNextPath("/reseller/../login")).toBe("/dashboard");
    expect(safeNextPath("/o/abc#top")).toBe("/o/abc#top");
  });
});

describe("client IP for rate limiting", () => {
  const h = (init: Record<string, string>) => new Headers(init);

  it("takes the address the trusted proxy saw, not a client-supplied one", () => {
    // The client forged "6.6.6.6"; the single proxy appended the real address.
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "6.6.6.6, 102.89.1.7" }), 1)).toBe("102.89.1.7");
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "102.89.1.7" }), 1)).toBe("102.89.1.7");
  });

  it("skips the right number of hops behind several proxies", () => {
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "6.6.6.6, 102.89.1.7, 10.0.0.2" }), 2)).toBe("102.89.1.7");
    // Fewer entries than proxies: use the left-most available.
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "102.89.1.7" }), 3)).toBe("102.89.1.7");
  });

  it("falls back to X-Real-IP, and returns null with no proxy", () => {
    expect(clientIpFromHeaders(h({ "x-real-ip": "102.89.1.8" }), 1)).toBe("102.89.1.8");
    expect(clientIpFromHeaders(h({}), 1)).toBeNull();
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "102.89.1.7" }), 0)).toBeNull();
    expect(clientIpFromHeaders(h({ "x-forwarded-for": " , " }), 1)).toBeNull();
  });
});
