import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { placeInput, savePlace } from "@/server/admin/admin";
import { adminHandler } from "@/server/admin/route";

/** Add a hostel or pickup point to a campus (D11). */
export const POST = adminHandler(async (request, admin, ctx: RouteContext<"/api/admin/campuses/[id]/places">) => {
  const { id } = await ctx.params;
  return savePlace(db, admin.id, id, null, await readJson(request, placeInput));
});
