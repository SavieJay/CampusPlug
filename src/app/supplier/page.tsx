import type { Metadata } from "next";
import Link from "next/link";
import { ProductPhoto } from "@/components/ProductPhoto";
import { ShopPauseForm } from "@/components/supplier/ShopPauseForm";
import { SupplierTabs } from "@/components/supplier/SupplierTabs";
import { Alert, Badge, Card, LinkButton, PageTitle, Stat } from "@/components/ui";
import { BADGE_LABEL, ratingSummary, supplierBadges } from "@/lib/badges";
import { formatNaira } from "@/lib/money";
import { requireArea } from "@/server/auth/current";
import { DELIVERY_METHOD_LABEL } from "@/server/catalogue/delivery-rates";
import { PRODUCT_NOTICES, STATUS_BADGE } from "@/server/catalogue/supplier-pages";
import { LOW_STOCK_THRESHOLD, supplierOverview } from "@/server/dashboards";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "Supplier dashboard" };

export default async function SupplierPage({ searchParams }: PageProps<"/supplier">) {
  const user = await requireArea("supplier");
  const [data, query] = await Promise.all([supplierOverview(db, user.id), searchParams]);
  if (!data) {
    return <Alert tone="warning">Your supplier profile is missing. Please contact support.</Alert>;
  }
  const { profile } = data;
  const notice = typeof query.notice === "string" ? PRODUCT_NOTICES[query.notice] : undefined;
  const owes = data.availableKobo < 0;
  const badges = supplierBadges(profile);
  const rating = ratingSummary(profile.ratingSum, profile.ratingCount);

  return (
    <div className="space-y-5">
      <SupplierTabs active="products" todo={data.ordersToFulfil} />
      <PageTitle
        title={profile.businessName}
        subtitle={profile.campus ? `Supplier · ${profile.campus.shortName}` : "Supplier"}
        action={
          <LinkButton href="/supplier/products/new" className="shrink-0">
            Add product
          </LinkButton>
        }
      />

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {profile.kycStatus !== "VERIFIED" && (
        <Alert tone="warning">
          {profile.kycStatus === "PENDING"
            ? "We're checking your identity. We'll text you when it's done; then you can withdraw."
            : "Verify your identity (BVN or NIN) before you can withdraw. Your earnings are kept safe until then."}{" "}
          {profile.kycStatus !== "PENDING" && (
            <Link href="/supplier/verify" className="font-semibold underline">
              Verify now
            </Link>
          )}
        </Alert>
      )}
      {data.openDisputes > 0 && (
        <Alert tone="warning">
          A buyer reported a problem with {data.openDisputes === 1 ? "an order" : `${data.openDisputes} orders`}.{" "}
          <Link href="/supplier/orders" className="font-semibold underline">
            Give your side
          </Link>
        </Alert>
      )}
      {data.takenDown.map((p) => (
        <Alert key={p.id} tone="error">
          CampusPlug took down &ldquo;{p.title}&rdquo;: {p.moderationNote}
        </Alert>
      ))}

      <ShopPauseForm isPaused={profile.isPaused} pauseMessage={profile.pauseMessage} reopenOn={profile.pausedUntil ? lagosDate(profile.pausedUntil) : null} />

      {(badges.length > 0 || rating) && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-stone-700">
          {badges.map((b) => (
            <Badge key={b} tone="brand">
              {BADGE_LABEL[b]}
            </Badge>
          ))}
          {rating && (
            <span>
              ★ {rating.average.toFixed(1)} from {rating.count} {rating.count === 1 ? "rating" : "ratings"}
            </span>
          )}
        </p>
      )}

      <section aria-label="Summary" className="grid grid-cols-2 gap-3">
        <Link href="/supplier/orders" className="block rounded-2xl hover:ring-2 hover:ring-brand-500">
          <Stat label="Orders to fulfil" value={data.ordersToFulfil} hint="See orders →" />
        </Link>
        <Stat label="Low stock" value={data.lowStock} hint={`${LOW_STOCK_THRESHOLD} or fewer left`} />
        <Stat
          label={owes ? "You owe" : "Available earnings"}
          value={formatNaira(Math.abs(data.availableKobo))}
          hint={owes ? "Resellers' profit on pay-on-delivery orders" : undefined}
        />
        <Link href="/payouts" className="block rounded-2xl hover:ring-2 hover:ring-brand-500">
          <Stat label="Pending payouts" value={formatNaira(data.pendingPayoutsKobo)} hint="Withdraw →" />
        </Link>
      </section>

      <Card className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-bold">Delivery</h2>
          <Link href="/supplier/delivery" className="text-sm font-semibold text-brand-700">
            Edit
          </Link>
        </div>
        {data.deliveryRates.length === 0 ? (
          <p className="text-sm text-stone-600">Set how buyers get their orders and what you charge.</p>
        ) : (
          <ul className="space-y-1 text-sm text-stone-700">
            {data.deliveryRates.map((r) => (
              <li key={`${r.campus.shortName}-${r.method}`} className="flex justify-between gap-3">
                <span>
                  {DELIVERY_METHOD_LABEL[r.method]} · {r.campus.shortName}
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{r.feeKobo === 0 ? "Free" : formatNaira(r.feeKobo)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <section aria-labelledby="products-heading" className="space-y-3">
        <h2 id="products-heading" className="text-lg font-bold">
          Your products
        </h2>
        {data.products.length === 0 ? (
          <Card className="space-y-3">
            <p className="text-sm text-stone-600">You haven&apos;t listed any products yet. Add one with a few photos and resellers can start selling it.</p>
            <LinkButton href="/supplier/products/new" block>
              Add your first product
            </LinkButton>
          </Card>
        ) : (
          <ul className="divide-y divide-stone-200 overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200">
            {data.products.map((p, i) => {
              const badge = STATUS_BADGE[p.status] ?? { label: p.status, tone: "neutral" as const };
              return (
                <li key={p.id}>
                  <Link href={`/supplier/products/${p.id}`} className="flex items-center gap-3 p-3 hover:bg-stone-50">
                    <ProductPhoto src={p.image?.url} alt="" size={56} priority={i < 4} className="size-14" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{p.title}</p>
                      <p className="text-sm text-stone-600">
                        {formatNaira(p.basePriceKobo)} · {p.totalStock} in stock
                      </p>
                    </div>
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

/** YYYY-MM-DD in Lagos, for a date input and "until" text. */
function lagosDate(d: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
