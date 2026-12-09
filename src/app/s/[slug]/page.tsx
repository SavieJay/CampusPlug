import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { Alert, Card } from "@/components/ui";
import { formatNaira } from "@/lib/money";
import { publicStorefront } from "@/server/dashboards";
import { db } from "@/server/db";
import { getT } from "@/server/i18n";

export async function generateMetadata({ params }: PageProps<"/s/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const store = await publicStorefront(db, slug);
  return { title: store?.name ?? "Store not found" };
}

/** Public storefront. Buyers see only selling prices; checkout is added on the product page. */
export default async function StorefrontPage({ params }: PageProps<"/s/[slug]">) {
  const { slug } = await params;
  const [store, { t }] = await Promise.all([publicStorefront(db, slug), getT()]);
  if (!store) notFound();

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold">{store.name}</h1>
        {store.tagline && <p className="mt-1 text-stone-600">{store.tagline}</p>}
        {store.campus && <p className="mt-1 text-sm text-stone-500">Delivers on {store.campus} campus</p>}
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
              <Card className="overflow-hidden p-0">
                {item.image ? (
                  <Image
                    src={item.image.url}
                    alt={item.image.alt ?? item.title}
                    width={300}
                    height={300}
                    sizes="(max-width: 640px) 50vw, 240px"
                    priority={i < 2}
                    className="aspect-square w-full object-cover"
                  />
                ) : (
                  <div className="aspect-square bg-stone-200" />
                )}
                <div className="p-3">
                  <p className="line-clamp-2 text-sm font-medium">{item.title}</p>
                  <p className="mt-1 font-bold text-brand-800">{formatNaira(item.priceKobo)}</p>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
