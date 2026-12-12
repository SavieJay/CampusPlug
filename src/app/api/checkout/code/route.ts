import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { OTP_RULES, requestOtp } from "@/server/auth/otp";
import { db } from "@/server/db";
import { assertSameOrigin, clientIp, handler, jsonError, readJson } from "@/server/http";
import { smsProvider } from "@/server/providers/sms";

const body = z.object({ phone: z.string().trim().min(1).max(20) });

/** Sends the one-time code a buyer types at checkout to prove their phone (same limits as sign-in). */
export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const input = await readJson(request, body);
  const result = await requestOtp({ db, sms: smsProvider(), secret: env().AUTH_SECRET }, { phone: input.phone, purpose: "CHECKOUT", ip: clientIp(request) });
  if (!result.ok) {
    if (result.reason === "rate_limited") {
      const minutes = Math.ceil(result.retryAfterSeconds / 60);
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "rate_limited",
            message: result.retryAfterSeconds <= 60 ? `Wait ${result.retryAfterSeconds} seconds before asking for another code.` : `Too many codes. Try again in ${minutes} minutes.`,
            details: { retryAfterSeconds: result.retryAfterSeconds, fields: { buyerPhone: "Too many codes for this number" } },
          },
        },
        { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds) } },
      );
    }
    if (result.reason === "invalid_phone") {
      return jsonError("invalid_phone", "Enter a Nigerian phone number, e.g. 0803 123 4567", 422, { fields: { buyerPhone: "Enter a Nigerian phone number, e.g. 0803 123 4567" } });
    }
    return jsonError(result.reason, "We couldn't send the code. Please try again.", 502);
  }
  return NextResponse.json({ ok: true, phone: result.phone, resendInSeconds: OTP_RULES.resendCooldownSeconds });
});
