import { NextResponse } from "next/server";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson } from "@/server/http";
import { orderForToken } from "@/server/orders/buyer-access";
import { rateOrder, ratingInput } from "@/server/trust/ratings";

/** The buyer rates a completed order (D61). */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/orders/[token]/rating">) => {
  assertSameOrigin(request);
  const { token } = await ctx.params;
  await orderForToken(db, token);
  const input = await readJson(request, ratingInput);
  await rateOrder(db, token, input);
  return NextResponse.json({ ok: true });
});
