import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { requestOtp } from "@/server/auth/otp";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { assertSameOrigin, clientIp, handler, jsonError } from "@/server/http";
import { orderForToken } from "@/server/orders/buyer-access";
import { smsProvider } from "@/server/providers/sms";

/** Texts a code to the phone that placed the order, before a refund account can be set (D60). */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/orders/[token]/refund/code">) => {
  assertSameOrigin(request);
  const { token } = await ctx.params;
  const order = await orderForToken(db, token);
  if ((await db.refund.count({ where: { orderId: order.id, status: "OWED" } })) === 0) throw new AppError("nothing_owed", "There's no refund waiting on this order.", 409);
  const result = await requestOtp({ db, sms: smsProvider(), secret: env().AUTH_SECRET }, { phone: order.buyerPhone, purpose: "REFUND_ACCOUNT", ip: clientIp(request) });
  if (!result.ok) {
    if (result.reason === "rate_limited") {
      return jsonError("rate_limited", `Wait ${result.retryAfterSeconds} seconds before asking for another code.`, 429, { retryAfterSeconds: result.retryAfterSeconds });
    }
    return jsonError(result.reason, "We couldn't send the code just now. Please try again.", result.reason === "send_failed" ? 502 : 400);
  }
  return NextResponse.json({ ok: true, resendAvailableAt: result.resendAvailableAt.toISOString() });
});
