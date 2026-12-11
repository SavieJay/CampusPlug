import type { Metadata } from "next";
import { AdminForm } from "@/components/admin/AdminForm";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { ProductPhoto } from "@/components/ProductPhoto";
import { Badge, Card, PageTitle } from "@/components/ui";
import { formatNaira } from "@/lib/money";
import { adminTabCounts } from "@/server/admin/admin";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";
import { listingsInReview, openReports, REPORT_REASON_LABEL, suspendedStores } from "@/server/trust/moderation";

export const metadata: Metadata = { title: "Moderation · Admin" };

const day = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });

/** Reports from buyers, listings the prohibited-items screen held, and stores taken down (D27, D63). */
export default async function AdminModerationPage() {
  await requireArea("admin");
  const [groups, listings, stores, counts] = await Promise.all([openReports(db), listingsInReview(db), suspendedStores(db), adminTabCounts(db)]);

  return (
    <div className="space-y-5">
      <AdminTabs active="moderation" counts={counts} />
      <PageTitle title="Moderation" subtitle="Reports and listings waiting for a decision" />

      <section aria-labelledby="reports-heading" className="space-y-3">
        <h2 id="reports-heading" className="text-lg font-bold">
          Reports ({groups.reduce((n, g) => n + g.reports.length, 0)})
        </h2>
        {groups.length === 0 && <Card className="text-stone-600">No open reports.</Card>}
        {groups.map((g) => (
          <Card key={g.key} className="space-y-3" data-testid={`report-${g.kind}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold">{g.title}</h3>
                <p className="text-sm text-stone-600">
                  {g.kind === "product" ? "Product" : "Store"} · {g.subtitle}
                </p>
              </div>
              <Badge tone="accent">
                {g.reports.length} {g.reports.length === 1 ? "report" : "reports"}
              </Badge>
            </div>
            <ul className="space-y-1 text-sm">
              {g.reports.map((r) => (
                <li key={r.id}>
                  <span className="font-semibold">{REPORT_REASON_LABEL[r.reason]}</span> · {day.format(r.createdAt)}
                  {r.details && <span className="block text-stone-600">{r.details}</span>}
                </li>
              ))}
            </ul>
            <AdminForm
              endpoint="/api/admin/reports"
              done="Done."
              fields={[{ name: "note", label: "Note", hint: g.kind === "product" ? "The supplier sees it if the listing is removed." : "The reseller sees it if the store is taken down." }]}
              actions={[
                { label: "Dismiss", json: { target: g.kind, id: g.id, decision: "dismiss" }, variant: "secondary" },
                g.kind === "product"
                  ? { label: "Remove listing", json: { target: g.kind, id: g.id, decision: "remove_product" }, variant: "danger", confirm: "It disappears from every store." }
                  : { label: "Take store down", json: { target: g.kind, id: g.id, decision: "suspend_store" }, variant: "danger", confirm: "The store and its links stop working." },
              ]}
            />
          </Card>
        ))}
      </section>

      <section aria-labelledby="review-heading" className="space-y-3">
        <h2 id="review-heading" className="text-lg font-bold">
          Listings in review ({listings.length})
        </h2>
        {listings.length === 0 && <Card className="text-stone-600">Nothing held by the screen.</Card>}
        {listings.map((p) => (
          <Card key={p.id} className="space-y-3">
            <div className="flex gap-3">
              <ProductPhoto src={p.images[0]?.thumbUrl ?? p.images[0]?.url} alt="" size={64} className="size-16" />
              <div className="min-w-0 flex-1">
                <h3 className="font-bold">{p.title}</h3>
                <p className="text-sm text-stone-600">
                  {p.supplier.businessName} · {formatNaira(p.basePriceKobo)}
                </p>
                {p.matches.length > 0 && <p className="text-sm text-red-800">Matched: {p.matches.join(", ")}</p>}
              </div>
            </div>
            <p className="line-clamp-4 text-sm whitespace-pre-line text-stone-700">{p.description}</p>
            <AdminForm
              endpoint={`/api/admin/listings/${p.id}`}
              done="Done."
              fields={[{ name: "note", label: "Reason (needed to reject; the supplier sees it)" }]}
              actions={[
                { label: "Approve", json: { decision: "approve" } },
                { label: "Reject", json: { decision: "reject" }, variant: "danger" },
              ]}
            />
          </Card>
        ))}
      </section>

      {stores.length > 0 && (
        <section aria-labelledby="down-heading" className="space-y-3">
          <h2 id="down-heading" className="text-lg font-bold">
            Stores taken down
          </h2>
          {stores.map((s) => (
            <Card key={s.id} className="space-y-2">
              <p>
                <span className="font-bold">{s.name}</span> <span className="text-sm text-stone-600">/s/{s.slug}</span>
              </p>
              <p className="text-sm text-stone-600">
                {s.suspendedAt ? day.format(s.suspendedAt) : ""}: {s.suspendedReason}
              </p>
              <AdminForm endpoint={`/api/admin/stores/${s.id}/reinstate`} done="Back up." actions={[{ label: "Put it back up", variant: "secondary", confirm: "The store goes live again." }]} />
            </Card>
          ))}
        </section>
      )}
    </div>
  );
}
