import type { Metadata } from "next";
import { env } from "@/lib/env";
import { OnboardingForm } from "@/components/OnboardingForm";
import { Card, PageTitle } from "@/components/ui";
import { requireUser } from "@/server/auth/current";
import { isOnboarded } from "@/server/auth/rbac";
import { db } from "@/server/db";
import { getT } from "@/server/i18n";

export const metadata: Metadata = { title: "Set up your account" };

export default async function OnboardingPage({ searchParams }: PageProps<"/onboarding">) {
  const user = await requireUser({ next: "/onboarding", allowIncompleteOnboarding: true });
  const [{ t, locale }, params, campuses, profile] = await Promise.all([
    getT(),
    searchParams,
    db.campus.findMany({ where: { isActive: true }, orderBy: { shortName: "asc" }, select: { id: true, name: true, shortName: true, city: true } }),
    db.user.findUnique({
      where: { id: user.id },
      select: { supplierProfile: { select: { id: true } }, resellerProfile: { select: { id: true } } },
    }),
  ]);
  const add = typeof params.add === "string" ? params.add : undefined;

  return (
    <div className="mx-auto max-w-md">
      <PageTitle title={t("onboarding.title")} />
      <Card className="p-5">
        <OnboardingForm
          locale={locale}
          campuses={campuses}
          initial={{
            name: user.name ?? "",
            homeCampusId: user.homeCampusId ?? "",
            consent: isOnboarded(user),
            becomeSupplier: add === "supplier",
            becomeReseller: add === "reseller",
          }}
          hasSupplier={!!profile?.supplierProfile}
          hasReseller={!!profile?.resellerProfile}
          storeBaseUrl={env().APP_URL.replace(/^https?:\/\//, "")}
        />
      </Card>
    </div>
  );
}
