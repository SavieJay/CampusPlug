import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { adminHandler } from "@/server/admin/route";
import { notifyKycDecision } from "@/server/orders/notify";
import { notifyDeps } from "@/server/services";
import { decideKyc, kycDecisionInput } from "@/server/trust/kyc";

/** Approve or reject an identity check the provider couldn't settle (D65). */
export const POST = adminHandler(async (request, admin, ctx: RouteContext<"/api/admin/kyc/[id]">) => {
  const { id } = await ctx.params;
  const result = await decideKyc(db, admin.id, id, await readJson(request, kycDecisionInput));
  await notifyKycDecision(notifyDeps(), result.userId, result.status).catch((err) => console.error("[kyc] notify failed:", (err as Error).message));
  return { status: result.status };
});
