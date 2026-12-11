import type { Metadata } from "next";
import Link from "next/link";
import { ProductPhoto } from "@/components/ProductPhoto";
import { ResellerTabs } from "@/components/reseller/ResellerTabs";
import { StoreItemControls } from "@/components/reseller/StoreItemControls";
import { ShareButtons } from "@/components/ShareButtons";
import { Alert, Badge, Card, LinkButton, PageTitle, Stat } from "@/components/ui";
import { env } from "@/lib/env";
import { formatBps, formatNaira } from "@/lib/money";
import { priceLabel, productShareMessage, storeShareMessage, whatsAppHref } from "@/lib/share";
import { requireArea } from "@/server/auth/current";
import { resellerOverview, type StoreItemState } from "@/server/dashboards";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "My store" };

const STATE_BADGE: Record<Exclude<StoreItemState, "live">, { label: string; hint: string }> = {
  sold_out: { label: "Sold out", hint: "Shown as sold out in your store until the supplier restocks." },
  paused: { label: "Unavailable", hint: "The supplier paused it, so it's hidden from your store for now." },
  removed: { label: "Deleted", hint: "The supplier deleted it. Remove it from your store." },
};

export default async function ResellerPage() {
  const user = await requireArea("reseller");
  const data = await resellerOverview(db, user.id);
  if (!data?.store) return <Alert tone="warning">Your store is missing. Please contact support.</Alert>;
  const { store } = data;
  const appUrl = env().APP_URL;
  const storeUrl = `${appUrl}/s/${store.slug}`;
  const live = store.items.filter((i) => i.state === "live").length;

  return (
    <div className="space-y-5">
      <ResellerTabs active="store" />
      <PageTitle title={store.name} subtitle={store.campus ? `Reseller · ${store.campus}` : "Reseller"} />

      <Card className="space-y-3 bg-brand-50 ring-brand-200">
        <div>
          <p className="text-sm font-medium text-stone-600">Your store link</p>
          <Link href={`/s/${store.slug}`} className="break-all font-semibold text-brand-800 underline">
            {storeUrl.replace(/^https?:\/\//, "")}
          </Link>
        </div>
        <ShareButtons url={storeUrl} message={storeShareMessage({ storeName: store.name, url: storeUrl })} label="Share my store" />
        {store.suspendedAt && (
          <Alert tone="error">
            CampusPlug has taken your store down{store.suspendedReason ? `: ${store.suspendedReason}` : ""}. Buyers can&apos;t see it. Contact support if you think this is a
            mistake.
          </Alert>
        )}
        {store.isPaused && (
          <Alert tone="info">
            Your store is paused. Buyers can&apos;t order until you resume it in{" "}
            <Link href="/reseller/settings" className="font-semibold underline">
              Settings
            </Link>
            .
          </Alert>
        )}
      </Card>

      <section aria-label="Earnings" className="grid grid-cols-3 gap-2">
        <Stat label="Pending" value={formatNaira(data.pendingKobo)} hint="In escrow" />
        <Link href="/payouts" className="block rounded-2xl hover:ring-2 hover:ring-brand-500">
          <Stat label="Available" value={formatNaira(data.availableKobo)} hint="Withdraw →" />
        </Link>
        <Stat label="Paid out" value={formatNaira(data.paidOutKobo)} />
      </section>

      <section aria-labelledby="items-heading" className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="items-heading" className="text-lg font-bold">
              Products in your store ({store.items.length})
            </h2>
            <p className="text-sm text-stone-600">
              You keep your profit on each sale minus CampusPlug&apos;s {formatBps(data.platformFeeBps)} fee. No other charges.
            </p>
          </div>
          <LinkButton href="/reseller/catalogue" variant="secondary" className="shrink-0">
            Add products
          </LinkButton>
        </div>

        {store.items.length === 0 ? (
          <Card className="space-y-3">
            <p className="text-sm text-stone-600">
              Your store is empty. Pick products from the catalogue, add your profit, and share them on WhatsApp. No stock, no upfront money.
            </p>
            <LinkButton href="/reseller/catalogue" block>
              Find products to sell
            </LinkButton>
          </Card>
        ) : (
          <>
            {live < store.items.length && (
              <p className="text-sm text-stone-600">
                {live} of {store.items.length} are on sale right now.
              </p>
            )}
            <ul className="divide-y divide-stone-200 overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200">
              {store.items.map((item, i) => {
                const url = `${appUrl}/s/${store.slug}/p/${item.code}`;
                const badge = item.state === "live" ? null : STATE_BADGE[item.state];
                return (
                  <li key={item.id} className="space-y-2 p-3">
                    <div className="flex items-center gap-3">
                      <ProductPhoto src={item.imageUrl} alt="" size={56} priority={i < 4} className="size-14" />
                      <div className="min-w-0 flex-1">
                        <Link href={`/reseller/catalogue/${item.productId}`} className="block truncate font-medium hover:underline">
                          {item.title}
                        </Link>
                        <p className="text-sm text-stone-600">
                          Sells at <span className="font-semibold text-stone-900">{priceLabel(item.sellingPriceKobo, item.priceVaries)}</span> · you keep{" "}
                          {formatNaira(item.profitKobo)}
                        </p>
                      </div>
                      {badge && <Badge tone="accent">{badge.label}</Badge>}
                    </div>
                    {badge && <p className="text-sm text-stone-600">{badge.hint}</p>}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      {item.state === "live" && (
                        <a
                          href={whatsAppHref(productShareMessage({ title: item.title, priceKobo: item.sellingPriceKobo, priceVaries: item.priceVaries, campus: item.deliversToStoreCampus ? store.campus : null, url }))}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-9 items-center text-sm font-semibold text-[#187a42] hover:underline"
                        >
                          Share on WhatsApp<span className="sr-only">: {item.title}</span>
                        </a>
                      )}
                      <Link href={`/reseller/catalogue/${item.productId}`} className="inline-flex min-h-9 items-center text-sm font-semibold text-brand-700 hover:underline">
                        Edit price<span className="sr-only">: {item.title}</span>
                      </Link>
                      <StoreItemControls itemId={item.id} title={item.title} first={i === 0} last={i === store.items.length - 1} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
