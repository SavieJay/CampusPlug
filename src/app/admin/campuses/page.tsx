import type { Metadata } from "next";
import { AdminForm, type FieldSpec } from "@/components/admin/AdminForm";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { Badge, Card, PageTitle } from "@/components/ui";
import { koboToNairaInput } from "@/lib/money";
import { adminCampuses, adminTabCounts } from "@/server/admin/admin";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "Campuses · Admin" };

type Campus = Awaited<ReturnType<typeof adminCampuses>>[number];

function campusFields(c?: Campus): FieldSpec[] {
  return [
    { name: "name", label: "Full name", initial: c?.name ?? "" },
    { name: "shortName", label: "Short name", initial: c?.shortName ?? "" },
    { name: "city", label: "City", initial: c?.city ?? "" },
    { name: "state", label: "State", initial: c?.state ?? "" },
    { name: "defaultPickupFee", label: "Suggested pickup fee (₦)", inputMode: "decimal", initial: c ? koboToNairaInput(c.defaultPickupFeeKobo) : "0" },
    { name: "defaultDeliveryFee", label: "Suggested delivery fee (₦)", inputMode: "decimal", initial: c ? koboToNairaInput(c.defaultDeliveryFeeKobo) : "200" },
    { name: "isActive", label: "Open for orders", type: "checkbox", initial: c?.isActive ?? true },
  ];
}

/** Campuses and their hostels and pickup points (D11). Places are switched off, never deleted: orders point at them. */
export default async function AdminCampusesPage() {
  await requireArea("admin");
  const [campuses, counts] = await Promise.all([adminCampuses(db), adminTabCounts(db)]);

  return (
    <div className="space-y-4">
      <AdminTabs active="campuses" counts={counts} />
      <PageTitle title="Campuses" subtitle={`${campuses.length} campuses`} />
      {campuses.map((c) => (
        <Card key={c.id} className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-bold">
                {c.shortName} {!c.isActive && <Badge>closed</Badge>}
              </h2>
              <p className="text-sm text-stone-600">
                {c.name} · {c.city}, {c.state} · {c._count.suppliers} suppliers · {c._count.storefronts} stores · {c._count.orders} orders
              </p>
            </div>
          </div>
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-brand-700">Edit campus</summary>
            <AdminForm className="mt-3" endpoint={`/api/admin/campuses/${c.id}`} method="PUT" fields={campusFields(c)} actions={[{ label: "Save campus" }]} />
          </details>
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-brand-700">
              Hostels ({c.hostels.filter((h) => h.isActive).length})
            </summary>
            <ul className="mt-3 space-y-3">
              {c.hostels.map((h) => (
                <li key={h.id} className="rounded-xl bg-stone-50 p-3">
                  <AdminForm
                    endpoint={`/api/admin/campuses/${c.id}/places/${h.id}`}
                    method="PUT"
                    fields={[
                      { name: "name", label: "Hostel", initial: h.name },
                      { name: "isActive", label: "Offered at checkout", type: "checkbox", initial: h.isActive },
                    ]}
                    actions={[{ label: "Save", json: { kind: "hostel" }, variant: "secondary" }]}
                  />
                </li>
              ))}
            </ul>
            <AdminForm
              className="mt-3"
              endpoint={`/api/admin/campuses/${c.id}/places`}
              reset
              done="Added."
              fields={[
                { name: "name", label: "New hostel" },
                { name: "isActive", label: "Offered at checkout", type: "checkbox", initial: true },
              ]}
              actions={[{ label: "Add hostel", json: { kind: "hostel" } }]}
            />
          </details>
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-brand-700">
              Pickup points ({c.pickupPoints.filter((p) => p.isActive).length})
            </summary>
            <ul className="mt-3 space-y-3">
              {c.pickupPoints.map((p) => (
                <li key={p.id} className="rounded-xl bg-stone-50 p-3">
                  <AdminForm
                    endpoint={`/api/admin/campuses/${c.id}/places/${p.id}`}
                    method="PUT"
                    fields={[
                      { name: "name", label: "Pickup point", initial: p.name },
                      { name: "description", label: "Directions", initial: p.description ?? "" },
                      { name: "isActive", label: "Offered at checkout", type: "checkbox", initial: p.isActive },
                    ]}
                    actions={[{ label: "Save", json: { kind: "pickup_point" }, variant: "secondary" }]}
                  />
                </li>
              ))}
            </ul>
            <AdminForm
              className="mt-3"
              endpoint={`/api/admin/campuses/${c.id}/places`}
              reset
              done="Added."
              fields={[
                { name: "name", label: "New pickup point" },
                { name: "description", label: "Directions", placeholder: "e.g. Beside the bookshop" },
                { name: "isActive", label: "Offered at checkout", type: "checkbox", initial: true },
              ]}
              actions={[{ label: "Add pickup point", json: { kind: "pickup_point" } }]}
            />
          </details>
        </Card>
      ))}
      <Card className="space-y-3">
        <h2 className="font-bold">Add a campus</h2>
        <AdminForm endpoint="/api/admin/campuses" reset done="Campus added." fields={campusFields()} actions={[{ label: "Add campus" }]} />
      </Card>
    </div>
  );
}
