import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReportListing } from "@/components/ReportListing";
import { ShareButtons } from "@/components/ShareButtons";
import { Alert, Badge, Card, LinkButton } from "@/components/ui";
import { env } from "@/lib/env";
import { formatNaira } from "@/lib/money";
import { priceLabel, productShareMessage } from "@/lib/share";
import { DELIVERY_METHOD_LABEL } from "@/server/catalogue/delivery-rates";
import { db } from "@/server/db";
import { getT } from "@/server/i18n";
import { publicProduct } from "@/server/storefront/public";

export async function generateMetadata({ params }: PageProps<"/s/[slug]/p/[code]">): Promise<Metadata> {
  const { slug, code } = await params;
  const p = await publicProduct(db, slug, code);
  if (!p) return { title: "Product not found" };
  if (!p.available) return { title: `${p.title} · ${p.store.name}`, robots: { index: false } };
  const url = `${env().APP_URL}/s/${slug}/p/${code}`;
  const price = priceLabel(p.priceKobo, p.priceVaries);
  const description = `${price.charAt(0).toUpperCase()}${price.slice(1)}${p.deliveryCampus ? `, delivered on ${p.deliveryCampus} campus` : ""}. Order from ${p.store.name} on CampusPlug.`;
  return {
    title: `${p.title} · ${p.store.name}`,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      siteName: "CampusPlug",
      url,
      title: `${p.title}: ${price}`,
      description,
      // The share card (JPEG, ≤100 KB) is what WhatsApp shows in the link preview.
      images: [{ url: `${url}/card`, type: "image/jpeg", alt: p.title }],
    },
    twitter: { card: "summary_large_image" },
  };
}

/**
 * A product page reached from a reseller's share link. Shows the selling price only. "Order now" is a
 * plain GET form (works without JavaScript) that opens checkout with the chosen option.
 */
export default async function ProductPage({ params }: PageProps<"/s/[slug]/p/[code]">) {
  const { slug, code } = await params;
  const [p, { t }] = await Promise.all([publicProduct(db, slug, code), getT()]);
  if (!p) notFound();

  const storeLink = (
    <Link href={`/s/${p.store.slug}`} className="inline-block text-sm font-semibold text-brand-700">
      {t("product.back", { store: p.store.name })}
    </Link>
  );

  if (!p.available) {
    return (
      <div className="space-y-4">
        {storeLink}
        <Card className="space-y-3">
          <h1 className="text-xl font-bold">{t("product.unavailableTitle")}</h1>
          <p className="text-stone-600">{t("product.unavailableBody")}</p>
          <LinkButton href={`/s/${p.store.slug}`} block>
            {t("product.seeStore", { store: p.store.name })}
          </LinkButton>
        </Card>
      </div>
    );
  }

  const url = `${env().APP_URL}/s/${p.store.slug}/p/${p.code}`;
  const delivery = p.delivery.filter((d) => d.onStoreCampus);
  const shownDelivery = delivery.length > 0 ? delivery : p.delivery;
  // Ordering needs stock, an open store and somewhere the supplier delivers.
  const orderable = !p.soldOut && !p.store.isPaused && p.delivery.length > 0;
  const firstInStock = p.options.findIndex((o) => o.inStock);

  return (
    <article className="space-y-5">
      {storeLink}

      {p.images.length > 0 && (
        <div className="-mx-4 sm:mx-0">
          <ul className="flex snap-x snap-mandatory overflow-x-auto sm:rounded-2xl" aria-label="Photos">
            {p.images.map((img, i) => (
              <li key={img.url} className="w-full shrink-0 snap-center">
                {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized WebP (≤1080px, ≤200 KB) */}
                <img
                  src={img.url}
                  alt={p.images.length > 1 ? `${img.alt} (${t("product.photo", { n: i + 1, total: p.images.length })})` : img.alt}
                  width={img.width}
                  height={img.height}
                  loading={i === 0 ? "eager" : "lazy"}
                  fetchPriority={i === 0 ? "high" : "auto"}
                  decoding="async"
                  className="aspect-square w-full bg-stone-100 object-contain"
                />
              </li>
            ))}
          </ul>
          {p.images.length > 1 && (
            <p className="mt-1 px-4 text-center text-xs text-stone-500 sm:px-0" aria-hidden>
              {"● ".repeat(p.images.length).trim()}
            </p>
          )}
        </div>
      )}

      <header className="space-y-2">
        <h1 className="text-2xl font-bold tracking-tight">{p.title}</h1>
        <p className="text-2xl font-bold text-brand-800">{p.priceVaries ? t("store.from", { price: formatNaira(p.priceKobo) }) : formatNaira(p.priceKobo)}</p>
        <div className="flex flex-wrap gap-1">
          {p.soldOut && <Badge>{t("product.soldOut")}</Badge>}
          {p.payOnDelivery && !p.soldOut && <Badge tone="accent">{t("product.payOnDelivery")}</Badge>}
        </div>
        {p.deliveryCampus && <p className="text-sm text-stone-600">{t("store.deliversOn", { campus: p.deliveryCampus })}</p>}
      </header>

      {p.store.isPaused && <Alert tone="warning">{p.store.pauseMessage ?? t("store.paused")}</Alert>}

      {orderable ? (
        <form action={`/s/${p.store.slug}/p/${p.code}/checkout`} method="get">
          <Card className="space-y-3">
            {p.showOptions ? (
              <fieldset className="space-y-2">
                <legend className="mb-2 font-bold">{t("product.chooseOption")}</legend>
                {p.options.map((o, i) => (
                  <label
                    key={o.id}
                    className={`flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 ring-1 ring-stone-200 has-[:checked]:bg-brand-50 has-[:checked]:ring-2 has-[:checked]:ring-brand-500 ${o.inStock ? "" : "opacity-50"}`}
                  >
                    <input type="radio" name="option" value={o.id} required disabled={!o.inStock} defaultChecked={i === firstInStock} className="size-5 accent-brand-600" />
                    <span className="flex-1">
                      {o.label}
                      {!o.inStock && <span className="block text-xs text-stone-500">{t("product.soldOut")}</span>}
                      {o.lowStock && <span className="block text-xs text-accent-700">{t("product.onlyLeft", { count: o.lowStock })}</span>}
                    </span>
                    <span className="font-semibold tabular-nums">{formatNaira(o.priceKobo)}</span>
                  </label>
                ))}
              </fieldset>
            ) : (
              <>
                <input type="hidden" name="option" value={p.options[0]?.id} />
                {p.options[0]?.lowStock && <p className="text-sm text-accent-700">{t("product.onlyLeft", { count: p.options[0].lowStock })}</p>}
              </>
            )}
            <button type="submit" className="flex min-h-12 w-full items-center justify-center rounded-xl bg-brand-600 px-4 text-base font-semibold text-white hover:bg-brand-700">
              {t("product.order")}
            </button>
            <p className="text-center text-xs text-stone-500">{t("product.orderHint")}</p>
          </Card>
        </form>
      ) : p.showOptions && (
        <Card className="space-y-2">
          <h2 className="font-bold">{t("product.options")}</h2>
          <ul className="divide-y divide-stone-200">
            {p.options.map((o) => (
              <li key={o.label} className="flex items-center justify-between gap-3 py-2">
                <span className={o.inStock ? "" : "text-stone-400 line-through"}>{o.label}</span>
                <span className="text-right">
                  <span className="font-semibold tabular-nums">{formatNaira(o.priceKobo)}</span>
                  {!o.inStock && <span className="block text-xs text-stone-500">{t("product.soldOut")}</span>}
                  {o.lowStock && <span className="block text-xs text-accent-700">{t("product.onlyLeft", { count: o.lowStock })}</span>}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="space-y-2">
        <h2 className="font-bold">{t("product.about")}</h2>
        <p className="whitespace-pre-line text-[15px] text-stone-700">{p.description}</p>
      </Card>

      {shownDelivery.length > 0 && (
        <Card className="space-y-2">
          <h2 className="font-bold">{t("product.delivery")}</h2>
          <p className="text-sm text-stone-600">{t("product.deliveryHint")}</p>
          <ul className="space-y-1.5 text-[15px]">
            {shownDelivery.map((d) => (
              <li key={`${d.campus}-${d.method}`} className="flex justify-between gap-3">
                <span>
                  {DELIVERY_METHOD_LABEL[d.method]}
                  {!d.onStoreCampus && ` · ${d.campus}`}
                  {d.note && <span className="block text-sm text-stone-500">{d.note}</span>}
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{d.feeKobo === 0 ? t("product.free") : formatNaira(d.feeKobo)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <section aria-labelledby="share-heading" className="space-y-2">
        <h2 id="share-heading" className="font-bold">
          {t("product.share")}
        </h2>
        <ShareButtons
          url={url}
          message={productShareMessage({ title: p.title, priceKobo: p.priceKobo, priceVaries: p.priceVaries, campus: p.deliveryCampus, url })}
          label="WhatsApp"
        />
      </section>

      <ReportListing store={p.store.slug} code={p.code} label={t("product.report")} />
    </article>
  );
}
