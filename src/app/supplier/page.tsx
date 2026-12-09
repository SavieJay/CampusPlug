import type { Metadata } from "next";
import Image from "next/image";
import { Alert, Badge, Card, PageTitle, Stat } from "@/components/ui";
import { formatNaira } from "@/lib/money";
import { requireArea } from "@/server/auth/current";
import { LOW_STOCK_THRESHOLD, supplierOverview } from "@/server/dashboards";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "Supplier dashboard" };

export default async function SupplierPage() {
  const user = await requireArea("supplier");
  const data = await supplierOverview(db, user.id);
  if (!data) {
    return <Alert tone="warning">Your supplier profile is missing. Please contact support.</Alert>;
  }
  const { profile } = data;

  return (
    <div className="space-y-5">
      <PageTitle title={profile.businessName} subtitle={profile.campus ? `Supplier · ${profile.campus.shortName}` : "Supplier"} />

      {profile.kycStatus !== "VERIFIED" && (
        <Alert tone="warning">Verify your identity (BVN or NIN) before you can receive payouts. Your earnings are kept safe until then.</Alert>
      )}
      {profile.isPaused && <Alert tone="info">Your store is paused. Buyers can see your products but can&apos;t order.</Alert>}

      <section aria-label="Summary" className="grid grid-cols-2 gap-3">
        <Stat label="Orders to fulfil" value={data.ordersToFulfil} />
        <Stat label="Low stock" value={data.lowStock} hint={`${LOW_STOCK_THRESHOLD} or fewer left`} />
        <Stat label="Available earnings" value={formatNaira(data.availableKobo)} />
        <Stat label="Pending payouts" value={formatNaira(data.pendingPayoutsKobo)} />
      </section>

      <section aria-labelledby="products-heading" className="space-y-3">
        <h2 id="products-heading" className="text-lg font-bold">
          Your products
        </h2>
        {data.products.length === 0 ? (
          <Card>
            <p className="text-sm text-stone-600">You haven&apos;t listed any products yet.</p>
          </Card>
        ) : (
          <ul className="divide-y divide-stone-200 overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200">
            {data.products.map((p) => (
              <li key={p.id} className="flex items-center gap-3 p-3">
                {p.images[0] ? (
                  <Image src={p.images[0].url} alt={p.images[0].alt ?? ""} width={56} height={56} className="size-14 shrink-0 rounded-lg object-cover" />
                ) : (
                  <div className="size-14 shrink-0 rounded-lg bg-stone-200" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{p.title}</p>
                  <p className="text-sm text-stone-600">
                    Base {formatNaira(p.basePriceKobo)} · {p.totalStock} in stock
                  </p>
                </div>
                <Badge tone={p.status === "ACTIVE" ? "brand" : "neutral"}>{p.status.toLowerCase().replace("_", " ")}</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
