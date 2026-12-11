import type { Metadata } from "next";
import { AdminForm } from "@/components/admin/AdminForm";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { Tabs } from "@/components/Tabs";
import { Badge, Card, PageTitle } from "@/components/ui";
import { formatNaira } from "@/lib/money";
import { formatNgPhone } from "@/lib/phone";
import { adminPayouts, adminTabCounts } from "@/server/admin/admin";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "Payouts · Admin" };

const dateTime = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

const FILTERS = { open: "In flight", failed: "Failed", all: "All" } as const;

/** Withdrawals by suppliers and resellers (D57). Open ones are reconciled every minute; "ask now" skips the wait. */
export default async function AdminPayoutsPage({ searchParams }: PageProps<"/admin/payouts">) {
  await requireArea("admin");
  const raw = (await searchParams).show;
  const show = raw === "failed" || raw === "all" ? raw : "open";
  const [payouts, counts] = await Promise.all([adminPayouts(db, show), adminTabCounts(db)]);

  return (
    <div className="space-y-4">
      <AdminTabs active="payouts" counts={counts} />
      <PageTitle title="Payouts" />
      <Tabs label="Show" active={show} tabs={(Object.keys(FILTERS) as (keyof typeof FILTERS)[]).map((k) => ({ key: k, href: `/admin/payouts?show=${k}`, label: FILTERS[k] }))} />
      {payouts.length === 0 && <Card className="text-stone-600">None.</Card>}
      {payouts.map((p) => (
        <Card key={p.id} className="space-y-1">
          <div className="flex items-start justify-between gap-3">
            <p className="font-bold tabular-nums">
              {formatNaira(p.amountKobo)} <span className="text-sm font-normal text-stone-600">{p.source === "SUPPLIER" ? "supplier" : "reseller"} earnings</span>
            </p>
            <Badge tone={p.status === "PAID" ? "brand" : p.status === "FAILED" || p.status === "REVERSED" ? "accent" : "neutral"}>{p.status.toLowerCase()}</Badge>
          </div>
          <p className="text-sm text-stone-600">
            {p.user.name} · {formatNgPhone(p.user.phone)} → {p.bankAccount.bankName} ••••{p.bankAccount.accountNumber.slice(-4)} ({p.bankAccount.accountName})
          </p>
          <p className="text-xs text-stone-500">
            <span className="font-mono">{p.reference}</span> · asked {dateTime.format(p.requestedAt)}
            {p.paidAt ? ` · paid ${dateTime.format(p.paidAt)}` : ""}
          </p>
          {p.failureReason && <p className="text-sm text-amber-800">{p.failureReason}</p>}
          {(p.status === "REQUESTED" || p.status === "PROCESSING") && (
            <AdminForm endpoint={`/api/admin/payouts/${p.id}`} done="Checked." actions={[{ label: "Ask the provider now", variant: "secondary" }]} />
          )}
        </Card>
      ))}
    </div>
  );
}
