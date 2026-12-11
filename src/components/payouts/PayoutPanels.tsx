"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatNaira, koboToNairaInput, type Kobo } from "@/lib/money";
import { api } from "../api";
import { Alert, Button, Card, Field, Input } from "../ui";
import { BankAccountForm, type SavedAccount } from "./BankAccountForm";

type Bank = { code: string; name: string };
type Account = SavedAccount | null;

/** The saved payout account, with a way to change it. */
export function BankAccountCard({ account: initial, banks, phoneHint }: { account: Account; banks: Bank[]; phoneHint: string }) {
  // The account just saved shows at once, before the page's refreshed data arrives.
  const [saved, setSaved] = useState<Account>(null);
  const account = saved ?? initial;
  const [editing, setEditing] = useState(!account);
  return (
    <Card className="space-y-3">
      <h2 className="font-bold">Bank account</h2>
      {account && !editing ? (
        <>
          <div>
            <p className="font-semibold">{account.accountName}</p>
            <p className="text-sm text-stone-600">
              {account.bankName} · <span className="font-mono">••••{account.accountNumber.slice(-4)}</span>
            </p>
          </div>
          <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
            Change account
          </Button>
        </>
      ) : banks.length === 0 ? (
        <Alert tone="warning">We couldn&apos;t load the list of banks just now. Refresh the page to try again.</Alert>
      ) : (
        <>
          {!account && <p className="text-sm text-stone-600">Where should we send your earnings? It must be an account in your name.</p>}
          <BankAccountForm
            banks={banks}
            phoneHint={phoneHint}
            onCancel={account ? () => setEditing(false) : undefined}
            onSaved={(a) => {
              setSaved(a);
              setEditing(false);
            }}
          />
        </>
      )}
    </Card>
  );
}

const BLOCKED_TEXT = {
  kyc: "Verify your identity (BVN or NIN) before withdrawing supplier earnings. They're kept safe until then.",
  in_flight: "Your last withdrawal is on its way. You can withdraw again once it arrives.",
  no_bank: "Add your bank account above to withdraw.",
} as const;

/** One balance (supplier or reseller earnings) and the form to withdraw it. */
export function WithdrawCard(props: {
  source: "SUPPLIER" | "RESELLER";
  title: string;
  availableKobo: Kobo;
  minPayoutKobo: Kobo;
  blocked: "kyc" | "in_flight" | "too_low" | "no_bank" | null;
}) {
  const router = useRouter();
  const [amount, setAmount] = useState(props.availableKobo > 0 ? koboToNairaInput(props.availableKobo) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const owes = props.availableKobo < 0;
  const id = `amount-${props.source.toLowerCase()}`;

  async function withdraw(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    const res = await api<{ payout: { status: string; amountKobo: Kobo; failureReason: string | null } }>("/api/payouts", { method: "POST", json: { source: props.source, amount } });
    setBusy(false);
    if (!res.ok) {
      setError(res.error.details?.fields?.amount ?? res.error.message);
      return;
    }
    const p = res.data.payout;
    setResult(
      p.status === "PAID"
        ? `${formatNaira(p.amountKobo)} sent to your bank.`
        : p.status === "FAILED"
          ? `The bank didn't accept it (${p.failureReason ?? "failed"}). The money is back in your balance.`
          : `${formatNaira(p.amountKobo)} is on its way. We'll text you when it arrives.`,
    );
    router.refresh();
  }

  return (
    <Card className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-bold">{props.title}</h2>
        <p className="text-xl font-bold tabular-nums" data-testid={`available-${props.source.toLowerCase()}`}>
          {owes ? `−${formatNaira(-props.availableKobo)}` : formatNaira(props.availableKobo)}
        </p>
      </div>
      {owes && (
        <p className="text-sm text-stone-600">You owe this from resellers&apos; profit on pay-on-delivery orders. It comes out of your next online-paid orders.</p>
      )}
      {result && <Alert tone="success">{result}</Alert>}
      {props.blocked && props.blocked !== "too_low" ? (
        <p className="text-sm text-stone-600">
          {BLOCKED_TEXT[props.blocked]}{" "}
          {props.blocked === "kyc" && (
            <Link href="/supplier/verify" className="font-semibold text-brand-700 underline">
              Verify now
            </Link>
          )}
        </p>
      ) : props.blocked === "too_low" ? (
        !owes && <p className="text-sm text-stone-600">You can withdraw once you have {formatNaira(props.minPayoutKobo)} or more.</p>
      ) : (
        <form onSubmit={(e) => void withdraw(e)} className="space-y-3">
          <Field label="Amount (₦)" htmlFor={id} error={error ?? undefined} hint={`Smallest withdrawal ${formatNaira(props.minPayoutKobo)}. No fee.`}>
            <Input id={id} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={error ? true : undefined} />
          </Field>
          <Button type="submit" block disabled={busy || !amount}>
            {busy ? "Sending…" : "Withdraw"}
          </Button>
        </form>
      )}
    </Card>
  );
}
