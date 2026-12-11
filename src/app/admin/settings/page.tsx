import type { Metadata } from "next";
import { AdminForm } from "@/components/admin/AdminForm";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { Badge, Card, PageTitle } from "@/components/ui";
import { formatNaira, koboToNairaInput } from "@/lib/money";
import { adminTabCounts, boostPlans, platformConfig } from "@/server/admin/admin";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "Settings · Admin" };

/** Fees, limits and timers, and the boost plans suppliers can buy (D66). */
export default async function AdminSettingsPage() {
  await requireArea("admin");
  const [c, plans, counts] = await Promise.all([platformConfig(db), boostPlans(db), adminTabCounts(db)]);
  const percent = (c.platformFeeBps / 100).toString();

  return (
    <div className="space-y-5">
      <AdminTabs active="settings" counts={counts} />
      <PageTitle title="Settings" subtitle="New orders use these; orders already placed keep theirs." />

      <Card className="space-y-3">
        <h2 className="font-bold">Fees and limits</h2>
        <AdminForm
          endpoint="/api/admin/config"
          method="PUT"
          fields={[
            { name: "platformFeePercent", label: "Platform fee (% of the reseller's profit)", inputMode: "decimal", initial: percent },
            { name: "minPayout", label: "Smallest withdrawal (₦)", inputMode: "decimal", initial: koboToNairaInput(c.minPayoutKobo) },
            { name: "maxOrder", label: "Largest order (₦)", inputMode: "decimal", initial: koboToNairaInput(c.maxOrderKobo) },
            { name: "podEnabled", label: "Pay on delivery allowed", type: "checkbox", initial: c.podEnabled },
            { name: "podMaxOrder", label: "Pay on delivery: largest order for new buyers (₦)", inputMode: "decimal", initial: koboToNairaInput(c.podMaxOrderKobo) },
            { name: "podTrustedMinOrders", label: "Pay on delivery: completed orders before the limit lifts", inputMode: "numeric", initial: String(c.podTrustedMinOrders) },
            { name: "podMaxSupplierDebt", label: "Pay on delivery: most a supplier can owe (₦)", inputMode: "decimal", initial: koboToNairaInput(c.podMaxSupplierDebtKobo) },
            { name: "paymentTimeoutMinutes", label: "Minutes to pay by transfer", inputMode: "numeric", initial: String(c.paymentTimeoutMinutes) },
            { name: "acceptTimeoutHours", label: "Hours for the supplier to accept", inputMode: "numeric", initial: String(c.acceptTimeoutHours) },
            { name: "autoCompleteHours", label: "Hours before a delivered order completes by itself", inputMode: "numeric", initial: String(c.autoCompleteHours) },
            { name: "disputeWindowHours", label: "Hours after delivery to report a problem", inputMode: "numeric", initial: String(c.disputeWindowHours) },
            { name: "boostSlotsPerPage", label: "Promoted products per catalogue page (0 to 10)", inputMode: "numeric", initial: String(c.boostSlotsPerPage) },
          ]}
          actions={[{ label: "Save settings", confirm: "These apply to every new order." }]}
        />
      </Card>

      <section aria-labelledby="plans-heading" className="space-y-3">
        <h2 id="plans-heading" className="text-lg font-bold">
          Boost plans
        </h2>
        {plans.map((p) => (
          <Card key={p.id} className="space-y-2">
            <p className="font-bold">
              {p.name} · {formatNaira(p.priceKobo)} for {p.durationHours} hours {!p.isActive && <Badge>hidden</Badge>}
            </p>
            <p className="text-sm text-stone-600">Bought {p._count.boosts} times. Changes don&apos;t affect boosts already bought.</p>
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-brand-700">Edit</summary>
              <AdminForm
                className="mt-3"
                endpoint={`/api/admin/boost-plans/${p.id}`}
                method="PUT"
                fields={[
                  { name: "name", label: "Name", initial: p.name },
                  { name: "durationHours", label: "Hours", inputMode: "numeric", initial: String(p.durationHours) },
                  { name: "price", label: "Price (₦)", inputMode: "decimal", initial: koboToNairaInput(p.priceKobo) },
                  { name: "sortOrder", label: "Position (lower first)", inputMode: "numeric", initial: String(p.sortOrder) },
                  { name: "isActive", label: "Offered to suppliers", type: "checkbox", initial: p.isActive },
                ]}
                actions={[{ label: "Save plan" }]}
              />
            </details>
          </Card>
        ))}
        <Card className="space-y-3">
          <h3 className="font-bold">New plan</h3>
          <AdminForm
            endpoint="/api/admin/boost-plans"
            reset
            done="Plan added."
            fields={[
              { name: "name", label: "Name", placeholder: "e.g. 3 days" },
              { name: "durationHours", label: "Hours", inputMode: "numeric" },
              { name: "price", label: "Price (₦)", inputMode: "decimal" },
              { name: "sortOrder", label: "Position (lower first)", inputMode: "numeric", initial: "0" },
              { name: "isActive", label: "Offered to suppliers", type: "checkbox", initial: true },
            ]}
            actions={[{ label: "Add plan" }]}
          />
        </Card>
      </section>
    </div>
  );
}
