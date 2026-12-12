import { adminHandler } from "@/server/admin/route";
import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { notifyAccountReview } from "@/server/orders/notify";
import { accountReviewDecisionInput, decideAccountReview } from "@/server/payouts/account-names";
import { notifyDeps } from "@/server/services";

/** Approve or turn down a supplier's payout account that isn't in their verified name (D72). */
export const POST = adminHandler(async (request, admin, ctx: RouteContext<"/api/admin/bank-accounts/[id]">) => {
  const { id } = await ctx.params;
  const result = await decideAccountReview(db, admin.id, id, await readJson(request, accountReviewDecisionInput));
  await notifyAccountReview(notifyDeps(), result.userId, result.status).catch((err) => console.error("[bank-account] notify failed:", (err as Error).message));
  return { status: result.status };
});
