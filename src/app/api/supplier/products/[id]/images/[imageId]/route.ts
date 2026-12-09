import { NextResponse } from "next/server";
import { removeProductImage, supplierForUser } from "@/server/catalogue/products";
import { db } from "@/server/db";
import { assertSameOrigin, handler, requireApiArea } from "@/server/http";
import { storageProvider } from "@/server/providers/storage";

export const DELETE = handler(async (request: Request, ctx: RouteContext<"/api/supplier/products/[id]/images/[imageId]">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("supplier");
  const supplier = await supplierForUser(db, user.id);
  const { id, imageId } = await ctx.params;
  await removeProductImage(db, storageProvider(), supplier.id, id, imageId);
  return NextResponse.json({ ok: true });
});
