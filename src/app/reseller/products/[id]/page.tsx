import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MarginCalculator } from "@/components/reseller/MarginCalculator";
import { ShareItemTools } from "@/components/ShareItemTools";
import { Alert, Badge, Card, PageTitle } from "@/components/ui";
import { env } from "@/lib/env";
import { marginToInput } from "@/lib/margin";
import { formatBps, formatNaira } from "@/lib/money";
import { requireArea } from "@/server/auth/current";
import { productForReseller } from "@/server/catalogue/catalogue";
import { DELIVERY_METHOD_LABEL } from "@/server/catalogue/delivery-rates";
import { db } from "@/server/db";
import { unitSellingPriceKobo } from "@/server/money/pricing";
import { resellerForUser } from "@/server/reseller/store";

export const metadata: Metadata = { title: "Product" };

export default async function ResellerProductPage({ params }: PageProps<"/reseller/products/[id]">) {
  const user = await requireArea("reseller");
  const [{ id }, ctx] = await Promise.all([params, resellerForUser(db, user.id)]);
  const [product, config] = await Promise.all([
    productForReseller(db, id, ctx.storefront.id),
    db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { platformFeeBps: true } }),
  ]);
  if (!product) notFound();

  const item = product.storeItem;
  const shareUrl = item ? `${env().APP_URL}/s/${ctx.storefront.slug}/p/${item.code}` : null;
  const prices = item ? product.options.map((o) => unitSellingPriceKobo(o.baseKobo, item.margin)) : [];
  const priceLabel = prices.length ? (Math.min(...prices) === Math.max(...prices) ? formatNaira(prices[0]!) : `From ${formatNaira(Math.min(...prices))}`) : "";

  return (
    <div className="space-y-5">
      <Link href="/reseller/catalogue" className="inline-block text-sm font-semibold text-brand-700">
        ← Find products
      </Link>

      {product.images.length > 0 && (
        <ul className="-mx-4 flex snap-x snap-mandatory gap-2 overflow-x-auto px-4" aria-label="Photos">
          {product.images.map((img, i) => (
            <li key={img.id} className="w-[85%] shrink-0 snap-center sm:w-1/2">
              {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized WebP from our pipeline */}
              <img src={img.url} alt={img.alt ?? product.title} width={img.width} height={img.height} loading={i === 0 ? "eager" : "lazy"} className="aspect-square w-full rounded-2xl bg-stone-100 object-cover" />
            </li>
          ))}
        </ul>
      )}

      <div>
        <PageTitle title={product.title} subtitle={`${product.category} · ${product.campus}`} />
        <div className="-mt-2 flex flex-wrap gap-2">
          {item && <Badge tone="brand">In your store</Badge>}
          {product.allowPayOnDelivery && <Badge>Pay on delivery</Badge>}
        </div>
      </div>

      {!product.forSale && <Alert tone="warning">This product isn&apos;t available right now, so buyers can&apos;t see it in your store.</Alert>}

      <MarginCalculator
        key={item ? `${item.margin.type}-${item.margin.value}` : "new"}
        productId={product.id}
        options={product.options.map((o) => ({ label: o.label, baseKobo: o.baseKobo, stock: o.stock }))}
        feeBps={config.platformFeeBps}
        feePercent={formatBps(config.platformFeeBps)}
        initial={item ? marginToInput(item.margin) : { mode: "FIXED", value: "300" }}
        inStore={!!item}
        forSale={product.forSale}
      />

      {item && shareUrl && (
        <Card className="space-y-3">
          <div>
            <h2 className="font-bold">Share it</h2>
            <p className="text-sm text-stone-600">Buyers see {priceLabel} and order from your store. They never see the supplier&apos;s price.</p>
          </div>
          <ShareItemTools
            url={shareUrl}
            title={product.title}
            priceLabel={priceLabel}
            cardUrl={`/s/${ctx.storefront.slug}/p/${item.code}/card.jpg`}
            fileName={`campusplug-${item.code.toLowerCase()}.jpg`}
          />
          <Link href={`/s/${ctx.storefront.slug}/p/${item.code}`} className="inline-block text-sm font-semibold text-brand-700">
            See what buyers see →
          </Link>
        </Card>
      )}

      <Card className="space-y-2">
        <h2 className="font-bold">About this product</h2>
        <p className="whitespace-pre-line text-sm text-stone-700">{product.description}</p>
        {product.options.length > 0 && (
          <ul className="space-y-1 pt-2 text-sm">
            {product.options.map((o) => (
              <li key={o.id} className="flex justify-between gap-3">
                <span>{o.label === "Default" ? "In stock" : o.label}</span>
                <span className="text-stone-600 tabular-nums">
                  {formatNaira(o.baseKobo)} · {o.stock} left
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="space-y-2">
        <h2 className="font-bold">Supplier and delivery</h2>
        <p className="text-sm text-stone-700">
          {product.supplier.name}
          {product.supplier.rating !== null ? ` · ★ ${product.supplier.rating} (${product.supplier.ratingCount})` : " · no ratings yet"}
        </p>
        <p className="text-sm text-stone-600">The supplier delivers and sets the delivery fee, which buyers pay at checkout.</p>
        <ul className="space-y-1 text-sm">
          {product.delivery.map((d) => (
            <li key={`${d.campus}-${d.method}`} className="flex justify-between gap-3">
              <span>
                {DELIVERY_METHOD_LABEL[d.method]} · {d.campus}
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{d.feeKobo === 0 ? "Free" : formatNaira(d.feeKobo)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
