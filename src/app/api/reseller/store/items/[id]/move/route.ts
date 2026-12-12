import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { moveStoreItem, resellerStoreForUser } from "@/server/storefront/store";

const body = z.object({ direction: z.enum(["up", "down"]) });

/** Moves a product one place up or down in the store. */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/reseller/store/items/[id]/move">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("reseller");
  const { store } = await resellerStoreForUser(db, user.id);
  const { id } = await ctx.params;
  const { direction } = await readJson(request, body);
  await moveStoreItem(db, store.id, id, direction);
  return NextResponse.json({ ok: true });
});
