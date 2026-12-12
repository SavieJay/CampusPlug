import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BankAccountCard, WithdrawCard } from "@/components/payouts/PayoutPanels";
import { ResellerTabs } from "@/components/reseller/ResellerTabs";
import { SupplierTabs } from "@/components/supplier/SupplierTabs";
import { Badge, Card, PageTitle } from "@/components/ui";
import { formatNaira } from "@/lib/money";
import { maskNgPhone } from "@/lib/phone";
import { requireUser } from "@/server/auth/current";
import { canAccessArea } from "@/server/auth/rbac";
import { db } from "@/server/db";
import { payoutBanks, payoutOverview } from "@/server/payouts/payouts";
import { payoutDeps } from "@/server/services";

export const metadata: Metadata = { title: "Payouts" };

const when = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

const STATUS: Record<string, { label: string; tone: "neutral" | "brand" | "accent" }> = {
  REQUESTED: { label: "Sending", tone: "neutral" },
  PROCESSING: { label: "On its way", tone: "neutral" },
  PAID: { label: "Paid", tone: "brand" },
  FAILED: { label: "Failed: money returned", tone: "accent" },
  REVERSED: { label: "Returned by the bank", tone: "accent" },
};

/** Balances, the bank account they go to, and past withdrawals (PLAN §3, D55–D57). */
export default async function PayoutsPage() {
  const user = await requireUser({ next: "/payouts" });
  const isSupplier = canAccessArea(user, "supplier");
  if (!isSupplier && !canAccessArea(user, "reseller")) redirect("/dashboard?need=reseller");
  const [data, banks] = await Promise.all([payoutOverview(db, user), payoutBanks(payoutDeps().gateway).catch(() => [])]);
  const phoneHint = maskNgPhone(user.phone);

  return (
    <div className="space-y-4">
      {isSupplier ? <SupplierTabs active="payouts" /> : <ResellerTabs active="payouts" />}
      <PageTitle title="Payouts" subtitle="Withdraw your earnings to your bank account." />

      {data.balances.map((b) => (
        <WithdrawCard
          key={b.source}
          source={b.source}
          title={b.source === "SUPPLIER" ? "Supplier earnings" : "Reseller profit"}
          availableKobo={b.available}
          minPayoutKobo={data.minPayoutKobo}
          blocked={b.blocked}
          accountNameProblem={b.source === "SUPPLIER" ? data.accountName : null}
        />
      ))}

      <BankAccountCard account={data.bankAccount} banks={banks} phoneHint={phoneHint} />

      <Card className="space-y-2">
        <h2 className="font-bold">Withdrawals</h2>
        {data.history.length === 0 ? (
          <p className="text-sm text-stone-600">No withdrawals yet.</p>
        ) : (
          <ul className="divide-y divide-stone-200">
            {data.history.map((p) => {
              const s = STATUS[p.status] ?? { label: p.status, tone: "neutral" as const };
              return (
                <li key={p.id} className="flex items-start justify-between gap-3 py-2 text-[15px]">
                  <span>
                    <span className="font-semibold tabular-nums">{formatNaira(p.amountKobo)}</span>
                    <span className="block text-sm text-stone-500">
                      {p.source === "SUPPLIER" ? "Supplier" : "Reseller"} · {p.bankAccount.bankName} ••••{p.bankAccount.accountNumber.slice(-4)} ·{" "}
                      {when.format(p.paidAt ?? p.requestedAt)}
                    </span>
                    {p.failureReason && (p.status === "FAILED" || p.status === "REVERSED") && <span className="block text-sm text-stone-500">{p.failureReason}</span>}
                  </span>
                  <Badge tone={s.tone}>{s.label}</Badge>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
