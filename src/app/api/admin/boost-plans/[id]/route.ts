import { z } from "zod";
import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { saveBoostPlan } from "@/server/admin/admin";
import { adminHandler } from "@/server/admin/route";

export const PUT = adminHandler(async (request, admin, ctx: RouteContext<"/api/admin/boost-plans/[id]">) => {
  const { id } = await ctx.params;
  return saveBoostPlan(db, admin.id, id, await readJson(request, z.unknown()));
});
