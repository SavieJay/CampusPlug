import { NextResponse } from "next/server";
import { supplierForUser, updateProduct, type ProductInput } from "@/server/catalogue/products";
import { db } from "@/server/db";
import { z } from "zod";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";

export const PATCH = handler(async (request: Request, ctx: RouteContext<"/api/supplier/products/[id]">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const supplier = await supplierForUser(db, user.id);
  const { id } = await ctx.params;
  const input = await readJson(request, z.record(z.string(), z.unknown()), 64_000);
  // Full validation happens in updateProduct with the product schema.
  const product = await updateProduct(db, supplier.id, id, input as ProductInput, user.id);
  return NextResponse.json({ ok: true, product });
});
