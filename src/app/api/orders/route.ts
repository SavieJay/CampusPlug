import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { getCurrentUser } from "@/server/auth/current";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson } from "@/server/http";
import { placeOrder, type PlaceOrderInput } from "@/server/orders/checkout";
import { notifyOrderPlaced } from "@/server/orders/notify";
import { startTransferPayment } from "@/server/payments/flow";
import { notifyDeps, paymentDeps } from "@/server/services";

/** Places an order from the checkout page. Returns where to go next: the order's tracking page. */
export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const raw = await readJson(request, z.record(z.string(), z.unknown()));
  const user = await getCurrentUser();
  const deps = paymentDeps();
  const placed = await placeOrder(
    { db, secret: env().AUTH_SECRET, gatewayName: deps.gateway.name },
    raw as PlaceOrderInput,
    { signedInPhone: user?.phone ?? null },
  );
  if (placed.paymentId) {
    await startTransferPayment(deps, placed.paymentId, placed.buyer, `CampusPlug order ${placed.code}`);
  }
  await notifyOrderPlaced(notifyDeps(), placed.orderId).catch((err) => console.error("[orders] notify failed:", err));
  return NextResponse.json({ ok: true, code: placed.code, trackingUrl: `/o/${placed.trackingToken}` }, { status: 201 });
});
