import { NextResponse } from "next/server";
import { ORDER_STATUS_LABEL } from "@/lib/order-quote";
import { supplierForUser } from "@/server/catalogue/products";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { actionInput, transitionOrder } from "@/server/orders/fulfilment";
import { notifyTransition } from "@/server/orders/notify";
import { fulfilmentDeps, notifyDeps } from "@/server/services";

/** The supplier moves one of their orders on: accept, decline, pack, dispatch, cancel, hand over. */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/supplier/orders/[id]">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const supplier = await supplierForUser(db, user.id);
  const { id } = await ctx.params;
  const { action, ...input } = await readJson(request, actionInput);
  const t = await transitionOrder(fulfilmentDeps(), id, action, { kind: "supplier", supplierId: supplier.id, userId: user.id }, input);
  await notifyTransition(notifyDeps(), t).catch((err) => console.error("[orders] notify failed:", (err as Error).message));
  return NextResponse.json({ ok: true, status: t.to, statusLabel: ORDER_STATUS_LABEL[t.to] });
});
