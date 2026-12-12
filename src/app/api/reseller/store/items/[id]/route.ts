import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { removeStoreItem, resellerStoreForUser, updateStoreItemMargin, type MarginInput } from "@/server/storefront/store";

/** Changes the reseller's profit on a product in their store. */
export const PATCH = handler(async (request: Request, ctx: RouteContext<"/api/reseller/store/items/[id]">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("reseller");
  const { store } = await resellerStoreForUser(db, user.id);
  const { id } = await ctx.params;
  const input = await readJson(request, z.record(z.string(), z.unknown()));
  const item = await updateStoreItemMargin(db, store.id, id, input as MarginInput);
  return NextResponse.json({ ok: true, item });
});

/** Takes the product off the store. */
export const DELETE = handler(async (request: Request, ctx: RouteContext<"/api/reseller/store/items/[id]">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("reseller");
  const { store } = await resellerStoreForUser(db, user.id);
  const { id } = await ctx.params;
  await removeStoreItem(db, store.id, id);
  return NextResponse.json({ ok: true });
});
