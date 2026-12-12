import { NextResponse } from "next/server";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { assertSameOrigin, handler, readJson } from "@/server/http";
import { orderForToken } from "@/server/orders/buyer-access";
import { resolveBankAccount } from "@/server/payouts/payouts";
import { refundAccountInput } from "@/server/refunds/refunds";
import { refundDeps } from "@/server/services";

/** Name enquiry for the buyer's refund account. Only while a refund is waiting on this order. */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/orders/[token]/refund/resolve">) => {
  assertSameOrigin(request);
  const { token } = await ctx.params;
  const order = await orderForToken(db, token);
  if ((await db.refund.count({ where: { orderId: order.id, status: "OWED" } })) === 0) throw new AppError("nothing_owed", "There's no refund waiting on this order.", 409);
  const input = await readJson(request, refundAccountInput);
  const resolved = await resolveBankAccount(refundDeps(), input);
  return NextResponse.json({ ok: true, bankName: resolved.bank.name, accountNumber: resolved.accountNumber, accountName: resolved.accountName });
});
