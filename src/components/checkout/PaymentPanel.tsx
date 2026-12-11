"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { formatNaira, type Kobo } from "@/lib/money";
import { api } from "../api";
import { Alert, Button, Card } from "../ui";

export type PaymentPanelProps = {
  accountNumber: string;
  bankName: string;
  accountName: string;
  amountKobo: Kobo;
  expiresAt: string;
  /** POST here for "I've sent the money" (asks the provider now). */
  checkUrl: string;
  /** Test mode only: the payment reference for the "pretend to pay" button. */
  testReference: string | null;
};

const POLL_MS = 6_000;

function remaining(expiresAt: string) {
  return Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
}

/**
 * The account to pay into, the exact amount and a countdown. The page refreshes itself every few
 * seconds while it is open, so it flips to "Paid" as soon as the provider tells us.
 */
export function PaymentPanel(p: PaymentPanelProps) {
  const router = useRouter();
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [copied, setCopied] = useState<"account" | "amount" | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);

  useEffect(() => {
    const tick = () => setSecondsLeft(remaining(p.expiresAt));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [p.expiresAt]);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [router]);

  async function copy(what: "account" | "amount", text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setMessage({ tone: "info", text: `Copy it by hand: ${text}` });
    }
  }

  async function check() {
    setBusy(true);
    setMessage(null);
    const res = await api<{ status: string }>(p.checkUrl, { method: "POST" });
    setBusy(false);
    if (!res.ok) {
      setMessage({ tone: "error", text: res.error.message });
      return;
    }
    if (res.data.status === "PENDING_PAYMENT") {
      setMessage({ tone: "info", text: "We haven't received it yet. Transfers can take a few minutes; this page updates by itself." });
    }
    router.refresh();
  }

  async function pretendToPay() {
    setBusy(true);
    setMessage(null);
    const res = await api("/api/dev/payments/simulate", { method: "POST", json: { reference: p.testReference } });
    setBusy(false);
    if (!res.ok) setMessage({ tone: "error", text: res.error.message });
    router.refresh();
  }

  const expired = secondsLeft === 0;
  const mm = secondsLeft === null ? "--" : String(Math.floor(secondsLeft / 60));
  const ss = secondsLeft === null ? "--" : String(secondsLeft % 60).padStart(2, "0");
  const nairaPlain = (p.amountKobo / 100).toFixed(p.amountKobo % 100 === 0 ? 0 : 2);

  return (
    <Card className="space-y-4 ring-2 ring-brand-500">
      <div>
        <h2 className="text-lg font-bold">Pay by bank transfer</h2>
        <p className="text-sm text-stone-600">From any bank app. Send the exact amount to this account, once.</p>
      </div>
      <dl className="space-y-3">
        <div>
          <dt className="text-sm text-stone-500">Amount</dt>
          <dd className="flex items-center justify-between gap-3">
            <span className="text-2xl font-bold tabular-nums" data-testid="pay-amount">
              {formatNaira(p.amountKobo)}
            </span>
            <button type="button" onClick={() => void copy("amount", nairaPlain)} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-brand-700 ring-1 ring-stone-300">
              {copied === "amount" ? "Copied" : "Copy"}
            </button>
          </dd>
        </div>
        <div>
          <dt className="text-sm text-stone-500">Account number</dt>
          <dd className="flex items-center justify-between gap-3">
            <span className="font-mono text-2xl font-bold tracking-wider" data-testid="pay-account">
              {p.accountNumber}
            </span>
            <button type="button" onClick={() => void copy("account", p.accountNumber)} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-brand-700 ring-1 ring-stone-300">
              {copied === "account" ? "Copied" : "Copy"}
            </button>
          </dd>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <dt className="text-sm text-stone-500">Bank</dt>
            <dd className="font-semibold">{p.bankName}</dd>
          </div>
          <div>
            <dt className="text-sm text-stone-500">Account name</dt>
            <dd className="font-semibold">{p.accountName}</dd>
          </div>
        </div>
      </dl>
      <p className="text-sm" aria-live="off">
        {expired ? (
          <span className="font-semibold text-red-700">This account has expired. If you already sent the money, wait a moment while we match it.</span>
        ) : (
          <>
            This account works for{" "}
            <span className="font-semibold tabular-nums">
              {mm}:{ss}
            </span>{" "}
            more. Don&apos;t send money after that.
          </>
        )}
      </p>
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <Button type="button" block variant="secondary" disabled={busy} onClick={() => void check()}>
        {busy ? "Checking…" : "I've sent the money"}
      </Button>
      {p.testReference && !expired && (
        <div className="space-y-2 rounded-xl border border-dashed border-amber-400 bg-amber-50 p-3">
          <p className="text-sm text-amber-900">Test mode: no real bank is connected. This button pretends the transfer arrived.</p>
          <Button type="button" block variant="secondary" disabled={busy} onClick={() => void pretendToPay()}>
            Pretend to pay (test mode)
          </Button>
        </div>
      )}
    </Card>
  );
}
