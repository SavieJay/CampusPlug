import { z } from "zod";
import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { saveCampus } from "@/server/admin/admin";
import { adminHandler } from "@/server/admin/route";

export const POST = adminHandler(async (request, admin) => saveCampus(db, admin.id, null, await readJson(request, z.unknown())));
