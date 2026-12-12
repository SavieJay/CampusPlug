import { NextResponse } from "next/server";
import { boostForSupplier } from "@/server/boosts/purchase";
import { supplierForUser } from "@/server/catalogue/products";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { assertSameOrigin, handler, requireApiArea } from "@/server/http";
import { checkPayment } from "@/server/payments/flow";
import { paymentDeps } from "@/server/services";

/** "I've sent the money" for a boost. */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/supplier/boosts/[id]/check">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const supplier = await supplierForUser(db, user.id);
  const { id } = await ctx.params;
  const boost = await boostForSupplier(db, supplier.id, id);
  if (!boost?.payment) throw new AppError("not_found", "Boost not found", 404);
  await checkPayment(paymentDeps(), boost.payment.id, { minIntervalMs: 10_000 });
  const after = await boostForSupplier(db, supplier.id, id);
  return NextResponse.json({ ok: true, status: after?.status });
});
