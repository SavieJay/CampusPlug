"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { translator, type Locale } from "@/lib/i18n";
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
export function RefundPanel({ token, refunds, phoneHint, locale = "en" }: { token: string; refunds: Refund[]; phoneHint: string; locale?: Locale }) {
  const t = translator(locale);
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
      <h2 className="font-bold">{t("refund.title")}</h2>
      <ul className="space-y-1">
        {refunds.map((r) => (
          <li key={r.id} className="flex justify-between gap-3 text-[15px]">
            <span>
              {r.status === "SENT"
                ? t("refund.sentTo", { bank: r.bankName ?? "", last4: r.accountNumber?.slice(-4) ?? "" }) +
                  (r.sentAt ? t("refund.sentOn", { date: day.format(new Date(r.sentAt)) }) : "")
                : r.status === "SENDING"
                  ? t("refund.onItsWay", { bank: r.bankName ?? "", last4: r.accountNumber?.slice(-4) ?? "" })
                  : t("refund.waiting")}
            </span>
            <span className="shrink-0 font-semibold tabular-nums">{formatNaira(r.amountKobo)}</span>
          </li>
        ))}
      </ul>
      {owedKobo > 0 && (
        <>
          {lastFailure && <Alert tone="warning">{t("refund.lastFailure", { reason: lastFailure })}</Alert>}
          {error && <Alert tone="error">{error}</Alert>}
          {!open ? (
            <Button type="button" block onClick={() => void start()}>
              {t("refund.getBack", { amount: formatNaira(owedKobo) })}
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
              why={t("refund.why")}
              saveLabel={t("refund.send", { amount: formatNaira(owedKobo) })}
              locale={locale}
            />
          )}
        </>
      )}
    </Card>
  );
}
