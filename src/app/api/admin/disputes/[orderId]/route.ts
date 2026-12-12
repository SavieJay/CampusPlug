import { readJson } from "@/server/http";
import { adminHandler } from "@/server/admin/route";
import { notifyDispute } from "@/server/orders/notify";
import { fulfilmentDeps, notifyDeps } from "@/server/services";
import { resolveDispute, resolveDisputeInput } from "@/server/trust/disputes";

/** Decide a dispute: release, partial refund or full refund (D59). */
export const POST = adminHandler(async (request, admin, ctx: RouteContext<"/api/admin/disputes/[orderId]">) => {
  const { orderId } = await ctx.params;
  const change = await resolveDispute(fulfilmentDeps(), admin.id, orderId, await readJson(request, resolveDisputeInput));
  await notifyDispute(notifyDeps(), change).catch((err) => console.error("[disputes] notify failed:", (err as Error).message));
  return { status: change.to, refundKobo: change.refundKobo };
});
