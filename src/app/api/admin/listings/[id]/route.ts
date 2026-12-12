import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { adminHandler } from "@/server/admin/route";
import { decideListing, listingDecisionInput } from "@/server/trust/moderation";

/** Approve or reject a listing the prohibited-items screen held (D27). */
export const POST = adminHandler(async (request, admin, ctx: RouteContext<"/api/admin/listings/[id]">) => {
  const { id } = await ctx.params;
  return decideListing(db, admin.id, id, await readJson(request, listingDecisionInput));
});
