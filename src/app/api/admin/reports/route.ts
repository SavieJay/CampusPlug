import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { adminHandler } from "@/server/admin/route";
import { decideReports, reportDecisionInput } from "@/server/trust/moderation";

/** Dismiss the reports on a product or store, remove the product, or take the store down (D63). */
export const POST = adminHandler(async (request, admin) => decideReports(db, admin.id, await readJson(request, reportDecisionInput)));
