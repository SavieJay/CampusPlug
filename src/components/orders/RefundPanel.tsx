"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatNaira, type Kobo } from "@/lib/money";
import { api } from "../api";
import { BankAccountForm } from "../payouts/BankAccountForm";
import { Alert, Button, Card } from "../ui";

type Refund = { id: string; amountKobo: Kobo; status: "OWED" | "SENDING" | "SENT"; bankName: string | null; accountNumber: string | null; failureReason: string | null; sentAt: string | null };
type Bank = { code: string; name: string };

const day = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });

/**
 * Money owed back to the buyer on this order, and where each refund stands. For an owed refund the buyer
 * gives their account: name enquiry, then a code to the phone that ordered (D60).
 */
export function RefundPanel({ token, refunds, phoneHint }: { token: string; refunds: Refund[]; phoneHint: string }) {
  const router = useRouter();
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owed = refunds.filter((r) => r.status === "OWED");
  const owedKobo = owed.reduce((s, r) => s + r.amountKobo, 0);
  const lastFailure = owed.find((r) => r.failureReason)?.failureReason ?? null;

  async function start() {
    setError(null);
    if (!banks) {
      const res = await api<{ banks: Bank[] }>(`/api/orders/${token}/refund/banks`);
      if (!res.ok) return setError(res.error.message);
      setBanks(res.data.banks);
    }
    setOpen(true);
  }

  return (
    <Card className="space-y-3" data-testid="refund-panel">
      <h2 className="font-bold">Your refund</h2>
      <ul className="space-y-1">
        {refunds.map((r) => (
          <li key={r.id} className="flex justify-between gap-3 text-[15px]">
            <span>
              {r.status === "SENT"
                ? `Sent to ${r.bankName} ••••${r.accountNumber?.slice(-4)}${r.sentAt ? ` on ${day.format(new Date(r.sentAt))}` : ""}`
                : r.status === "SENDING"
                  ? `On its way to ${r.bankName} ••••${r.accountNumber?.slice(-4)}`
                  : "Waiting for your bank details"}
            </span>
            <span className="shrink-0 font-semibold tabular-nums">{formatNaira(r.amountKobo)}</span>
          </li>
        ))}
      </ul>
      {owedKobo > 0 && (
        <>
          {lastFailure && <Alert tone="warning">We couldn&apos;t send it last time ({lastFailure}). Check the details and try again.</Alert>}
          {error && <Alert tone="error">{error}</Alert>}
          {!open ? (
            <Button type="button" block onClick={() => void start()}>
              Get my {formatNaira(owedKobo)} back
            </Button>
          ) : (
            <BankAccountForm
              banks={banks ?? []}
              phoneHint={phoneHint}
              onCancel={() => setOpen(false)}
              onSaved={() => {
                setOpen(false);
                router.refresh();
              }}
              endpoints={{ resolve: `/api/orders/${token}/refund/resolve`, code: `/api/orders/${token}/refund/code`, save: `/api/orders/${token}/refund` }}
              why="To make sure the money goes to you"
              saveLabel={`Send my ${formatNaira(owedKobo)}`}
            />
          )}
        </>
      )}
    </Card>
  );
}
