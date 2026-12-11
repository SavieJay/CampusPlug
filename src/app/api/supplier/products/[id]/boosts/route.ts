import { NextResponse } from "next/server";
import { z } from "zod";
import { buyBoostFromBalance, createBoostPurchase } from "@/server/boosts/purchase";
import { supplierForUser } from "@/server/catalogue/products";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { startTransferPayment } from "@/server/payments/flow";
import { paymentDeps } from "@/server/services";

/**
 * Buys a boost for one of the supplier's live products. By transfer: returns the page with the account
 * to pay into. From earnings: the boost starts now, back to the product page.
 */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/supplier/products/[id]/boosts">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const supplier = await supplierForUser(db, user.id);
  const { id } = await ctx.params;
  const raw = (await readJson(request, z.record(z.string(), z.unknown()))) as { planId: string; payFrom?: "transfer" | "balance" };
  if (raw.payFrom === "balance") {
    await buyBoostFromBalance(db, { id: supplier.id, userId: user.id }, id, raw);
    return NextResponse.json({ ok: true, url: `/supplier/products/${id}?notice=boosted` }, { status: 201 });
  }
  const deps = paymentDeps();
  const created = await createBoostPurchase(db, { gatewayName: deps.gateway.name }, { id: supplier.id, phone: user.phone }, id, raw);
  await startTransferPayment(deps, created.paymentId, { name: supplier.businessName, phone: user.phone }, created.description);
  return NextResponse.json({ ok: true, boostId: created.boostId, url: `/supplier/boosts/${created.boostId}` }, { status: 201 });
});
