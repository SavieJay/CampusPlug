import type { Metadata } from "next";
import Link from "next/link";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { Card, PageTitle, Stat } from "@/components/ui";
import { formatNaira } from "@/lib/money";
import { ORDER_STATUS_LABEL, type OrderStatusKey } from "@/lib/order-quote";
import { adminOverview, adminTabCounts, recentAudit } from "@/server/admin/admin";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "Admin" };

const dateTime = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

/** Platform numbers (GMV, money held), what's waiting for an admin, and the latest admin actions (D66). */
export default async function AdminPage() {
  await requireArea("admin");
  const [data, counts, log] = await Promise.all([adminOverview(db), adminTabCounts(db), recentAudit(db, 15)]);
  const q = data.queues;
  const queues = [
    { label: "Disputes to decide", n: q.openDisputes, href: "/admin/disputes" },
    { label: "Refunds to send", n: q.refundsOpen, href: "/admin/refunds" },
    { label: "Reports", n: q.openReports, href: "/admin/moderation" },
    { label: "Listings in review", n: q.listingsInReview, href: "/admin/moderation" },
    { label: "Identity checks", n: q.kycPending, href: "/admin/verification" },
    { label: "Runner applications", n: q.runnerApplications, href: "/admin/verification" },
    { label: "Payouts in flight", n: q.payoutsOpen, href: "/admin/payouts" },
  ];

  return (
    <div className="space-y-5">
      <AdminTabs active="overview" counts={counts} />
      <PageTitle title="Admin" subtitle="Platform overview" />

      <section aria-labelledby="gmv-heading" className="space-y-3">
        <h2 id="gmv-heading" className="text-lg font-bold">
          Sales (GMV)
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat label="Last 7 days" value={formatNaira(data.gmv.week.gmvKobo)} hint={`${data.gmv.week.orders} completed orders`} />
          <Stat label="Last 30 days" value={formatNaira(data.gmv.month.gmvKobo)} hint={`${data.gmv.month.orders} completed orders`} />
          <Stat label="All time" value={formatNaira(data.gmv.allTime.gmvKobo)} hint={`${data.gmv.allTime.orders} completed orders`} />
        </div>
        <p className="text-xs text-stone-500">What buyers paid for completed orders, less refunds.</p>
      </section>

      <section aria-labelledby="money-heading" className="space-y-3">
        <h2 id="money-heading" className="text-lg font-bold">
          Money
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat label="Platform revenue" value={formatNaira(data.money.revenue)} hint="Fees and boosts" />
          <Stat label="Held in escrow" value={formatNaira(data.money.escrow)} hint="Paid orders not yet complete" />
          <Stat label="Refunds owed" value={formatNaira(data.money.refundsOwed)} hint="Not yet sent to buyers" />
          <Stat label="Payouts in transit" value={formatNaira(data.money.payoutsInTransit)} />
          <Stat label="Processing fees" value={formatNaira(data.money.gatewayFees)} hint="Absorbed by the platform" />
        </div>
      </section>

      <section aria-labelledby="queues-heading" className="space-y-3">
        <h2 id="queues-heading" className="text-lg font-bold">
          Waiting for you
        </h2>
        <ul className="divide-y divide-stone-200 overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200">
          {queues.map((item) => (
            <li key={item.label}>
              <Link href={item.href} className="flex items-center justify-between gap-3 p-3 hover:bg-stone-50">
                <span>{item.label}</span>
                <span className={item.n > 0 ? "font-bold text-brand-800 tabular-nums" : "text-stone-400 tabular-nums"}>{item.n}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Platform totals" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Active users" value={data.counts.users} />
        <Stat label="Suppliers" value={data.counts.suppliers} />
        <Stat label="Resellers" value={data.counts.resellers} />
        <Stat label="Live products" value={data.counts.activeProducts} />
      </section>

      <Card className="space-y-2">
        <h2 className="font-bold">Orders by status</h2>
        <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
          {Object.entries(data.ordersByStatus).map(([status, n]) => (
            <li key={status} className="flex justify-between">
              <span>{ORDER_STATUS_LABEL[status as OrderStatusKey] ?? status}</span>
              <span className="tabular-nums">{n}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="space-y-2">
        <h2 className="font-bold">Latest admin actions</h2>
        {log.length === 0 ? (
          <p className="text-sm text-stone-600">Nothing yet.</p>
        ) : (
          <ol className="space-y-1 text-sm">
            {log.map((l) => (
              <li key={l.id} className="flex justify-between gap-3">
                <span>
                  <span className="font-mono text-xs">{l.action}</span> {l.entityType}
                  {l.actor?.name ? <span className="text-stone-500"> · {l.actor.name}</span> : null}
                </span>
                <time dateTime={l.createdAt.toISOString()} className="shrink-0 text-stone-500">
                  {dateTime.format(l.createdAt)}
                </time>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
