import { NextResponse } from "next/server";
import { z } from "zod";
import { supplierForUser } from "@/server/catalogue/products";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { assignRunner } from "@/server/orders/fulfilment";
import { notifyRunnerAssigned } from "@/server/orders/notify";
import { notifyDeps } from "@/server/services";

const body = z.object({ runnerId: z.string().min(1).max(40).nullable() }).strict();

/** Gives an on-campus order to a runner (or takes it back with `runnerId: null`). */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/supplier/orders/[id]/runner">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const supplier = await supplierForUser(db, user.id);
  const { id } = await ctx.params;
  const { runnerId } = await readJson(request, body);
  const result = await assignRunner(db, { supplierId: supplier.id, userId: user.id }, id, runnerId);
  if (result.changed && result.runnerId) await notifyRunnerAssigned(notifyDeps(), id).catch((err) => console.error("[orders] notify failed:", (err as Error).message));
  return NextResponse.json({ ok: true, runnerId: result.runnerId });
});
