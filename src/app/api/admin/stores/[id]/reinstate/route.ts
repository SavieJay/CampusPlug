import { db } from "@/server/db";
import { adminHandler } from "@/server/admin/route";
import { reinstateStore } from "@/server/trust/moderation";

/** Put a taken-down store back up. */
export const POST = adminHandler(async (_request, admin, ctx: RouteContext<"/api/admin/stores/[id]/reinstate">) => {
  const { id } = await ctx.params;
  await reinstateStore(db, admin.id, id);
});
