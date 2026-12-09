import { NextResponse } from "next/server";
import { z } from "zod";
import { setProductStatus, supplierForUser } from "@/server/catalogue/products";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";

const body = z.object({ action: z.enum(["publish", "pause", "remove"]) });

export const POST = handler(async (request: Request, ctx: RouteContext<"/api/supplier/products/[id]/status">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const supplier = await supplierForUser(db, user.id);
  const { id } = await ctx.params;
  const { action } = await readJson(request, body);
  const result = await setProductStatus(db, supplier.id, id, action, user.id);
  return NextResponse.json({ ok: true, ...result });
});
