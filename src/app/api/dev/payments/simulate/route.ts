import { NextResponse } from "next/server";
import { z } from "zod";
import { isMockPaymentExposed } from "@/lib/env";
import { db } from "@/server/db";
import { handler, jsonError, readJson, assertSameOrigin } from "@/server/http";
import { notifyPaymentOutcome } from "@/server/orders/notify";
import { handlePaymentWebhook } from "@/server/payments/flow";
import { MockPaymentGateway } from "@/server/providers/payments";
import { notifyDeps, paymentDeps } from "@/server/services";

const body = z.object({ reference: z.string().regex(/^[A-Z0-9]{6,30}$/), amountKobo: z.number().int().positive().max(1_000_000_000).optional() });

/**
 * Test mode only: pretends the payer made the transfer, then delivers the signed webhook through the
 * same code path a real provider's webhook takes. 404 unless payments run on the mock provider outside
 * a real deployment (see `isMockPaymentExposed`).
 */
export const POST = handler(async (request: Request) => {
  if (!isMockPaymentExposed()) return jsonError("not_found", "Not found", 404);
  assertSameOrigin(request);
  const input = await readJson(request, body);
  const deps = paymentDeps();
  if (!(deps.gateway instanceof MockPaymentGateway)) return jsonError("not_found", "Not found", 404);
  const payment = await db.payment.findUnique({ where: { reference: input.reference }, select: { id: true } });
  if (!payment) return jsonError("not_found", "Payment not found", 404);
  const webhook = deps.gateway.simulateTransfer(input.reference, input.amountKobo);
  const result = await handlePaymentWebhook(deps, webhook.body, webhook.headers);
  if (result.outcome) await notifyPaymentOutcome(notifyDeps(), result.outcome).catch(() => {});
  return NextResponse.json({ ok: result.status === 200, outcome: result.outcome?.kind ?? null }, { status: result.status });
});
