import { z } from "zod";
import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { saveBoostPlan } from "@/server/admin/admin";
import { adminHandler } from "@/server/admin/route";

export const POST = adminHandler(async (request, admin) => saveBoostPlan(db, admin.id, null, await readJson(request, z.unknown())));
