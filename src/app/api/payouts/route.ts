import { NextResponse } from "next/server";
import { assertSameOrigin, handler, readJson, requireApiEarner } from "@/server/http";
import { notifyPayout } from "@/server/orders/notify";
import { payoutInput, requestPayout } from "@/server/payouts/payouts";
import { notifyDeps, payoutDeps } from "@/server/services";

/** Withdraws from the supplier or reseller balance to the saved bank account. */
export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiEarner();
  const input = await readJson(request, payoutInput);
  const payout = await requestPayout(payoutDeps(), user, input);
  if (payout.status === "PAID" || payout.status === "FAILED") {
    await notifyPayout(notifyDeps(), payout.id).catch((err) => console.error("[payouts] notify failed:", (err as Error).message));
  }
  return NextResponse.json({ ok: true, payout }, { status: 201 });
});
