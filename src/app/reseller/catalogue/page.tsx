import type { Metadata } from "next";
import Link from "next/link";
import { ProductPhoto } from "@/components/ProductPhoto";
import { Badge, Button, Card, Input, PageTitle, Select } from "@/components/ui";
import { formatNaira, koboToNairaInput } from "@/lib/money";
import { requireArea } from "@/server/auth/current";
import { browseCatalogue, catalogueFilterOptions, parseCatalogueParams, type CatalogueCard, type CatalogueFilters } from "@/server/catalogue/catalogue";
import { db } from "@/server/db";
import { resellerForUser } from "@/server/reseller/store";

export const metadata: Metadata = { title: "Find products to sell" };

function queryString(f: CatalogueFilters, page: number) {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.campus) p.set("campus", f.campus);
  if (f.category) p.set("category", f.category);
  if (f.minKobo) p.set("min", koboToNairaInput(f.minKobo));
  if (f.maxKobo) p.set("max", koboToNairaInput(f.maxKobo));
  if (f.minRating) p.set("rating", String(f.minRating));
  if (f.sort !== "new") p.set("sort", f.sort);
  if (page > 1) p.set("page", String(page));
  const s = p.toString();
  return s ? `?${s}` : "";
}

function ProductCard({ card, priority }: { card: CatalogueCard; priority: boolean }) {
  return (
    <li>
      <Link href={`/reseller/products/${card.id}`} className="block h-full overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200 hover:ring-brand-500">
        <div className="relative">
          <ProductPhoto src={card.image} alt="" size={360} priority={priority} className="aspect-square h-auto w-full rounded-none" />
          <div className="absolute left-2 top-2 flex flex-col items-start gap-1">
            {card.promoted && <Badge tone="accent">Promoted</Badge>}
            {card.inMyStore && <Badge tone="brand">In your store</Badge>}
          </div>
        </div>
        <div className="space-y-1 p-3">
          <p className="line-clamp-2 text-sm font-medium">{card.title}</p>
          <p className="text-sm">
            <span className="text-stone-500">Supplier price </span>
            <span className="font-bold">{formatNaira(card.basePriceKobo)}</span>
          </p>
          <p className="truncate text-xs text-stone-500">
            {card.supplier}
            {card.rating !== null ? ` · ★ ${card.rating}` : ""} · {card.campus}
          </p>
          <p className="text-xs text-stone-500">
            {card.stock} in stock{card.allowPayOnDelivery ? " · Pay on delivery" : ""}
          </p>
        </div>
      </Link>
    </li>
  );
}

export default async function CataloguePage({ searchParams }: PageProps<"/reseller/catalogue">) {
  const user = await requireArea("reseller");
  const [ctx, params] = await Promise.all([resellerForUser(db, user.id), searchParams]);
  const filters = parseCatalogueParams(params);
  const [result, options] = await Promise.all([
    browseCatalogue(db, filters, { homeCampusId: ctx.storefront.campusId, storefrontId: ctx.storefront.id }),
    catalogueFilterOptions(db),
  ]);
  const activeFilters = [filters.campus, filters.category, filters.minKobo, filters.maxKobo, filters.minRating].filter((v) => v !== undefined).length + (filters.sort !== "new" ? 1 : 0);
  const cards = [...result.promoted, ...result.items];

  return (
    <div className="space-y-4">
      <Link href="/reseller" className="inline-block text-sm font-semibold text-brand-700">
        ← Reseller dashboard
      </Link>
      <PageTitle title="Find products to sell" subtitle="Pick products, set your profit, share on WhatsApp. No stock, no upfront money." />

      <form method="get" className="space-y-3" role="search">
        <div className="flex gap-2">
          <label htmlFor="catalogue-q" className="sr-only">
            Search products
          </label>
          <Input id="catalogue-q" name="q" type="search" defaultValue={filters.q ?? ""} placeholder="Search e.g. noodles, hoodie" className="flex-1" />
          <Button type="submit">Search</Button>
        </div>
        <details className="rounded-xl bg-white ring-1 ring-stone-200" open={activeFilters > 0}>
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-semibold">
            Filters{activeFilters > 0 ? ` (${activeFilters})` : ""}
          </summary>
          <div className="grid grid-cols-2 gap-3 px-4 pb-4">
            <label className="space-y-1 text-sm font-semibold">
              <span>Campus</span>
              <Select name="campus" defaultValue={filters.campus ?? ""}>
                <option value="">My campus</option>
                <option value="all">All campuses</option>
                {options.campuses.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.shortName}
                  </option>
                ))}
              </Select>
            </label>
            <label className="space-y-1 text-sm font-semibold">
              <span>Category</span>
              <Select name="category" defaultValue={filters.category ?? ""}>
                <option value="">All</option>
                {options.categories.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="space-y-1 text-sm font-semibold">
              <span>Min price (₦)</span>
              <Input name="min" inputMode="decimal" defaultValue={koboToNairaInput(filters.minKobo)} />
            </label>
            <label className="space-y-1 text-sm font-semibold">
              <span>Max price (₦)</span>
              <Input name="max" inputMode="decimal" defaultValue={koboToNairaInput(filters.maxKobo)} />
            </label>
            <label className="space-y-1 text-sm font-semibold">
              <span>Supplier rating</span>
              <Select name="rating" defaultValue={filters.minRating ? String(filters.minRating) : ""}>
                <option value="">Any</option>
                <option value="4">4★ and up</option>
                <option value="3">3★ and up</option>
              </Select>
            </label>
            <label className="space-y-1 text-sm font-semibold">
              <span>Sort</span>
              <Select name="sort" defaultValue={filters.sort}>
                <option value="new">Newest</option>
                <option value="price_asc">Price: low to high</option>
                <option value="price_desc">Price: high to low</option>
              </Select>
            </label>
            <div className="col-span-2 flex gap-2">
              <Button type="submit" className="flex-1">
                Apply filters
              </Button>
              <Link href="/reseller/catalogue" className="inline-flex min-h-11 items-center px-3 text-sm font-semibold text-brand-700">
                Clear
              </Link>
            </div>
          </div>
        </details>
      </form>

      {cards.length === 0 ? (
        <Card className="space-y-2">
          <p className="font-semibold">No products match.</p>
          <p className="text-sm text-stone-600">
            Try another search, or{" "}
            <Link href="/reseller/catalogue?campus=all" className="font-semibold text-brand-700">
              look on all campuses
            </Link>
            .
          </p>
        </Card>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Products">
          {cards.map((card, i) => (
            <ProductCard key={card.id} card={card} priority={i < 4} />
          ))}
        </ul>
      )}

      {(result.page > 1 || result.hasMore) && (
        <nav aria-label="Pages" className="flex items-center justify-between">
          {result.page > 1 ? (
            <Link href={`/reseller/catalogue${queryString(filters, result.page - 1)}`} className="min-h-11 py-3 text-sm font-semibold text-brand-700">
              ← Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-sm text-stone-500">Page {result.page}</span>
          {result.hasMore ? (
            <Link href={`/reseller/catalogue${queryString(filters, result.page + 1)}`} className="min-h-11 py-3 text-sm font-semibold text-brand-700">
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
