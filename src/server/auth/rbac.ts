import type { SessionUser } from "./sessions";

export type Role = SessionUser["roles"][number];
export type Area = "supplier" | "reseller" | "runner" | "admin";

export const AREA_ROLE: Record<Area, Role> = {
  supplier: "SUPPLIER",
  reseller: "RESELLER",
  runner: "RUNNER",
  admin: "ADMIN",
};

/** Roles a user may give themselves during onboarding. RUNNER needs admin approval; ADMIN is never self-assigned. */
export const SELF_SERVICE_ROLES = ["SUPPLIER", "RESELLER"] as const satisfies readonly Role[];

export function hasRole(user: Pick<SessionUser, "roles" | "status"> | null | undefined, role: Role): boolean {
  return !!user && user.status === "ACTIVE" && user.roles.includes(role);
}

export function canAccessArea(user: Pick<SessionUser, "roles" | "status"> | null | undefined, area: Area): boolean {
  return hasRole(user, AREA_ROLE[area]);
}

export function isOnboarded(user: Pick<SessionUser, "privacyConsentAt" | "name">): boolean {
  return !!user.privacyConsentAt && !!user.name;
}

/** Where a signed-in user should land after login. */
export function homePathFor(user: Pick<SessionUser, "roles" | "privacyConsentAt" | "name">): string {
  if (!isOnboarded(user)) return "/onboarding";
  return "/dashboard";
}

const BASE = "https://campusplug.invalid";

/**
 * Only allow same-site relative paths as post-login redirects (prevents open redirects). Browsers drop tabs and
 * newlines from URLs and read `\` as `/`, so `/\t/evil.example` would become `//evil.example`: anything with a control
 * character or backslash is refused, and the rest must resolve to this site when parsed the way a browser does.
 */
export function safeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || typeof next !== "string" || next.length > 2000) return fallback;
  if (!next.startsWith("/") || /[\u0000-\u001f\u007f\\]/.test(next)) return fallback;
  let url: URL;
  try {
    url = new URL(next, BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== BASE) return fallback;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/login")) return fallback;
  return url.pathname + url.search + url.hash;
}
