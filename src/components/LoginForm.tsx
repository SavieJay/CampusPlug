"use client";

import { useEffect, useRef, useState } from "react";
import { translator, type Locale, type MessageKey } from "@/lib/i18n";
import { formatNgPhone, normalizeNgPhone } from "@/lib/phone";
import { Alert, Button, Field, Input } from "./ui";

type ApiError = { code: string; message: string; details?: { retryAfterSeconds?: number; attemptsLeft?: number } };

async function post<T>(url: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; error: ApiError }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.ok) return { ok: true, data: json as T };
    return { ok: false, error: json.error ?? { code: "internal_error", message: "" } };
  } catch {
    return { ok: false, error: { code: "offline", message: "" } };
  }
}

export function LoginForm({ locale, next, whatsappEnabled }: { locale: Locale; next?: string; whatsappEnabled: boolean }) {
  const t = translator(locale);
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [normalized, setNormalized] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [channel, setChannel] = useState<"sms" | "whatsapp">("sms");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (step === "code") codeRef.current?.focus();
  }, [step]);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const id = setTimeout(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(id);
  }, [secondsLeft]);

  function errorText(e: ApiError): string {
    if (e.code === "offline") return t("common.offline");
    if (e.code === "rate_limited") return t("login.errors.rate_limited", { seconds: e.details?.retryAfterSeconds ?? 60 });
    if (e.code === "wrong_code") return t("login.errors.wrong_code", { attempts: e.details?.attemptsLeft ?? 0 });
    const key = `login.errors.${e.code}` as MessageKey;
    const text = t(key);
    return text === key ? t("common.tryAgain") : text;
  }

  async function sendCode(via: "sms" | "whatsapp" = channel) {
    setError(null);
    const n = normalizeNgPhone(phone);
    if (!n) {
      setError(t("login.errors.invalid_phone"));
      return;
    }
    setBusy(true);
    const res = await post<{ phone: string; resendInSeconds: number }>("/api/auth/otp/request", { phone: n, channel: via });
    setBusy(false);
    if (!res.ok) {
      setError(errorText(res.error));
      return;
    }
    setChannel(via);
    setNormalized(res.data.phone);
    setSecondsLeft(res.data.resendInSeconds);
    setCode("");
    setStep("code");
  }

  async function verify() {
    setError(null);
    if (!/^\d{6}$/.test(code)) {
      setError(t("login.errors.invalid_format"));
      return;
    }
    setBusy(true);
    const res = await post<{ redirectTo: string }>("/api/auth/otp/verify", { phone: normalized, code, next });
    if (!res.ok) {
      setBusy(false);
      setError(errorText(res.error));
      return;
    }
    window.location.assign(res.data.redirectTo);
  }

  if (step === "phone") {
    return (
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void sendCode("sms");
        }}
        className="space-y-4"
      >
        <Field label={t("login.phoneLabel")} hint={t("login.phoneHint")} htmlFor="phone" error={error ?? undefined}>
          <Input
            id="phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="0803 123 4567"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            aria-invalid={!!error}
            aria-describedby={error ? "phone-error" : "phone-hint"}
            required
          />
        </Field>
        <Button type="submit" block disabled={busy}>
          {busy ? t("common.loading") : t("login.sendCode")}
        </Button>
        {whatsappEnabled && (
          <Button type="button" variant="ghost" block disabled={busy} onClick={() => void sendCode("whatsapp")}>
            {t("login.sendViaWhatsApp")}
          </Button>
        )}
      </form>
    );
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void verify();
      }}
      className="space-y-4"
    >
      <Alert tone="success">{t("login.codeSentTo", { phone: normalized ? formatNgPhone(normalized) : phone })}</Alert>
      <Field label={t("login.codeLabel")} htmlFor="code" error={error ?? undefined}>
        <Input
          ref={codeRef}
          id="code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          className="text-center text-2xl tracking-[0.4em]"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          aria-invalid={!!error}
          aria-describedby={error ? "code-error" : undefined}
        />
      </Field>
      <Button type="submit" block disabled={busy || code.length !== 6}>
        {busy ? t("common.loading") : t("login.verify")}
      </Button>
      <div className="flex items-center justify-between text-sm">
        <button
          type="button"
          className="min-h-11 font-semibold text-brand-700 disabled:font-normal disabled:text-stone-500"
          disabled={secondsLeft > 0 || busy}
          onClick={() => void sendCode()}
        >
          {secondsLeft > 0 ? t("login.resendIn", { seconds: secondsLeft }) : t("login.resend")}
        </button>
        <button
          type="button"
          className="min-h-11 font-semibold text-stone-600"
          onClick={() => {
            setStep("phone");
            setError(null);
          }}
        >
          {t("login.changeNumber")}
        </button>
      </div>
    </form>
  );
}
