import type { Metadata } from "next";
import Link from "next/link";
import { AdminForm } from "@/components/admin/AdminForm";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { Alert, Badge, Card, PageTitle } from "@/components/ui";
import { formatNaira } from "@/lib/money";
import { formatNgPhone } from "@/lib/phone";
import { adminRefunds, adminTabCounts } from "@/server/admin/admin";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";
import { payoutBanks } from "@/server/payouts/payouts";
import { REFUND_REASON_TEXT } from "@/server/refunds/refunds";
import { refundDeps } from "@/server/services";

export const metadata: Metadata = { title: "Refunds · Admin" };

const dateTime = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

/**
 * Money owed back to buyers (D60). Buyers usually give their account on the tracking page themselves;
 * here an admin can send one to an account the buyer gave support, or record one paid outside the app.
 */
export default async function AdminRefundsPage({ searchParams }: PageProps<"/admin/refunds">) {
  await requireArea("admin");
  const show = (await searchParams).show === "sent" ? "sent" : "open";
  const [refunds, counts, banks] = await Promise.all([adminRefunds(db, show), adminTabCounts(db), payoutBanks(refundDeps().gateway).catch(() => [])]);
  const bankOptions = banks.map((b) => [b.code, b.name] as const);

  return (
    <div className="space-y-4">
      <AdminTabs active="refunds" counts={counts} />
      <PageTitle
        title="Refunds"
        subtitle={show === "open" ? "Owed to buyers, oldest first" : "Sent recently"}
        action={
          <Link href={show === "open" ? "/admin/refunds?show=sent" : "/admin/refunds"} className="text-sm font-semibold text-brand-700">
            {show === "open" ? "Sent" : "Owed"}
          </Link>
        }
      />
      {banks.length === 0 && show === "open" && <Alert tone="warning">The bank list didn&apos;t load, so refunds can&apos;t be sent from here right now.</Alert>}
      {refunds.length === 0 && <Card className="text-stone-600">{show === "open" ? "No refunds owed." : "None sent yet."}</Card>}
      {refunds.map((r) => (
        <Card key={r.id} className="space-y-2" data-testid={`refund-${r.order?.code ?? r.id}`}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-bold tabular-nums">{formatNaira(r.amountKobo)}</h2>
              <p className="text-sm text-stone-600">
                {REFUND_REASON_TEXT[r.reason] ?? r.reason}
                {r.order ? ` · order ${r.order.code}` : ""} · {formatNgPhone(r.buyerPhone)} · {dateTime.format(r.createdAt)}
              </p>
            </div>
            <Badge tone={r.status === "SENT" ? "brand" : r.status === "SENDING" ? "accent" : "neutral"}>{r.status === "OWED" ? "Owed" : r.status === "SENDING" ? "Sending" : "Sent"}</Badge>
          </div>
          {r.accountNumber && (
            <p className="text-sm">
              {r.bankName} ••••{r.accountNumber.slice(-4)} · {r.accountName}
            </p>
          )}
          {r.failureReason && r.status === "OWED" && <Alert tone="warning">Last attempt failed: {r.failureReason}</Alert>}
          {r.manualNote && <p className="text-sm text-stone-600">Recorded as sent: {r.manualNote}</p>}
          {r.status === "OWED" && (
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-brand-700">Send it for the buyer</summary>
              <div className="mt-3 space-y-4">
                <AdminForm
                  endpoint={`/api/admin/refunds/${r.id}`}
                  done="Sent to the provider."
                  fields={[
                    { name: "bankCode", label: "Bank", type: "select", options: bankOptions },
                    { name: "accountNumber", label: "Account number", inputMode: "numeric" },
                  ]}
                  actions={[{ label: "Check name and send", json: { action: "send" } }]}
                />
                <AdminForm
                  endpoint={`/api/admin/refunds/${r.id}`}
                  done="Recorded."
                  fields={[{ name: "note", label: "Paid outside the app? Say how (e.g. transfer reference)" }]}
                  actions={[{ label: "Record as sent", json: { action: "mark_sent" }, variant: "secondary", confirm: "Only if the money has really left." }]}
                />
              </div>
            </details>
          )}
          {r.status === "SENDING" && <AdminForm endpoint={`/api/admin/refunds/${r.id}`} done="Checked." actions={[{ label: "Ask the provider now", json: { action: "check" }, variant: "secondary" }]} />}
        </Card>
      ))}
    </div>
  );
}
