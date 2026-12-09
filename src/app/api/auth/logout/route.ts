import { NextResponse } from "next/server";
import { clearSessionCookie, readSessionToken } from "@/server/auth/current";
import { revokeSessionToken } from "@/server/auth/sessions";
import { db } from "@/server/db";
import { assertSameOrigin, handler } from "@/server/http";

export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  await revokeSessionToken(db, await readSessionToken());
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
});
