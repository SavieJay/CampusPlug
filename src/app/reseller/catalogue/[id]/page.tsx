import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MarginCalculator } from "@/components/reseller/MarginCalculator";
import { OfflineNotice } from "@/components/reseller/OfflineNotice";
import { ResellerTabs } from "@/components/reseller/ResellerTabs";
import { ShareButtons } from "@/components/ShareButtons";
import { Alert, Badge, Card } from "@/components/ui";
import { env } from "@/lib/env";
import { formatNaira } from "@/lib/money";
import { sellingPriceRange } from "@/lib/pricing";
import { productShareMessage, shareCardFileName } from "@/lib/share";
import { requireArea } from "@/server/auth/current";
import { catalogueProduct } from "@/server/catalogue/browse";
import { DELIVERY_METHOD_LABEL } from "@/server/catalogue/delivery-rates";
import { db } from "@/server/db";
import { resellerStoreForUser } from "@/server/storefront/store";

export const metadata: Metadata = { title: "Product" };

const NOTICES: Record<string, { tone: "success" | "info"; text: string }> = {
  added: { tone: "success", text: "Added to your store. Share it below." },
  saved: { tone: "success", text: "Price saved. Your store and links show the new price." },
  removed: { tone: "info", text: "Removed from your store." },
};

export default async function CatalogueProductPage({ params, searchParams }: PageProps<"/reseller/catalogue/[id]">) {
  const user = await requireArea("reseller");
  const [{ id }, query, { store }] = await Promise.all([params, searchParams, resellerStoreForUser(db, user.id)]);
  const [product, config] = await Promise.all([
    catalogueProduct(db, id, store.id),
    db.platformConfig.findUniqueOrThrow({ where: { id: 1 }, select: { platformFeeBps: true, maxOrderKobo: true, podMaxOrderKobo: true } }),
  ]);
  if (!product) notFound();
  const notice = typeof query.notice === "string" ? NOTICES[query.notice] : undefined;
  const appUrl = env().APP_URL;
  const item = product.storeItem;
  const productUrl = item ? `${appUrl}/s/${store.slug}/p/${item.code}` : null;
  const inStock = product.options.filter((o) => o.stock > 0);
  const range = item ? sellingPriceRange((inStock.length > 0 ? inStock : product.options).map((o) => o.baseKobo), item.margin) : null;
  const storeCampus = product.deliveryRates.find((r) => r.campus.id === store.campusId)?.campus.shortName ?? null;
  // The reseller's own campus first: that's where their buyers are.
  const deliveryRates = [...product.deliveryRates].sort((a, b) => Number(b.campus.id === store.campusId) - Number(a.campus.id === store.campusId));
  const [cover, ...more] = product.images;

  return (
    <div className="space-y-5">
      <ResellerTabs active="catalogue" />
      <OfflineNotice savedAt={new Date().toISOString()} />
      <Link href="/reseller/catalogue" className="inline-block text-sm font-semibold text-brand-700">
        ← Find products
      </Link>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="space-y-3">
        {cover && (
          // eslint-disable-next-line @next/next/no-img-element -- pre-sized WebP from our own pipeline
          <img src={cover.url} alt={cover.alt ?? product.title} className="aspect-square w-full rounded-2xl bg-stone-100 object-contain" fetchPriority="high" />
        )}
        {more.length > 0 && (
          <ul className="flex gap-2 overflow-x-auto" aria-label="More photos">
            {more.map((img) => (
              <li key={img.id} className="shrink-0">
                <a href={img.url} target="_blank" rel="noopener noreferrer" aria-label="Open photo">
                  {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized thumbnail */}
                  <img src={img.thumbUrl ?? img.url} alt="" width={80} height={80} loading="lazy" className="size-20 rounded-lg bg-stone-100 object-cover" />
                </a>
              </li>
            ))}
          </ul>
        )}
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{product.title}</h1>
          <p className="mt-1 text-sm text-stone-600">
            {product.category} · by {product.supplier.businessName}
            {product.supplier.campus ? ` (${product.supplier.campus})` : ""}
            {product.supplier.rating ? ` · ★ ${product.supplier.rating.average.toFixed(1)} (${product.supplier.rating.count})` : ""}
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            {item && <Badge tone="brand">In your store</Badge>}
            {product.allowPayOnDelivery && <Badge>Pay on delivery</Badge>}
          </div>
        </div>
      </div>

      {product.availability === "unavailable" && (
        <Alert tone="warning">The supplier has paused or deleted this product, so it&apos;s hidden from your store. You can remove it.</Alert>
      )}
      {product.availability === "sold_out" && <Alert tone="info">Sold out for now. It shows as sold out in your store until the supplier restocks.</Alert>}

      {item && productUrl && range && product.availability === "available" && (
        <Card className="space-y-3 bg-brand-50 ring-brand-200">
          <div>
            <h2 className="font-bold">Share it</h2>
            <p className="text-sm text-stone-600">
              Buyers order from your link at{" "}
              <span className="font-semibold text-stone-900">
                {range.minKobo !== range.maxKobo ? "from " : ""}
                {formatNaira(range.minKobo)}
              </span>
              .
            </p>
          </div>
          <ShareButtons
            url={productUrl}
            message={productShareMessage({ title: product.title, priceKobo: range.minKobo, priceVaries: range.minKobo !== range.maxKobo, campus: storeCampus, url: productUrl })}
            card={{ url: `/s/${store.slug}/p/${item.code}/card`, fileName: shareCardFileName(item.code) }}
          />
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-brand-800">Preview the share picture</summary>
            {/* eslint-disable-next-line @next/next/no-img-element -- generated JPEG card, ≤100 KB */}
            <img src={`/s/${store.slug}/p/${item.code}/card`} alt={`Share picture for ${product.title}`} width={540} height={540} loading="lazy" className="mt-2 w-full max-w-sm rounded-xl ring-1 ring-stone-200" />
          </details>
          <Link href={`/s/${store.slug}/p/${item.code}`} className="inline-block text-sm font-semibold text-brand-700 underline">
            See it as a buyer
          </Link>
        </Card>
      )}

      <MarginCalculator
        key={item ? `${item.id}:${item.margin.type}:${item.margin.value}` : "new"}
        productId={product.id}
        options={product.options.map((o) => ({ label: o.label, baseKobo: o.baseKobo, stock: o.stock }))}
        platformFeeBps={config.platformFeeBps}
        maxOrderKobo={config.maxOrderKobo}
        item={item ? { id: item.id, margin: item.margin } : null}
        canAdd={product.availability === "available"}
      />

      <Card className="space-y-2">
        <h2 className="font-bold">Supplier price and stock</h2>
        <ul className="divide-y divide-stone-200 text-[15px]">
          {product.options.map((o) => (
            <li key={o.id} className="flex justify-between gap-3 py-1.5">
              <span>{o.label === "Default" ? "Price" : o.label}</span>
              <span className="tabular-nums">
                <span className="font-semibold">{formatNaira(o.baseKobo)}</span>{" "}
                <span className="text-sm text-stone-500">· {o.stock > 0 ? `${o.stock} in stock` : "sold out"}</span>
              </span>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="space-y-2">
        <h2 className="font-bold">Delivery</h2>
        <p className="text-sm text-stone-600">The supplier delivers. The buyer pays the delivery fee on top of your price; it goes to the supplier.</p>
        {deliveryRates.length === 0 ? (
          <p className="text-sm text-stone-600">The supplier hasn&apos;t set delivery options yet.</p>
        ) : (
          <ul className="space-y-1 text-[15px]">
            {deliveryRates.map((r) => (
              <li key={`${r.campus.id}-${r.method}`} className="flex justify-between gap-3">
                <span>
                  {DELIVERY_METHOD_LABEL[r.method]} · {r.campus.shortName}
                  {r.note && <span className="block text-sm text-stone-500">{r.note}</span>}
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{r.feeKobo === 0 ? "Free" : formatNaira(r.feeKobo)}</span>
              </li>
            ))}
          </ul>
        )}
        {product.allowPayOnDelivery && (
          <p className="text-sm text-stone-600">
            Pay on delivery: buyers can pay cash at handover on orders of {formatNaira(config.podMaxOrderKobo)} or less (more for buyers with a few completed
            orders).
          </p>
        )}
      </Card>

      <Card className="space-y-2">
        <h2 className="font-bold">About this product</h2>
        <p className="whitespace-pre-line text-[15px] text-stone-700">{product.description}</p>
      </Card>
    </div>
  );
}
