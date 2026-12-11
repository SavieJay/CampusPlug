import { NextResponse } from "next/server";
import { db } from "@/server/db";
import { handler } from "@/server/http";
import { orderForToken } from "@/server/orders/buyer-access";
import { payoutBanks } from "@/server/payouts/payouts";
import { refundDeps } from "@/server/services";

/** The banks a refund can go to (the provider's list). */
export const GET = handler(async (_request: Request, ctx: RouteContext<"/api/orders/[token]/refund/banks">) => {
  const { token } = await ctx.params;
  await orderForToken(db, token);
  return NextResponse.json({ ok: true, banks: await payoutBanks(refundDeps().gateway) });
});
