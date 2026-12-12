import { NextResponse } from "next/server";
import { z } from "zod";
import { ORDER_STATUS_LABEL } from "@/lib/order-quote";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { assertSameOrigin, handler, readJson, requireApiArea } from "@/server/http";
import { transitionOrder } from "@/server/orders/fulfilment";
import { notifyTransition } from "@/server/orders/notify";
import { runnerForUser } from "@/server/orders/views";
import { fulfilmentDeps, notifyDeps } from "@/server/services";

const body = z.object({ code: z.string().trim().min(1, "Enter the buyer's 6-digit code").max(10) }).strict();

/** A runner hands an order over: the buyer's delivery code is the only thing a runner can enter (D54). */
export const POST = handler(async (request: Request, ctx: RouteContext<"/api/runner/orders/[id]">) => {
  assertSameOrigin(request);
  const user = await requireApiArea("runner");
  const runner = await runnerForUser(db, user.id);
  if (!runner?.isApproved) throw new AppError("forbidden", "Your runner profile isn't approved yet", 403);
  const { id } = await ctx.params;
  const { code } = await readJson(request, body);
  const t = await transitionOrder(fulfilmentDeps(), id, "deliver_with_code", { kind: "runner", runnerId: runner.id, userId: user.id }, { code });
  await notifyTransition(notifyDeps(), t).catch((err) => console.error("[orders] notify failed:", (err as Error).message));
  return NextResponse.json({ ok: true, status: t.to, statusLabel: ORDER_STATUS_LABEL[t.to] });
});
