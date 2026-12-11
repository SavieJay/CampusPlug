import { z } from "zod";
import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { updatePlatformConfig } from "@/server/admin/admin";
import { adminHandler } from "@/server/admin/route";

/** Fees, limits and timers (new orders use them; existing orders keep theirs). */
export const PUT = adminHandler(async (request, admin) => updatePlatformConfig(db, admin.id, await readJson(request, z.unknown())));
