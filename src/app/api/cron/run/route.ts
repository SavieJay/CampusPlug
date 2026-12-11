import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { handler, jsonError } from "@/server/http";
import { runScheduledJobs } from "@/server/jobs";
import { notifyDeps, paymentDeps } from "@/server/services";

/**
 * Runs the scheduled jobs once, for hosts without a long-running worker (Vercel Cron, a cron service).
 * Call it every minute with `Authorization: Bearer <CRON_SECRET>`. Off unless CRON_SECRET is set.
 */
export const POST = handler(async (request: Request) => {
  const secret = env().CRON_SECRET;
  if (!secret) return jsonError("not_found", "Not found", 404);
  const given = Buffer.from(request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "");
  const expected = Buffer.from(secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return jsonError("unauthorized", "Unauthorized", 401);
  const result = await runScheduledJobs({ ...paymentDeps(), secret: env().AUTH_SECRET, notify: notifyDeps() });
  return NextResponse.json({ ok: true, ...result });
});
