import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { OTP_RULES, requestOtp } from "@/server/auth/otp";
import { db } from "@/server/db";
import { assertSameOrigin, clientIp, handler, jsonError, readJson } from "@/server/http";
import { smsProvider } from "@/server/providers/sms";

const body = z.object({
  phone: z.string().min(7).max(20),
  channel: z.enum(["sms", "whatsapp"]).default("sms"),
});

export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const input = await readJson(request, body);
  const e = env();
  if (input.channel === "whatsapp" && !e.WHATSAPP_OTP_ENABLED) {
    return jsonError("channel_unavailable", "WhatsApp codes aren't available right now", 400);
  }

  const result = await requestOtp(
    { db, sms: smsProvider(), secret: e.AUTH_SECRET },
    { phone: input.phone, purpose: "LOGIN", channel: input.channel, ip: clientIp(request) },
  );

  if (!result.ok) {
    if (result.reason === "rate_limited") {
      return NextResponse.json(
        { ok: false, error: { code: "rate_limited", message: "Too many codes requested", details: { retryAfterSeconds: result.retryAfterSeconds } } },
        { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds) } },
      );
    }
    const status = result.reason === "send_failed" ? 502 : 400;
    return jsonError(result.reason, result.reason.replace(/_/g, " "), status);
  }

  return NextResponse.json({
    ok: true,
    phone: result.phone,
    expiresAt: result.expiresAt.toISOString(),
    resendAvailableAt: result.resendAvailableAt.toISOString(),
    resendInSeconds: OTP_RULES.resendCooldownSeconds,
  });
});
