import { NextResponse } from "next/server";
import { ORDER_STATUS_LABEL } from "@/lib/order-quote";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { assertSameOrigin, handler } from "@/server/http";
import { notifyPaymentOutcome } from "@/server/orders/notify";
import { TRACKING_TOKEN } from "@/server/orders/tracking";
import { checkPayment } from "@/server/payments/flow";
import { notifyDeps, paymentDeps } from "@/server/services";

/** "I've sent the money": asks the provider now instead of waiting for the webhook. At most every 10 s. */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/orders/[token]/check">) => {
  assertSameOrigin(request);
  const { token } = await ctx.params;
  const order = TRACKING_TOKEN.test(token) ? await db.order.findUnique({ where: { trackingToken: token }, select: { id: true, paymentId: true } }) : null;
  if (!order) throw new AppError("not_found", "Order not found", 404);
  if (order.paymentId) {
    const outcome = await checkPayment(paymentDeps(), order.paymentId, { minIntervalMs: 10_000 });
    await notifyPaymentOutcome(notifyDeps(), outcome).catch((err) => console.error("[orders] notify failed:", err));
  }
  const after = await db.order.findUniqueOrThrow({ where: { id: order.id }, select: { status: true } });
  return NextResponse.json({ ok: true, status: after.status, statusLabel: ORDER_STATUS_LABEL[after.status] });
});
