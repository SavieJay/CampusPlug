import type { Metadata } from "next";
import Link from "next/link";
import { DeliverySettingsForm } from "@/components/supplier/DeliverySettingsForm";
import { Alert, PageTitle } from "@/components/ui";
import { koboToNairaInput } from "@/lib/money";
import { requireArea } from "@/server/auth/current";
import { ensureDefaultDeliveryRates } from "@/server/catalogue/delivery-rates";
import { supplierForUser } from "@/server/catalogue/products";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "Delivery settings" };

export default async function DeliverySettingsPage() {
  const user = await requireArea("supplier");
  const supplier = await supplierForUser(db, user.id);
  // Suppliers created before delivery rates existed get the suggested defaults on first visit.
  await ensureDefaultDeliveryRates(db, supplier.id, supplier.campusId);
  const [home, campuses, rates] = await Promise.all([
    db.campus.findUniqueOrThrow({ where: { id: supplier.campusId }, select: { id: true, shortName: true, name: true, defaultPickupFeeKobo: true, defaultDeliveryFeeKobo: true } }),
    db.campus.findMany({ where: { isActive: true }, orderBy: { shortName: "asc" }, select: { id: true, shortName: true, name: true } }),
    db.supplierDeliveryRate.findMany({ where: { supplierId: supplier.id }, orderBy: { createdAt: "asc" } }),
  ]);
  const homeRate = (method: "PICKUP_POINT" | "CAMPUS_DELIVERY", suggested: number) => {
    const r = rates.find((x) => x.campusId === home.id && x.method === method);
    return { method, fee: koboToNairaInput(r?.feeKobo ?? suggested), isActive: r?.isActive ?? false, note: r?.note ?? "" };
  };

  return (
    <div>
      <Link href="/supplier" className="mb-2 inline-block text-sm font-semibold text-brand-700">
        ← Supplier dashboard
      </Link>
      <PageTitle title="Delivery settings" subtitle="You arrange every delivery and set what it costs." />
      <Alert tone="info" className="mb-5">
        The fee is added to the buyer&apos;s total at checkout. You receive it with your price once the buyer confirms delivery.
      </Alert>
      <DeliverySettingsForm
        home={home}
        campuses={campuses}
        initialHome={[homeRate("PICKUP_POINT", home.defaultPickupFeeKobo), homeRate("CAMPUS_DELIVERY", home.defaultDeliveryFeeKobo)]}
        initialOther={rates
          .filter((r) => r.method === "SUPPLIER_ARRANGED")
          .map((r) => ({ campusId: r.campusId, fee: koboToNairaInput(r.feeKobo), note: r.note ?? "" }))}
      />
    </div>
  );
}
