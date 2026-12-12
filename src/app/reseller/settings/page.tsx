import type { Metadata } from "next";
import { ResellerTabs } from "@/components/reseller/ResellerTabs";
import { StoreSettingsForm } from "@/components/reseller/StoreSettingsForm";
import { PageTitle } from "@/components/ui";
import { env } from "@/lib/env";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";
import { resellerStoreForUser } from "@/server/storefront/store";

export const metadata: Metadata = { title: "Store settings" };

export default async function StoreSettingsPage() {
  const user = await requireArea("reseller");
  const [{ store }, campuses] = await Promise.all([
    resellerStoreForUser(db, user.id),
    db.campus.findMany({ where: { isActive: true }, orderBy: { shortName: "asc" }, select: { id: true, shortName: true, name: true } }),
  ]);
  const campusId = store.campusId ?? user.homeCampusId ?? campuses[0]?.id ?? "";

  return (
    <div>
      <ResellerTabs active="settings" />
      <PageTitle title="Store settings" subtitle="What buyers see on your store page" />
      <StoreSettingsForm
        key={`${store.name}|${store.tagline}|${store.campusId}|${store.isPaused}|${store.pauseMessage}`}
        storeUrl={`${env().APP_URL}/s/${store.slug}`}
        campuses={campuses.map((c) => ({ id: c.id, label: `${c.shortName} · ${c.name}` }))}
        initial={{ name: store.name, tagline: store.tagline ?? "", campusId, isPaused: store.isPaused, pauseMessage: store.pauseMessage ?? "" }}
      />
    </div>
  );
}
