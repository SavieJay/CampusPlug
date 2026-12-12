import "server-only";
import { NextResponse } from "next/server";
import type { SessionUser } from "@/server/auth/sessions";
import { assertSameOrigin, handler, requireApiArea } from "@/server/http";

/**
 * Every admin API goes through this (DECISIONS D66): same-origin check, then a signed-in, active user with
 * the ADMIN role (401 signed out, 403 otherwise), before the handler sees the request.
 */
export function adminHandler<C>(fn: (request: Request, admin: SessionUser, ctx: C) => Promise<Record<string, unknown> | void>) {
  return handler(async (request: Request, ctx: C) => {
    assertSameOrigin(request);
    const admin = await requireApiArea("admin");
    const body = (await fn(request, admin, ctx)) ?? {};
    return NextResponse.json({ ok: true, ...body });
  });
}
