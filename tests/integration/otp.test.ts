import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { OTP_RULES, requestOtp, verifyOtp, type OtpDeps } from "@/server/auth/otp";
import { createDbClient } from "@/server/db";
import { clearMockOutbox, latestMockMessageTo, MockSmsProvider } from "@/server/providers/sms/mock";
import type { SmsProvider } from "@/server/providers/sms";
import { randomPhone } from "../support/factories";

const db = createDbClient();
const secret = process.env.AUTH_SECRET!;
afterAll(() => db.$disconnect());

/** A controllable clock so cooldowns and expiry can be tested without waiting. */
function clock(start = new Date("2026-12-09T10:00:00Z")) {
  let t = start.getTime();
  return { now: () => new Date(t), advance: (seconds: number) => (t += seconds * 1000) };
}

function deps(c = clock(), sms: SmsProvider = new MockSmsProvider(false)): OtpDeps & { c: ReturnType<typeof clock> } {
  return { db, sms, secret, now: c.now, c };
}

beforeEach(() => clearMockOutbox());

describe("requesting a code", () => {
  it("sends a 6-digit code and stores only its hash", async () => {
    const phone = randomPhone();
    const d = deps();
    const res = await requestOtp(d, { phone: "0" + phone.slice(4), purpose: "LOGIN" });
    expect(res.ok).toBe(true);

    const sms = latestMockMessageTo(phone);
    expect(sms?.body).toMatch(/^\d{6} is your CampusPlug code/);
    const row = await db.otpChallenge.findFirstOrThrow({ where: { phone } });
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.codeHash).not.toContain(sms!.otpCode!);
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(OTP_RULES.ttlSeconds * 1000);
  });

  it("rejects invalid numbers without touching the database", async () => {
    const before = await db.otpChallenge.count();
    expect(await requestOtp(deps(), { phone: "12345", purpose: "LOGIN" })).toEqual({ ok: false, reason: "invalid_phone" });
    expect(await db.otpChallenge.count()).toBe(before);
  });

  it("enforces the resend cooldown", async () => {
    const phone = randomPhone();
    const d = deps();
    expect((await requestOtp(d, { phone, purpose: "LOGIN" })).ok).toBe(true);
    d.c.advance(30);
    const second = await requestOtp(d, { phone, purpose: "LOGIN" });
    expect(second).toEqual({ ok: false, reason: "rate_limited", retryAfterSeconds: 30 });
    d.c.advance(30);
    expect((await requestOtp(d, { phone, purpose: "LOGIN" })).ok).toBe(true);
  });

  it("caps codes per phone per hour, for each purpose on its own", async () => {
    const phone = randomPhone();
    const d = deps();
    for (let i = 0; i < OTP_RULES.maxPerPhonePerHour; i++) {
      expect((await requestOtp(d, { phone, purpose: "LOGIN" })).ok).toBe(true);
      d.c.advance(OTP_RULES.resendCooldownSeconds);
    }
    const blocked = await requestOtp(d, { phone, purpose: "LOGIN" });
    expect(blocked.ok).toBe(false);
    expect(blocked.ok === false && blocked.reason).toBe("rate_limited");
    // Sign-in codes used up (say, by someone else) don't block a checkout code for the same number.
    expect((await requestOtp(d, { phone, purpose: "CHECKOUT" })).ok).toBe(true);
    d.c.advance(3600);
    expect((await requestOtp(d, { phone, purpose: "LOGIN" })).ok).toBe(true);
  });

  it("caps codes per IP per hour across different phones", async () => {
    const d = deps();
    const ip = `203.0.113.${Math.floor(Math.random() * 250)}`;
    for (let i = 0; i < OTP_RULES.maxPerIpPerHour; i++) {
      expect((await requestOtp(d, { phone: randomPhone(), purpose: "LOGIN", ip })).ok).toBe(true);
    }
    const blocked = await requestOtp(d, { phone: randomPhone(), purpose: "LOGIN", ip });
    expect(blocked.ok === false && blocked.reason).toBe("rate_limited");
    // A different IP is unaffected.
    expect((await requestOtp(d, { phone: randomPhone(), purpose: "LOGIN", ip: "198.51.100.7" })).ok).toBe(true);
  });

  it("stores a hash of the IP, never the IP itself", async () => {
    const phone = randomPhone();
    await requestOtp(deps(), { phone, purpose: "LOGIN", ip: "192.0.2.44" });
    const row = await db.otpChallenge.findFirstOrThrow({ where: { phone } });
    expect(row.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.ipHash).not.toContain("192.0.2.44");
  });

  it("reports send failures and leaves no usable code", async () => {
    const phone = randomPhone();
    const failing: SmsProvider = { name: "down", supportsWhatsApp: false, send: async () => Promise.reject(new Error("gateway down")) };
    const d = deps(clock(), failing);
    expect(await requestOtp(d, { phone, purpose: "LOGIN" })).toEqual({ ok: false, reason: "send_failed" });
    expect(await verifyOtp(d, { phone, purpose: "LOGIN", code: "000000" })).toEqual({ ok: false, reason: "expired" });
  });

  it("refuses WhatsApp on a provider that cannot send it", async () => {
    const smsOnly: SmsProvider = { name: "sms-only", supportsWhatsApp: false, send: async () => ({ provider: "x", providerMessageId: null }) };
    expect(await requestOtp(deps(clock(), smsOnly), { phone: randomPhone(), purpose: "LOGIN", channel: "whatsapp" })).toEqual({
      ok: false,
      reason: "channel_unavailable",
    });
  });
});

describe("verifying a code", () => {
  async function issue(d: ReturnType<typeof deps>, phone = randomPhone()) {
    await requestOtp(d, { phone, purpose: "LOGIN" });
    return { phone, code: latestMockMessageTo(phone)!.otpCode! };
  }

  it("accepts the right code once", async () => {
    const d = deps();
    const { phone, code } = await issue(d);
    expect(await verifyOtp(d, { phone, purpose: "LOGIN", code })).toEqual({ ok: true, phone });
    expect(await verifyOtp(d, { phone, purpose: "LOGIN", code })).toEqual({ ok: false, reason: "expired" });
  });

  it("accepts any accepted phone format and spaces in the code", async () => {
    const d = deps();
    const { phone, code } = await issue(d);
    const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
    expect((await verifyOtp(d, { phone: phone.replace("+234", "0"), purpose: "LOGIN", code: spaced })).ok).toBe(true);
  });

  it("is bound to the purpose", async () => {
    const d = deps();
    const { phone, code } = await issue(d);
    expect((await verifyOtp(d, { phone, purpose: "CHECKOUT", code })).ok).toBe(false);
  });

  it("counts wrong attempts and locks after the limit, even for the right code", async () => {
    const d = deps();
    const { phone, code } = await issue(d);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let left = OTP_RULES.maxAttempts - 1; left > 0; left--) {
      expect(await verifyOtp(d, { phone, purpose: "LOGIN", code: wrong })).toEqual({ ok: false, reason: "wrong_code", attemptsLeft: left });
    }
    expect(await verifyOtp(d, { phone, purpose: "LOGIN", code: wrong })).toEqual({ ok: false, reason: "too_many_attempts" });
    expect(await verifyOtp(d, { phone, purpose: "LOGIN", code })).toEqual({ ok: false, reason: "too_many_attempts" });
  });

  it("does not let parallel guesses exceed the attempt limit", async () => {
    const d = deps();
    const { phone, code } = await issue(d);
    const wrong = code === "000000" ? "111111" : "000000";
    await Promise.all(Array.from({ length: 12 }, () => verifyOtp(d, { phone, purpose: "LOGIN", code: wrong })));
    const row = await db.otpChallenge.findFirstOrThrow({ where: { phone }, orderBy: { createdAt: "desc" } });
    expect(row.attempts).toBeLessThanOrEqual(OTP_RULES.maxAttempts);
  });

  it("expires after the TTL", async () => {
    const d = deps();
    const { phone, code } = await issue(d);
    d.c.advance(OTP_RULES.ttlSeconds + 1);
    expect(await verifyOtp(d, { phone, purpose: "LOGIN", code })).toEqual({ ok: false, reason: "expired" });
  });

  it("only the newest code works after a resend", async () => {
    const d = deps();
    const first = await issue(d);
    d.c.advance(OTP_RULES.resendCooldownSeconds);
    const second = await issue(d, first.phone);
    if (first.code !== second.code) {
      expect((await verifyOtp(d, { phone: first.phone, purpose: "LOGIN", code: first.code })).ok).toBe(false);
    }
    expect((await verifyOtp(d, { phone: first.phone, purpose: "LOGIN", code: second.code })).ok).toBe(true);
  });

  it("rejects malformed codes without spending an attempt", async () => {
    const d = deps();
    const { phone } = await issue(d);
    expect(await verifyOtp(d, { phone, purpose: "LOGIN", code: "12ab56" })).toEqual({ ok: false, reason: "invalid_format" });
    const row = await db.otpChallenge.findFirstOrThrow({ where: { phone } });
    expect(row.attempts).toBe(0);
  });
});
