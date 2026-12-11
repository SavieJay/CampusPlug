import { NextResponse } from "next/server";
import { handler, jsonError } from "@/server/http";
import { notifyPaymentOutcome, notifyPayout, notifyRefund } from "@/server/orders/notify";
import { handlePaymentWebhook } from "@/server/payments/flow";
import { WEBHOOK_SEGMENT } from "@/server/providers/payments";
import { notifyDeps, paymentDeps } from "@/server/services";

const MAX_BODY = 64 * 1024;

/**
 * Payment provider webhooks (payments in, and transfer events for payouts and refunds). Not cookie-authenticated (no Origin check): the provider's signature is
 * the authentication, and nothing moves until the provider confirms the payment when asked directly.
 */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/webhooks/payments/[provider]">) => {
  const { provider } = await ctx.params;
  const deps = paymentDeps();
  if (WEBHOOK_SEGMENT[deps.gateway.name] !== provider) return jsonError("not_found", "Not found", 404);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return jsonError("payload_too_large", "Request is too large", 413);
  const result = await handlePaymentWebhook(deps, raw, request.headers);
  if (result.outcome) await notifyPaymentOutcome(notifyDeps(), result.outcome).catch((err) => console.error("[webhooks] notify failed:", err));
  if (result.payout && ["paid", "failed", "reversed"].includes(result.payout.outcome)) {
    await notifyPayout(notifyDeps(), result.payout.payoutId).catch((err) => console.error("[webhooks] notify failed:", err));
  }
  if (result.refund && ["sent", "failed", "reversed"].includes(result.refund.outcome)) {
    await notifyRefund(notifyDeps(), result.refund.refundId).catch((err) => console.error("[webhooks] notify failed:", err));
  }
  return NextResponse.json(result.body, { status: result.status });
});
