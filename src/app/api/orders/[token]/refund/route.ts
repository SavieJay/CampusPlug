import { NextResponse } from "next/server";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson } from "@/server/http";
import { orderForToken } from "@/server/orders/buyer-access";
import { notifyRefund } from "@/server/orders/notify";
import { refundAccountInput, setRefundAccountByBuyer } from "@/server/refunds/refunds";
import { notifyDeps, refundDeps } from "@/server/services";

/** The buyer says where their refund goes (with the SMS code), and it's sent (D60). */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/orders/[token]/refund">) => {
  assertSameOrigin(request);
  const { token } = await ctx.params;
  await orderForToken(db, token);
  const input = await readJson(request, refundAccountInput);
  const result = await setRefundAccountByBuyer(refundDeps(), token, input);
  for (const r of result.results) {
    if (r.outcome === "sent" || r.outcome === "failed") await notifyRefund(notifyDeps(), r.refundId).catch((err) => console.error("[refunds] notify failed:", (err as Error).message));
  }
  return NextResponse.json({ ok: true, accountName: result.accountName, outcomes: result.results.map((r) => r.outcome) });
});
