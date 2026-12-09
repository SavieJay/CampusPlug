import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { findOrCreateUserByPhone } from "@/server/auth/accounts";
import { setSessionCookie } from "@/server/auth/current";
import { verifyOtp } from "@/server/auth/otp";
import { homePathFor, safeNextPath } from "@/server/auth/rbac";
import { createSession } from "@/server/auth/sessions";
import { db } from "@/server/db";
import { assertSameOrigin, handler, jsonError, readJson } from "@/server/http";

const body = z.object({
  phone: z.string().min(7).max(20),
  code: z.string().min(1).max(12),
  next: z.string().max(200).optional(),
});

export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const input = await readJson(request, body);

  const result = await verifyOtp({ db, secret: env().AUTH_SECRET }, { phone: input.phone, purpose: "LOGIN", code: input.code });
  if (!result.ok) {
    const details = result.reason === "wrong_code" ? { attemptsLeft: result.attemptsLeft } : undefined;
    return jsonError(result.reason, result.reason.replace(/_/g, " "), result.reason === "too_many_attempts" ? 429 : 400, details);
  }

  const user = await findOrCreateUserByPhone(db, result.phone);
  if (user.status !== "ACTIVE") return jsonError("suspended", "This account is suspended", 403);

  const session = await createSession(db, user.id, { userAgent: request.headers.get("user-agent") });
  await setSessionCookie(session.token, session.expiresAt);

  const home = homePathFor(user);
  return NextResponse.json({
    ok: true,
    needsOnboarding: home === "/onboarding",
    redirectTo: home === "/onboarding" ? "/onboarding" : safeNextPath(input.next),
  });
});
