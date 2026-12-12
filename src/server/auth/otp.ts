import { hmac, randomNumericCode, safeEqualHex } from "@/lib/crypto";
import { normalizeNgPhone, type NgPhone } from "@/lib/phone";
import type { OtpPurpose } from "@/generated/prisma/enums";
import type { DbLike } from "@/server/db";
import type { SmsChannel, SmsProvider } from "@/server/providers/sms";

export const OTP_RULES = {
  codeLength: 6,
  ttlSeconds: 10 * 60,
  maxAttempts: 5,
  resendCooldownSeconds: 60,
  maxPerPhonePerHour: 5,
  maxPerIpPerHour: 20,
} as const;

export interface OtpDeps {
  db: DbLike;
  sms: SmsProvider;
  secret: string;
  now?: () => Date;
  /** Injectable for tests; defaults to a cryptographically random code. */
  generateCode?: () => string;
}

export type RequestOtpResult =
  | { ok: true; phone: NgPhone; expiresAt: Date; resendAvailableAt: Date }
  | { ok: false; reason: "invalid_phone" | "channel_unavailable" | "send_failed" }
  | { ok: false; reason: "rate_limited"; retryAfterSeconds: number };

export type VerifyOtpResult =
  | { ok: true; phone: NgPhone }
  | { ok: false; reason: "invalid_phone" | "invalid_format" | "expired" | "too_many_attempts" }
  | { ok: false; reason: "wrong_code"; attemptsLeft: number };

const HOUR_MS = 60 * 60 * 1000;

function codeHash(secret: string, phone: string, purpose: OtpPurpose, code: string) {
  return hmac(secret, "otp", `${phone}:${purpose}:${code}`);
}

export function hashIp(secret: string, ip: string | null | undefined): string | null {
  return ip ? hmac(secret, "ip", ip) : null;
}

export function otpMessage(code: string, purpose: OtpPurpose): string {
  const what =
    purpose === "CHECKOUT"
      ? "to confirm your order"
      : purpose === "ORDER_ACCESS"
        ? "to view your order"
        : purpose === "BANK_ACCOUNT"
          ? "to change where your CampusPlug earnings are paid. If you didn't ask for this, ignore it"
          : purpose === "REFUND_ACCOUNT"
            ? "to choose the bank account your CampusPlug refund goes to. If you didn't ask for this, ignore it"
            : "to sign in";
  return `${code} is your CampusPlug code ${what}. It expires in 10 minutes. Never share it, not even with a seller.`;
}

export async function requestOtp(
  deps: OtpDeps,
  input: { phone: string; purpose: OtpPurpose; channel?: SmsChannel; ip?: string | null },
): Promise<RequestOtpResult> {
  const phone = normalizeNgPhone(input.phone);
  if (!phone) return { ok: false, reason: "invalid_phone" };
  const channel = input.channel ?? "sms";
  if (channel === "whatsapp" && !deps.sms.supportsWhatsApp) return { ok: false, reason: "channel_unavailable" };

  const { db, secret } = deps;
  const now = deps.now?.() ?? new Date();
  const ipHash = hashIp(secret, input.ip);
  const hourAgo = new Date(now.getTime() - HOUR_MS);

  // Resend cooldown per phone + purpose.
  const last = await db.otpChallenge.findFirst({
    where: { phone, purpose: input.purpose },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (last) {
    const nextAllowed = last.createdAt.getTime() + OTP_RULES.resendCooldownSeconds * 1000;
    if (nextAllowed > now.getTime()) {
      return { ok: false, reason: "rate_limited", retryAfterSeconds: Math.ceil((nextAllowed - now.getTime()) / 1000) };
    }
  }

  // Hourly caps per phone and purpose, and per IP. Per purpose so that someone requesting sign-in codes for a
  // victim's number can't also block their checkout, bank account or refund codes (security review, M7).
  const recentForPhone = await db.otpChallenge.findMany({
    where: { phone, purpose: input.purpose, createdAt: { gt: hourAgo } },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  if (recentForPhone.length >= OTP_RULES.maxPerPhonePerHour) {
    return { ok: false, reason: "rate_limited", retryAfterSeconds: retryAfter(recentForPhone[0].createdAt, now) };
  }
  if (ipHash) {
    const recentForIp = await db.otpChallenge.findMany({
      where: { ipHash, createdAt: { gt: hourAgo } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
      take: OTP_RULES.maxPerIpPerHour,
    });
    if (recentForIp.length >= OTP_RULES.maxPerIpPerHour) {
      return { ok: false, reason: "rate_limited", retryAfterSeconds: retryAfter(recentForIp[0].createdAt, now) };
    }
  }

  const code = deps.generateCode?.() ?? randomNumericCode(OTP_RULES.codeLength);
  const expiresAt = new Date(now.getTime() + OTP_RULES.ttlSeconds * 1000);

  // Only the newest code for a phone + purpose is valid.
  await db.otpChallenge.updateMany({
    where: { phone, purpose: input.purpose, consumedAt: null, expiresAt: { gt: now } },
    data: { expiresAt: now },
  });
  const challenge = await db.otpChallenge.create({
    data: {
      phone,
      purpose: input.purpose,
      channel: channel === "whatsapp" ? "WHATSAPP" : "SMS",
      codeHash: codeHash(secret, phone, input.purpose, code),
      maxAttempts: OTP_RULES.maxAttempts,
      expiresAt,
      ipHash,
      createdAt: now,
    },
    select: { id: true },
  });

  try {
    await deps.sms.send({ to: phone, body: otpMessage(code, input.purpose), channel, transactional: true, otpCode: code });
  } catch (err) {
    // Keep the row (it still counts toward rate limits) but make it unusable.
    await db.otpChallenge.update({ where: { id: challenge.id }, data: { expiresAt: now } });
    console.error(`[otp] send failed via ${deps.sms.name}:`, (err as Error).message);
    return { ok: false, reason: "send_failed" };
  }

  return {
    ok: true,
    phone,
    expiresAt,
    resendAvailableAt: new Date(now.getTime() + OTP_RULES.resendCooldownSeconds * 1000),
  };
}

export async function verifyOtp(
  deps: Omit<OtpDeps, "sms">,
  input: { phone: string; purpose: OtpPurpose; code: string },
): Promise<VerifyOtpResult> {
  const phone = normalizeNgPhone(input.phone);
  if (!phone) return { ok: false, reason: "invalid_phone" };
  const code = String(input.code ?? "").replace(/\s/g, "");
  if (!new RegExp(`^\\d{${OTP_RULES.codeLength}}$`).test(code)) return { ok: false, reason: "invalid_format" };

  const { db, secret } = deps;
  const now = deps.now?.() ?? new Date();

  const challenge = await db.otpChallenge.findFirst({
    where: { phone, purpose: input.purpose, consumedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!challenge || challenge.expiresAt <= now) return { ok: false, reason: "expired" };
  if (challenge.attempts >= challenge.maxAttempts) return { ok: false, reason: "too_many_attempts" };

  // Count the attempt before comparing, atomically, so parallel guesses cannot exceed maxAttempts.
  const counted = await db.otpChallenge.updateMany({
    where: { id: challenge.id, consumedAt: null, attempts: { lt: challenge.maxAttempts } },
    data: { attempts: { increment: 1 } },
  });
  if (counted.count === 0) return { ok: false, reason: "too_many_attempts" };

  const matches = safeEqualHex(codeHash(secret, phone, input.purpose, code), challenge.codeHash);
  if (!matches) {
    const attemptsLeft = Math.max(0, challenge.maxAttempts - (challenge.attempts + 1));
    return attemptsLeft === 0 ? { ok: false, reason: "too_many_attempts" } : { ok: false, reason: "wrong_code", attemptsLeft };
  }

  const consumed = await db.otpChallenge.updateMany({
    where: { id: challenge.id, consumedAt: null },
    data: { consumedAt: now },
  });
  if (consumed.count === 0) return { ok: false, reason: "expired" }; // used by a concurrent request
  return { ok: true, phone };
}

function retryAfter(oldest: Date, now: Date): number {
  return Math.max(1, Math.ceil((oldest.getTime() + HOUR_MS - now.getTime()) / 1000));
}
