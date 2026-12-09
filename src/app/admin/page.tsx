import type { Metadata } from "next";
import { Badge, PageTitle, Stat } from "@/components/ui";
import { requireArea } from "@/server/auth/current";
import { adminOverview } from "@/server/dashboards";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "Admin" };

export default async function AdminPage() {
  await requireArea("admin");
  const data = await adminOverview(db);

  return (
    <div className="space-y-5">
      <PageTitle title="Admin" subtitle="Platform overview" />
      <section aria-label="Platform totals" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat label="Active users" value={data.users} />
        <Stat label="Suppliers" value={data.suppliers} />
        <Stat label="Resellers" value={data.resellers} />
        <Stat label="Live products" value={data.activeProducts} />
        <Stat label="Open reports" value={data.openReports} />
        <Stat label="Open disputes" value={data.openDisputes} />
      </section>

      <section aria-labelledby="campuses-heading" className="space-y-3">
        <h2 id="campuses-heading" className="text-lg font-bold">
          Campuses ({data.campuses.length})
        </h2>
        <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-stone-200">
          <table className="w-full text-left text-sm">
            <thead className="bg-stone-50 text-xs uppercase text-stone-500">
              <tr>
                <th scope="col" className="px-3 py-2">Campus</th>
                <th scope="col" className="px-3 py-2 text-right">Hostels</th>
                <th scope="col" className="px-3 py-2 text-right">Pickup points</th>
                <th scope="col" className="px-3 py-2 text-right">Zones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {data.campuses.map((c) => (
                <tr key={c.id}>
                  <td className="px-3 py-2">
                    <span className="font-semibold">{c.shortName}</span> {!c.isActive && <Badge>inactive</Badge>}
                    <span className="block text-xs text-stone-500">
                      {c.city}, {c.state}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{c._count.hostels}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c._count.pickupPoints}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c._count.zones}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
