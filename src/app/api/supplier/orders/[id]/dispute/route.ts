import { NextResponse } from "next/server";
import { supplierForUser } from "@/server/catalogue/products";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { respondToDispute, sellerResponseInput } from "@/server/trust/disputes";

/** The supplier's side of a reported problem, for the admin who decides. */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/supplier/orders/[id]/dispute">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const supplier = await supplierForUser(db, user.id);
  const { id } = await ctx.params;
  await respondToDispute(db, { supplierId: supplier.id }, id, await readJson(request, sellerResponseInput));
  return NextResponse.json({ ok: true });
});
