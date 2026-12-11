import { z } from "zod";
import { db } from "@/server/db";
import { readJson } from "@/server/http";
import { adminHandler } from "@/server/admin/route";
import { audit } from "@/server/admin/audit";
import { notifyRefund } from "@/server/orders/notify";
import { checkRefund, markRefundSentManually, setRefundAccountByAdmin } from "@/server/refunds/refunds";
import { notifyDeps, refundDeps } from "@/server/services";

const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("send"), bankCode: z.string().max(20), accountNumber: z.string().max(20) }).strict(),
  z.object({ action: z.literal("mark_sent"), note: z.string().max(300) }).strict(),
  z.object({ action: z.literal("check") }).strict(),
]);

/** Send a refund to an account, record one paid outside the app, or ask the provider about one in flight (D60). */
export const POST = adminHandler(async (request, admin, ctx: RouteContext<"/api/admin/refunds/[id]">) => {
  const { id } = await ctx.params;
  const body = await readJson(request, input);
  let outcome: string;
  if (body.action === "send") {
    outcome = (await setRefundAccountByAdmin(refundDeps(), admin.id, id, { bankCode: body.bankCode, accountNumber: body.accountNumber })).outcome;
  } else if (body.action === "mark_sent") {
    await markRefundSentManually(db, admin.id, id, body.note);
    outcome = "sent";
  } else {
    outcome = await checkRefund(refundDeps(), id);
    await audit(db, admin.id, "refund.check", { type: "Refund", id }, { outcome });
  }
  if (outcome === "sent" || outcome === "failed" || outcome === "reversed") {
    await notifyRefund(notifyDeps(), id).catch((err) => console.error("[refunds] notify failed:", (err as Error).message));
  }
  return { outcome };
});
