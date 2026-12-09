import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ShareStoreButton } from "@/components/ShareStoreButton";
import { Alert, Card, PageTitle, Stat } from "@/components/ui";
import { env } from "@/lib/env";
import { formatBps, formatNaira } from "@/lib/money";
import { requireArea } from "@/server/auth/current";
import { resellerOverview } from "@/server/dashboards";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "My store" };

export default async function ResellerPage() {
  const user = await requireArea("reseller");
  const data = await resellerOverview(db, user.id);
  if (!data?.store) return <Alert tone="warning">Your store is missing. Please contact support.</Alert>;
  const { store } = data;
  const storeUrl = `${env().APP_URL}/s/${store.slug}`;

  return (
    <div className="space-y-5">
      <PageTitle title={store.name} subtitle="Reseller" />

      <Card className="space-y-3 bg-brand-50 ring-brand-200">
        <div>
          <p className="text-sm font-medium text-stone-600">Your store link</p>
          <Link href={`/s/${store.slug}`} className="break-all font-semibold text-brand-800 underline">
            {storeUrl.replace(/^https?:\/\//, "")}
          </Link>
        </div>
        <ShareStoreButton url={storeUrl} storeName={store.name} />
        {store.isPaused && <Alert tone="info">Your store is paused. Buyers can&apos;t check out until you resume.</Alert>}
      </Card>

      <section aria-label="Earnings" className="grid grid-cols-3 gap-2">
        <Stat label="Pending" value={formatNaira(data.pendingKobo)} hint="In escrow" />
        <Stat label="Available" value={formatNaira(data.availableKobo)} hint="Ready to withdraw" />
        <Stat label="Paid out" value={formatNaira(data.paidOutKobo)} />
      </section>

      <section aria-labelledby="items-heading" className="space-y-3">
        <div>
          <h2 id="items-heading" className="text-lg font-bold">
            Products in your store ({store.items.length})
          </h2>
          <p className="text-sm text-stone-600">
            You keep your profit on each sale minus CampusPlug&apos;s {formatBps(data.platformFeeBps)} fee. No other charges.
          </p>
        </div>
        {store.items.length === 0 ? (
          <Card>
            <p className="text-sm text-stone-600">Your store is empty. Products you pick from the catalogue will show here.</p>
          </Card>
        ) : (
          <ul className="divide-y divide-stone-200 overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200">
            {store.items.map((item) => (
              <li key={item.id} className="flex items-center gap-3 p-3">
                {item.imageUrl ? (
                  <Image src={item.imageUrl} alt="" width={56} height={56} className="size-14 shrink-0 rounded-lg object-cover" />
                ) : (
                  <div className="size-14 shrink-0 rounded-lg bg-stone-200" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{item.title}</p>
                  <p className="text-sm text-stone-600">
                    Sells at <span className="font-semibold text-stone-900">{formatNaira(item.sellingPriceKobo)}</span> · you keep{" "}
                    {formatNaira(item.profitKobo)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
