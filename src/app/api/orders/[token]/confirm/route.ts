import { NextResponse } from "next/server";
import { ORDER_STATUS_LABEL } from "@/lib/order-quote";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { assertSameOrigin, handler } from "@/server/http";
import { transitionOrder } from "@/server/orders/fulfilment";
import { notifyTransition } from "@/server/orders/notify";
import { TRACKING_TOKEN } from "@/server/orders/tracking";
import { fulfilmentDeps, notifyDeps } from "@/server/services";

/** "I got my order": the buyer confirms from their tracking link, which releases the money. */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/orders/[token]/confirm">) => {
  assertSameOrigin(request);
  const { token } = await ctx.params;
  const order = TRACKING_TOKEN.test(token) ? await db.order.findUnique({ where: { trackingToken: token }, select: { id: true } }) : null;
  if (!order) throw new AppError("not_found", "Order not found", 404);
  const t = await transitionOrder(fulfilmentDeps(), order.id, "buyer_confirm", { kind: "buyer", token });
  await notifyTransition(notifyDeps(), t).catch((err) => console.error("[orders] notify failed:", (err as Error).message));
  return NextResponse.json({ ok: true, status: t.to, statusLabel: ORDER_STATUS_LABEL[t.to] });
});
