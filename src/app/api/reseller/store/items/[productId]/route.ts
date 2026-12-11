import { NextResponse } from "next/server";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { marginBodySchema, removeStoreItem, resellerForUser, saveStoreItem } from "@/server/reseller/store";

type Ctx = RouteContext<"/api/reseller/store/items/[productId]">;

/** Adds the product to the reseller's store, or changes its profit. Body: { mode: "FIXED" | "PERCENT", value }. */
export const PUT = handler(async (request: Request, ctx: Ctx) => {
  assertSameOrigin(request);
  const user = await requireApiArea("reseller");
  const reseller = await resellerForUser(db, user.id);
  const { productId } = await ctx.params;
  const body = await readJson(request, marginBodySchema, 1_000);
  const item = await saveStoreItem(db, reseller, productId, body);
  return NextResponse.json({ ok: true, item, storeSlug: reseller.storefront.slug });
});

export const DELETE = handler(async (request: Request, ctx: Ctx) => {
  assertSameOrigin(request);
  const user = await requireApiArea("reseller");
  const reseller = await resellerForUser(db, user.id);
  const { productId } = await ctx.params;
  await removeStoreItem(db, reseller, productId);
  return NextResponse.json({ ok: true });
});
