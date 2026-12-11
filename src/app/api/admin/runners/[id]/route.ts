import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { decideRunner, runnerDecisionInput } from "@/server/admin/admin";
import { adminHandler } from "@/server/admin/route";

/** Approve or turn down someone who asked to be a runner (D54). */
export const POST = adminHandler(async (request, admin, ctx: RouteContext<"/api/admin/runners/[id]">) => {
  const { id } = await ctx.params;
  await decideRunner(db, admin.id, id, await readJson(request, runnerDecisionInput));
});
