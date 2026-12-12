import { z } from "zod";
import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { saveCampus } from "@/server/admin/admin";
import { adminHandler } from "@/server/admin/route";

export const PUT = adminHandler(async (request, admin, ctx: RouteContext<"/api/admin/campuses/[id]">) => {
  const { id } = await ctx.params;
  return saveCampus(db, admin.id, id, await readJson(request, z.unknown()));
});
