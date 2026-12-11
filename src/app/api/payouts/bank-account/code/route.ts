import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { requestOtp } from "@/server/auth/otp";
import { db } from "@/server/db";
import { assertSameOrigin, clientIp, handler, jsonError, requireApiEarner } from "@/server/http";
import { smsProvider } from "@/server/providers/sms";

/** Texts a code to the signed-in user's own phone before their payout account can change (D55). */
export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const user = await requireApiEarner();
  const result = await requestOtp({ db, sms: smsProvider(), secret: env().AUTH_SECRET }, { phone: user.phone, purpose: "BANK_ACCOUNT", ip: clientIp(request) });
  if (!result.ok) {
    if (result.reason === "rate_limited") {
      return jsonError("rate_limited", `Wait ${result.retryAfterSeconds} seconds before asking for another code.`, 429, { retryAfterSeconds: result.retryAfterSeconds });
    }
    return jsonError(result.reason, "We couldn't send the code just now. Please try again.", result.reason === "send_failed" ? 502 : 400);
  }
  return NextResponse.json({ ok: true, resendAvailableAt: result.resendAvailableAt.toISOString() });
});
