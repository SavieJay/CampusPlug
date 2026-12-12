"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { translator, type Locale } from "@/lib/i18n";
import { api } from "../api";
import { Alert, Button, Field, Input, Select } from "../ui";

type Bank = { code: string; name: string };
type Step = "details" | "confirm" | "code";
export type SavedAccount = { bankName: string; accountNumber: string; accountName: string };

type Endpoints = { resolve: string; code: string; save: string };
const PAYOUT_ENDPOINTS: Endpoints = { resolve: "/api/payouts/bank-account/resolve", code: "/api/payouts/bank-account/code", save: "/api/payouts/bank-account" };

/**
 * Adds or changes the account payouts go to: name enquiry first (so the user sees whose account it is),
 * then an SMS code to their own phone (D55). Buyers use the same steps for where a refund goes (D60).
 */
export function BankAccountForm({
  banks,
  phoneHint,
  onCancel,
  onSaved,
  endpoints = PAYOUT_ENDPOINTS,
  why = "To keep your earnings safe",
  saveLabel = "Save bank account",
  locale = "en",
}: {
  banks: Bank[];
  phoneHint: string;
  onCancel?: () => void;
  onSaved: (account: SavedAccount) => void;
  endpoints?: Endpoints;
  why?: string;
  saveLabel?: string;
  /** The buyer's language on the refund form; payouts stay English. */
  locale?: Locale;
}) {
  const t = translator(locale);
  const router = useRouter();
  const [step, setStep] = useState<Step>("details");
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  function fail(err: { message: string; details?: { fields?: Record<string, string> } }) {
    setFields(err.details?.fields ?? {});
    setError(err.details?.fields ? null : err.message);
  }

  async function check(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    const res = await api<{ accountName: string }>(endpoints.resolve, { method: "POST", json: { bankCode, accountNumber } });
    setBusy(false);
    if (!res.ok) return fail(res.error);
    setAccountName(res.data.accountName);
    setStep("confirm");
  }

  async function sendCode() {
    setBusy(true);
    setError(null);
    const res = await api(endpoints.code, { method: "POST" });
    setBusy(false);
    if (!res.ok) return fail(res.error);
    setStep("code");
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    const res = await api(endpoints.save, { method: "POST", json: { bankCode, accountNumber, otpCode } });
    setBusy(false);
    if (!res.ok) return fail(res.error);
    onSaved({ bankName: bankName ?? "", accountNumber: accountNumber.replace(/\s/g, ""), accountName: accountName ?? "" });
    router.refresh();
  }

  const bankName = banks.find((b) => b.code === bankCode)?.name;

  return (
    <div className="space-y-3">
      {step === "details" && (
        <form onSubmit={(e) => void check(e)} className="space-y-3">
          <Field label={t("bank.bank")} htmlFor="bankCode" error={fields.bankCode}>
            <Select id="bankCode" value={bankCode} onChange={(e) => setBankCode(e.target.value)} aria-invalid={fields.bankCode ? true : undefined}>
              <option value="">{t("bank.choose")}</option>
              {banks.map((b) => (
                <option key={b.code} value={b.code}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("bank.accountNumber")} htmlFor="accountNumber" error={fields.accountNumber} hint={t("bank.accountHint")}>
            <Input
              id="accountNumber"
              inputMode="numeric"
              autoComplete="off"
              maxLength={13}
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value)}
              aria-invalid={fields.accountNumber ? true : undefined}
              className="font-mono"
            />
          </Field>
          {error && <Alert tone="error">{error}</Alert>}
          <div className="flex gap-2">
            {onCancel && (
              <Button type="button" variant="secondary" onClick={onCancel}>
                {t("bank.cancel")}
              </Button>
            )}
            <Button type="submit" className="flex-1" disabled={busy || !bankCode || accountNumber.replace(/\s/g, "").length !== 10}>
              {busy ? t("bank.checking") : t("bank.check")}
            </Button>
          </div>
        </form>
      )}

      {step !== "details" && (
        <div className="rounded-xl bg-brand-50 p-3 ring-1 ring-brand-200">
          <p className="text-sm text-stone-600">
            {bankName} · <span className="font-mono">{accountNumber.replace(/\s/g, "")}</span>
          </p>
          <p className="font-bold" data-testid="resolved-account-name">
            {accountName}
          </p>
        </div>
      )}

      {step === "confirm" && (
        <>
          <p className="text-sm text-stone-700">{t("bank.confirm", { why, phone: phoneHint })}</p>
          {error && <Alert tone="error">{error}</Alert>}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setStep("details")}>
              {t("bank.change")}
            </Button>
            <Button type="button" className="flex-1" disabled={busy} onClick={() => void sendCode()}>
              {busy ? t("bank.sending") : t("bank.sendCode")}
            </Button>
          </div>
        </>
      )}

      {step === "code" && (
        <form onSubmit={(e) => void save(e)} className="space-y-3">
          <Field label={t("bank.codeLabel")} htmlFor="otpCode" error={fields.otpCode} hint={t("bank.codeHint", { phone: phoneHint })}>
            <Input
              id="otpCode"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value)}
              aria-invalid={fields.otpCode ? true : undefined}
              className="font-mono text-lg tracking-widest"
            />
          </Field>
          {error && <Alert tone="error">{error}</Alert>}
          <Button type="submit" block disabled={busy || otpCode.length !== 6}>
            {busy ? t("bank.saving") : saveLabel}
          </Button>
          <Button type="button" variant="ghost" block disabled={busy} onClick={() => void sendCode()}>
            {t("bank.resend")}
          </Button>
        </form>
      )}
    </div>
  );
}
