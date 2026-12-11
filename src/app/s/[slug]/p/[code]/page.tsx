import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { WhatsAppIcon } from "@/components/WhatsAppIcon";
import { itemShareText, whatsAppShareHref } from "@/lib/share";
import { Alert, Card } from "@/components/ui";
import { env } from "@/lib/env";
import { formatNaira } from "@/lib/money";
import { DELIVERY_METHOD_LABEL } from "@/server/catalogue/delivery-rates";
import { db } from "@/server/db";
import { priceLabel, publicStoreItem } from "@/server/storefront/public";

export async function generateMetadata({ params }: PageProps<"/s/[slug]/p/[code]">): Promise<Metadata> {
  const { slug, code } = await params;
  const found = await publicStoreItem(db, slug, code);
  if (!found?.item) return { title: found ? found.store.name : "Not found", robots: { index: false } };
  const { store, item } = found;
  const price = priceLabel(item, formatNaira);
  const card = { url: `/s/${slug}/p/${code}/card.jpg`, width: 800, height: 1000, alt: `${item.title}, ${price}` };
  return {
    title: `${item.title} – ${price}`,
    description: `Order from ${store.name} on CampusPlug. Delivered on campus.`,
    openGraph: { title: `${item.title} – ${price}`, description: `Order from ${store.name}. Delivered on campus.`, images: [card], type: "website" },
    twitter: { card: "summary_large_image", images: [card.url] },
  };
}

/** What a buyer sees from a reseller's share link. Selling prices only. */
export default async function PublicProductPage({ params }: PageProps<"/s/[slug]/p/[code]">) {
  const { slug, code } = await params;
  const found = await publicStoreItem(db, slug, code);
  if (!found) notFound();
  const { store, item } = found;

  if (!item) {
    return (
      <Card className="space-y-3">
        <h1 className="text-xl font-bold">This product is no longer available</h1>
        <p className="text-sm text-stone-600">{store.name} isn&apos;t selling it any more.</p>
        <Link href={`/s/${store.slug}`} className="inline-flex min-h-11 items-center font-semibold text-brand-700">
          See what else {store.name} sells →
        </Link>
      </Card>
    );
  }

  const price = priceLabel(item, formatNaira);
  const url = `${env().APP_URL}/s/${store.slug}/p/${item.code}`;
  const canOrder = !store.isPaused && !item.soldOut;

  return (
    <div className="space-y-5">
      <Link href={`/s/${store.slug}`} className="inline-block text-sm font-semibold text-brand-700">
        ← {store.name}
      </Link>

      {item.images.length > 0 && (
        <ul className="-mx-4 flex snap-x snap-mandatory gap-2 overflow-x-auto px-4" aria-label="Photos">
          {item.images.map((img, i) => (
            <li key={img.url} className="w-[85%] shrink-0 snap-center sm:w-1/2">
              {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized WebP from our pipeline */}
              <img src={img.url} alt={img.alt ?? item.title} width={img.width} height={img.height} loading={i === 0 ? "eager" : "lazy"} className="aspect-square w-full rounded-2xl bg-stone-100 object-cover" />
            </li>
          ))}
        </ul>
      )}

      <div>
        <h1 className="text-2xl font-bold">{item.title}</h1>
        <p className="mt-1 text-2xl font-bold text-brand-800">{price}</p>
        {item.soldOut && <p className="mt-1 font-semibold text-red-700">Sold out</p>}
      </div>

      {store.isPaused && <Alert tone="warning">{store.pauseMessage ?? `${store.name} is taking a break. You can't order right now.`}</Alert>}

      {item.options.length > 0 && (
        <Card className="space-y-2">
          <h2 className="font-bold">Options</h2>
          <ul className="space-y-1 text-sm">
            {item.options.map((o) => (
              <li key={o.id} className="flex justify-between gap-3">
                <span className={o.inStock ? "" : "text-stone-400 line-through"}>{o.label}</span>
                <span className="font-semibold tabular-nums">{o.inStock ? formatNaira(o.priceKobo) : "Sold out"}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="space-y-2">
        <button type="button" disabled className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-brand-600/50 px-4 font-semibold text-white">
          Order now
        </button>
        <p className="text-center text-sm text-stone-500">{canOrder ? "Online ordering is coming soon." : "Ordering isn't available right now."}</p>
      </div>

      <Card className="space-y-2">
        <h2 className="font-bold">About this product</h2>
        <p className="whitespace-pre-line text-sm text-stone-700">{item.description}</p>
      </Card>

      {item.delivery.length > 0 && (
        <Card className="space-y-2">
          <h2 className="font-bold">Delivery</h2>
          <ul className="space-y-1 text-sm">
            {item.delivery.map((d) => (
              <li key={`${d.campus}-${d.method}`} className="flex justify-between gap-3">
                <span>
                  {DELIVERY_METHOD_LABEL[d.method]} · {d.campus}
                  {d.note ? <span className="block text-xs text-stone-500">{d.note}</span> : null}
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{d.feeKobo === 0 ? "Free" : formatNaira(d.feeKobo)}</span>
              </li>
            ))}
          </ul>
          {item.allowPayOnDelivery && <p className="text-sm text-stone-600">Pay on delivery may be available for your order.</p>}
        </Card>
      )}

      <a
        href={whatsAppShareHref(itemShareText(item.title, price, url))}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-[#1f8f4e]"
      >
        <WhatsAppIcon />
        Share with a friend
      </a>
    </div>
  );
}
