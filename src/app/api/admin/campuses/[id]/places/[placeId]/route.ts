import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { placeInput, savePlace } from "@/server/admin/admin";
import { adminHandler } from "@/server/admin/route";

/** Rename a hostel or pickup point, or switch it off. */
export const PUT = adminHandler(async (request, admin, ctx: RouteContext<"/api/admin/campuses/[id]/places/[placeId]">) => {
  const { id, placeId } = await ctx.params;
  return savePlace(db, admin.id, id, placeId, await readJson(request, placeInput));
});
