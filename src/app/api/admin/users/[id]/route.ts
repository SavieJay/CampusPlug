import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { userAction, userActionInput } from "@/server/admin/admin";
import { adminHandler } from "@/server/admin/route";

/** Suspend or reactivate an account, or mark it a verified student. */
export const POST = adminHandler(async (request, admin, ctx: RouteContext<"/api/admin/users/[id]">) => {
  const { id } = await ctx.params;
  await userAction(db, admin.id, id, await readJson(request, userActionInput));
});
