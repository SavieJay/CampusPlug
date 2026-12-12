import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProductPhoto } from "@/components/ProductPhoto";
import { ReportListing } from "@/components/ReportListing";
import { Alert, Badge, Card } from "@/components/ui";
import { env } from "@/lib/env";
import { formatNaira } from "@/lib/money";
import { db } from "@/server/db";
import { getT } from "@/server/i18n";
import { publicStorefront } from "@/server/storefront/public";

export async function generateMetadata({ params }: PageProps<"/s/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const store = await publicStorefront(db, slug);
  if (!store) return { title: "Store not found" };
  const url = `${env().APP_URL}/s/${store.slug}`;
  const description = store.tagline ?? `Order from ${store.name} on CampusPlug${store.campus ? `, delivered on ${store.campus} campus` : ""}.`;
  const cover = store.items.find((i) => !i.soldOut);
  return {
    title: store.name,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      siteName: "CampusPlug",
      url,
      title: store.name,
      description,
      // WhatsApp shows this in the link preview: the first product's share card (JPEG, ≤100 KB).
      ...(cover ? { images: [{ url: `${url}/p/${cover.code}/card`, type: "image/jpeg", alt: cover.title }] } : {}),
    },
  };
}

/** Public storefront. Buyers see only selling prices; each product opens its own page. */
export default async function StorefrontPage({ params }: PageProps<"/s/[slug]">) {
  const { slug } = await params;
  const [store, { t, locale }] = await Promise.all([publicStorefront(db, slug), getT()]);
  if (!store) notFound();

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold">{store.name}</h1>
        {store.tagline && <p className="mt-1 text-stone-600">{store.tagline}</p>}
        {store.campus && <p className="mt-1 text-sm text-stone-500">{t("store.deliversOn", { campus: store.campus })}</p>}
        {(store.badges.length > 0 || store.rating) && (
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-stone-700" data-testid="store-trust">
            {store.badges.map((b) => (
              <Badge key={b} tone="brand">
                {t(`badge.${b}`)}
              </Badge>
            ))}
            {store.rating && <span>{t("store.rating", { rating: store.rating.average.toFixed(1), count: String(store.rating.count) })}</span>}
          </p>
        )}
      </header>

      {store.isPaused && <Alert tone="warning">{store.pauseMessage ?? t("store.paused")}</Alert>}

      {store.items.length === 0 ? (
        <Card>
          <p className="text-sm text-stone-600">{t("store.empty")}</p>
        </Card>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {store.items.map((item, i) => (
            <li key={item.code}>
              <Link href={`/s/${store.slug}/p/${item.code}`} className="block h-full">
                <Card className="h-full overflow-hidden p-0 transition hover:ring-brand-500">
                  <div className="relative">
                    <ProductPhoto
                      src={item.image?.url}
                      alt={item.image?.alt ?? item.title}
                      size={360}
                      priority={i < 2}
                      className={`aspect-square h-auto w-full rounded-none ${item.soldOut ? "opacity-60" : ""}`}
                    />
                    {item.soldOut && (
                      <span className="absolute left-2 top-2">
                        <Badge>{t("store.soldOut")}</Badge>
                      </span>
                    )}
                  </div>
                  <div className="p-3">
                    <p className="line-clamp-2 text-sm font-medium">{item.title}</p>
                    <p className="mt-1 font-bold text-brand-800">
                      {item.priceVaries ? t("store.from", { price: formatNaira(item.priceKobo) }) : formatNaira(item.priceKobo)}
                    </p>
                  </div>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <ReportListing store={store.slug} label={t("store.report")} locale={locale} />
    </div>
  );
}
