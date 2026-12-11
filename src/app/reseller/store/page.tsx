import type { Metadata } from "next";
import Link from "next/link";
import { ProductPhoto } from "@/components/ProductPhoto";
import { StoreSettingsForm } from "@/components/reseller/StoreSettingsForm";
import { ShareItemTools } from "@/components/ShareItemTools";
import { ShareStoreButton } from "@/components/ShareStoreButton";
import { Badge, Card, LinkButton, PageTitle } from "@/components/ui";
import { env } from "@/lib/env";
import { formatBps, formatNaira } from "@/lib/money";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";
import { myStoreItems, resellerForUser } from "@/server/reseller/store";

export const metadata: Metadata = { title: "My store" };

const STATUS = {
  live: null,
  sold_out: { label: "Sold out", tone: "neutral" as const },
  unavailable: { label: "Unavailable", tone: "accent" as const },
};

export default async function MyStorePage() {
  const user = await requireArea("reseller");
  const ctx = await resellerForUser(db, user.id);
  const { items, platformFeeBps } = await myStoreItems(db, ctx);
  const appUrl = env().APP_URL;
  const storeUrl = `${appUrl}/s/${ctx.storefront.slug}`;

  return (
    <div className="space-y-5">
      <Link href="/reseller" className="inline-block text-sm font-semibold text-brand-700">
        ← Reseller dashboard
      </Link>
      <PageTitle title="My store" subtitle={<Link href={`/s/${ctx.storefront.slug}`} className="font-semibold text-brand-700">{storeUrl.replace(/^https?:\/\//, "")}</Link>} />

      <Card className="space-y-3 bg-brand-50 ring-brand-200">
        <p className="text-sm text-stone-700">Share your whole store, or share products one by one below.</p>
        <ShareStoreButton url={storeUrl} storeName={ctx.storefront.name} />
      </Card>

      <section aria-labelledby="items-heading" className="space-y-3">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 id="items-heading" className="text-lg font-bold">
              Products ({items.length})
            </h2>
            <p className="text-sm text-stone-600">You keep your profit minus CampusPlug&apos;s {formatBps(platformFeeBps)}.</p>
          </div>
          <LinkButton href="/reseller/catalogue" variant="secondary" className="shrink-0">
            Add products
          </LinkButton>
        </div>
        {items.length === 0 ? (
          <Card className="space-y-3">
            <p className="text-sm text-stone-600">Your store is empty. Find products, set your profit, and they&apos;ll appear here.</p>
            <LinkButton href="/reseller/catalogue" block>
              Find products to sell
            </LinkButton>
          </Card>
        ) : (
          <ul className="space-y-3">
            {items.map((item) => {
              const price = item.minPriceKobo === item.maxPriceKobo ? formatNaira(item.minPriceKobo) : `From ${formatNaira(item.minPriceKobo)}`;
              const keep = item.minKeepKobo === item.maxKeepKobo ? formatNaira(item.minKeepKobo) : `${formatNaira(item.minKeepKobo)}–${formatNaira(item.maxKeepKobo)}`;
              const status = STATUS[item.status];
              return (
                <li key={item.code}>
                  <Card className="space-y-3">
                    <div className="flex items-start gap-3">
                      <ProductPhoto src={item.image} alt="" size={64} className="size-16" />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">{item.title}</p>
                        <p className="text-sm text-stone-600">
                          Sells at <span className="font-semibold text-stone-900">{price}</span>
                          {" "}· you keep <span className="font-semibold text-brand-800">{keep}</span>
                        </p>
                        <div className="mt-1 flex items-center gap-3">
                          {status && <Badge tone={status.tone}>{status.label}</Badge>}
                          <Link href={`/reseller/products/${item.productId}`} className="text-sm font-semibold text-brand-700">
                            Edit profit
                          </Link>
                        </div>
                      </div>
                    </div>
                    {item.status === "live" && (
                      <ShareItemTools
                        compact
                        url={`${storeUrl}/p/${item.code}`}
                        title={item.title}
                        priceLabel={price}
                        cardUrl={`/s/${ctx.storefront.slug}/p/${item.code}/card.jpg`}
                        fileName={`campusplug-${item.code.toLowerCase()}.jpg`}
                      />
                    )}
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Card className="space-y-3">
        <h2 className="font-bold">Store details</h2>
        <StoreSettingsForm
          host={new URL(appUrl).host}
          initial={{ name: ctx.storefront.name, tagline: ctx.storefront.tagline ?? "", slug: ctx.storefront.slug }}
        />
      </Card>
    </div>
  );
}
