import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { getCurrentUser } from "@/server/auth/current";
import { db } from "@/server/db";
import { assertSameOrigin, clientIp, handler, readJson } from "@/server/http";
import { fileReport, reportInput } from "@/server/trust/moderation";

/** Anyone can report a product or a store from its page (D63). */
export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await getCurrentUser();
  const input = await readJson(request, reportInput, 4_096);
  await fileReport({ db, secret: env().AUTH_SECRET }, { userId: user?.id ?? null, phone: user?.phone ?? null, ip: clientIp(request) }, input);
  return NextResponse.json({ ok: true });
});
