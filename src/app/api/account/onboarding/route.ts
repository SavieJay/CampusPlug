import { NextResponse } from "next/server";
import { PRIVACY_NOTICE_VERSION } from "@/lib/legal";
import { completeOnboarding, onboardingSchema } from "@/server/auth/accounts";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiUser } from "@/server/http";

export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiUser();
  const input = await readJson(request, onboardingSchema);
  const updated = await completeOnboarding(db, user.id, input, { consentVersion: PRIVACY_NOTICE_VERSION });
  return NextResponse.json({ ok: true, roles: updated.roles, redirectTo: "/dashboard" });
});
