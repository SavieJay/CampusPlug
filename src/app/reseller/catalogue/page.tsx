import type { Metadata } from "next";
import { BADGE_LABEL } from "@/lib/badges";
import Link from "next/link";
import { ProductPhoto } from "@/components/ProductPhoto";
import { OfflineNotice } from "@/components/reseller/OfflineNotice";
import { ResellerTabs } from "@/components/reseller/ResellerTabs";
import { Badge, Card, Input, PageTitle, Select } from "@/components/ui";
import { formatNaira } from "@/lib/money";
import { requireArea } from "@/server/auth/current";
import {
  browseCatalogue,
  CATALOGUE_SORTS,
  catalogueFilters,
  catalogueSearchParams,
  parseCatalogueQuery,
  SORT_LABEL,
} from "@/server/catalogue/browse";
import { db } from "@/server/db";
import { resellerStoreForUser } from "@/server/storefront/store";

export const metadata: Metadata = { title: "Find products" };

/**
 * The reseller catalogue. Search and filters are a plain GET form, so it works without JavaScript and
 * every result page is a shareable, cacheable URL. Promoted (boosted) products lead each page.
 */
export default async function CataloguePage({ searchParams }: PageProps<"/reseller/catalogue">) {
  const user = await requireArea("reseller");
  const [{ store }, params, filters] = await Promise.all([resellerStoreForUser(db, user.id), searchParams, catalogueFilters(db)]);
  const defaultCampusId = store.campusId ?? user.homeCampusId;
  const query = parseCatalogueQuery(params, defaultCampusId);
  const result = await browseCatalogue(db, { query, storefrontId: store.id });
  const campus = filters.campuses.find((c) => c.id === query.campusId);
  const filtersOpen = !!query.categoryId || query.payOnDelivery || query.sort !== "newest" || query.campusId !== defaultCampusId;
  const pageHref = (page: number) => {
    const qs = catalogueSearchParams({ ...query, page: result.page }, defaultCampusId, page).toString();
    return `/reseller/catalogue${qs ? `?${qs}` : ""}`;
  };

  return (
    <div className="space-y-4">
      <ResellerTabs active="catalogue" />
      <OfflineNotice savedAt={new Date().toISOString()} />
      <PageTitle
        title="Find products to sell"
        subtitle={`${result.total} ${result.total === 1 ? "product" : "products"}${campus ? ` delivered on ${campus.shortName}` : " on all campuses"}${query.q ? ` matching “${query.q}”` : ""}`}
      />

      <form action="/reseller/catalogue" method="get" role="search" className="space-y-3">
        <div className="flex gap-2">
          <label htmlFor="q" className="sr-only">
            Search products
          </label>
          <Input id="q" name="q" type="search" defaultValue={query.q} placeholder="Search: noodles, jeans, charger…" maxLength={60} enterKeyHint="search" />
          <button type="submit" className="min-h-11 shrink-0 rounded-xl bg-brand-600 px-4 text-[15px] font-semibold text-white hover:bg-brand-700">
            Search
          </button>
        </div>
        <details open={filtersOpen} className="rounded-xl bg-white ring-1 ring-stone-200">
          <summary className="min-h-11 cursor-pointer px-3 py-2.5 text-[15px] font-semibold text-stone-800">Filters and sort</summary>
          <div className="grid gap-3 px-3 pb-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="category" className="block text-sm font-semibold text-stone-800">
                Category
              </label>
              <Select id="category" name="category" defaultValue={query.categoryId ?? ""}>
                <option value="">All categories</option>
                {filters.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="campus" className="block text-sm font-semibold text-stone-800">
                Delivers to
              </label>
              <Select id="campus" name="campus" defaultValue={query.campusId ?? "any"}>
                <option value="any">Any campus</option>
                {filters.campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.shortName}
                    {c.id === defaultCampusId ? " (your campus)" : ""}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="sort" className="block text-sm font-semibold text-stone-800">
                Sort by
              </label>
              <Select id="sort" name="sort" defaultValue={query.sort}>
                {CATALOGUE_SORTS.map((s) => (
                  <option key={s} value={s}>
                    {SORT_LABEL[s]}
                  </option>
                ))}
              </Select>
            </div>
            <label className="flex items-center gap-3 self-end py-2">
              <input type="checkbox" name="pod" value="1" defaultChecked={query.payOnDelivery} className="size-5 accent-brand-600" />
              <span className="text-[15px]">Pay on delivery only</span>
            </label>
            <button type="submit" className="min-h-11 rounded-xl bg-white px-4 text-[15px] font-semibold text-stone-900 ring-1 ring-stone-300 hover:bg-stone-100 sm:col-span-2">
              Apply
            </button>
          </div>
        </details>
      </form>

      {result.items.length === 0 ? (
        <Card className="space-y-2">
          <p className="font-semibold">No products match.</p>
          <p className="text-sm text-stone-600">Try fewer words, another category, or products from any campus.</p>
          <Link href="/reseller/catalogue?campus=any" className="inline-flex min-h-11 items-center text-[15px] font-semibold text-brand-700 underline">
            Show everything
          </Link>
        </Card>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Products">
          {result.items.map((p, i) => (
            <li key={p.id}>
              <Link href={`/reseller/catalogue/${p.id}`} className="block h-full">
                <Card className={`h-full overflow-hidden p-0 transition hover:ring-brand-500 ${p.promoted ? "ring-accent-400" : ""}`}>
                  <div className="relative">
                    <ProductPhoto src={p.imageUrl} alt="" size={360} priority={i < 2} className="aspect-square h-auto w-full rounded-none" />
                    {p.promoted && (
                      <span className="absolute left-2 top-2">
                        <Badge tone="accent">Promoted</Badge>
                      </span>
                    )}
                  </div>
                  <div className="space-y-1 p-3">
                    <p className="line-clamp-2 text-sm font-medium">{p.title}</p>
                    <p className="text-sm">
                      <span className="text-stone-500">{p.minBaseKobo !== p.maxBaseKobo ? "Supplier price from " : "Supplier price "}</span>
                      <span className="font-bold text-stone-900">{formatNaira(p.minBaseKobo)}</span>
                    </p>
                    <p className="truncate text-xs text-stone-500">
                      {p.supplierName}
                      {p.supplierCampus ? ` · ${p.supplierCampus}` : ""}
                      {p.supplierRating ? ` · ★ ${p.supplierRating.average.toFixed(1)} (${p.supplierRating.count})` : ""}
                    </p>
                    {(p.inMyStore || p.payOnDelivery || p.supplierBadges.length > 0) && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {p.supplierBadges.map((b) => (
                          <Badge key={b} tone="accent">
                            {BADGE_LABEL[b]}
                          </Badge>
                        ))}
                        {p.inMyStore && <Badge tone="brand">In your store</Badge>}
                        {p.payOnDelivery && <Badge>Pay on delivery</Badge>}
                      </div>
                    )}
                  </div>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {result.pageCount > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-between gap-3">
          {result.page > 1 ? (
            <Link href={pageHref(result.page - 1)} className="inline-flex min-h-11 items-center rounded-xl px-3 font-semibold text-brand-700 ring-1 ring-stone-300" rel="prev">
              ← Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-sm text-stone-600">
            Page {result.page} of {result.pageCount}
          </span>
          {result.page < result.pageCount ? (
            <Link href={pageHref(result.page + 1)} className="inline-flex min-h-11 items-center rounded-xl px-3 font-semibold text-brand-700 ring-1 ring-stone-300" rel="next">
              Next →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
