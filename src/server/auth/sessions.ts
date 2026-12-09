import { randomToken, sha256 } from "@/lib/crypto";
import type { DbLike } from "@/server/db";

export const SESSION_COOKIE = "cp_session";
export const SESSION_TTL_DAYS = 60;
const TOUCH_INTERVAL_MS = 60 * 60 * 1000; // update lastSeenAt at most hourly

export const sessionUserSelect = {
  id: true,
  phone: true,
  name: true,
  roles: true,
  locale: true,
  status: true,
  homeCampusId: true,
  isVerifiedStudent: true,
  privacyConsentAt: true,
} as const;

export type SessionUser = {
  id: string;
  phone: string;
  name: string | null;
  roles: ("SUPPLIER" | "RESELLER" | "RUNNER" | "ADMIN")[];
  locale: "en" | "pcm";
  status: "ACTIVE" | "SUSPENDED" | "DELETED";
  homeCampusId: string | null;
  isVerifiedStudent: boolean;
  privacyConsentAt: Date | null;
};

export async function createSession(
  db: DbLike,
  userId: string,
  opts: { userAgent?: string | null; now?: Date } = {},
): Promise<{ token: string; expiresAt: Date }> {
  const now = opts.now ?? new Date();
  const token = randomToken(32);
  const expiresAt = new Date(now.getTime() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
  await db.session.create({
    data: {
      tokenHash: sha256(token),
      userId,
      expiresAt,
      lastSeenAt: now,
      createdAt: now,
      userAgent: opts.userAgent?.slice(0, 255) ?? null,
    },
  });
  return { token, expiresAt };
}

/** Returns the signed-in user for a raw cookie token, or null if the session is missing, expired or the user is not active. */
export async function validateSessionToken(
  db: DbLike,
  token: string | undefined | null,
  now: Date = new Date(),
): Promise<{ sessionId: string; user: SessionUser } | null> {
  if (!token || token.length < 20 || token.length > 100) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: sha256(token) },
    select: { id: true, expiresAt: true, lastSeenAt: true, user: { select: sessionUserSelect } },
  });
  if (!session) return null;
  if (session.expiresAt <= now) {
    await db.session.deleteMany({ where: { id: session.id } });
    return null;
  }
  if (session.user.status !== "ACTIVE") return null;
  if (now.getTime() - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await db.session.updateMany({ where: { id: session.id }, data: { lastSeenAt: now } });
  }
  return { sessionId: session.id, user: session.user };
}

export async function revokeSessionToken(db: DbLike, token: string | undefined | null): Promise<void> {
  if (!token) return;
  await db.session.deleteMany({ where: { tokenHash: sha256(token) } });
}

export async function revokeAllSessions(db: DbLike, userId: string): Promise<number> {
  const { count } = await db.session.deleteMany({ where: { userId } });
  return count;
}
