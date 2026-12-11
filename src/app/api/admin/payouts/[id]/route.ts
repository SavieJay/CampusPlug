import { db } from "@/server/db";
import { audit } from "@/server/admin/audit";
import { adminHandler } from "@/server/admin/route";
import { notifyPayout } from "@/server/orders/notify";
import { checkPayout } from "@/server/payouts/payouts";
import { notifyDeps, payoutDeps } from "@/server/services";

/** Ask the provider about a payout now, instead of waiting for the next reconciliation. */
export const POST = adminHandler(async (_request, admin, ctx: RouteContext<"/api/admin/payouts/[id]">) => {
  const { id } = await ctx.params;
  const outcome = await checkPayout(payoutDeps(), id);
  await audit(db, admin.id, "payout.check", { type: "Payout", id }, { outcome });
  if (outcome === "paid" || outcome === "failed" || outcome === "reversed") {
    await notifyPayout(notifyDeps(), id).catch((err) => console.error("[payouts] notify failed:", (err as Error).message));
  }
  return { outcome };
});
