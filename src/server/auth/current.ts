import "server-only";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/server/db";
import { canAccessArea, isOnboarded, type Area } from "./rbac";
import { SESSION_COOKIE, validateSessionToken, type SessionUser } from "./sessions";

/** The signed-in user for this request, or null. Deduplicated per request. */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  // Session validity depends on the current time; keep it out of prerenders (incl. partial prefetches).
  await io();
  const result = await validateSessionToken(db, token);
  return result?.user ?? null;
});

/** For pages: redirects to /login (or /onboarding) unless a fully set-up user is signed in. */
export async function requireUser(opts: { next?: string; allowIncompleteOnboarding?: boolean } = {}): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect(opts.next ? `/login?next=${encodeURIComponent(opts.next)}` : "/login");
  if (!opts.allowIncompleteOnboarding && !isOnboarded(user)) redirect("/onboarding");
  return user;
}

/** For pages in a role area. Users without the role are sent to their dashboard, which offers to add it. */
export async function requireArea(area: Area): Promise<SessionUser> {
  const user = await requireUser({ next: `/${area}` });
  if (!canAccessArea(user, area)) redirect(`/dashboard?need=${area}`);
  return user;
}

export async function setSessionCookie(token: string, expiresAt: Date) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function clearSessionCookie() {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function readSessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}
