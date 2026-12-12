import { NextResponse } from "next/server";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson } from "@/server/http";
import { orderForToken } from "@/server/orders/buyer-access";
import { notifyDispute } from "@/server/orders/notify";
import { fulfilmentDeps, notifyDeps } from "@/server/services";
import { openDispute, openDisputeInput, withdrawDispute } from "@/server/trust/disputes";

function notify(change: Parameters<typeof notifyDispute>[1]) {
  return notifyDispute(notifyDeps(), change).catch((err) => console.error("[disputes] notify failed:", (err as Error).message));
}

/** "There's a problem with my order" (D59): holds the money until CampusPlug looks into it. */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/orders/[token]/dispute">) => {
  assertSameOrigin(request);
  const { token } = await ctx.params;
  await orderForToken(db, token);
  const input = await readJson(request, openDisputeInput);
  const change = await openDispute(fulfilmentDeps(), token, input);
  await notify(change);
  return NextResponse.json({ ok: true, status: change.to });
});

/** The buyer takes the report back: the order completes. */
export const DELETE = handler(async (request: Request, ctx: RouteContext<"/api/orders/[token]/dispute">) => {
  assertSameOrigin(request);
  const { token } = await ctx.params;
  await orderForToken(db, token);
  const change = await withdrawDispute(fulfilmentDeps(), token);
  await notify(change);
  return NextResponse.json({ ok: true, status: change.to });
});
