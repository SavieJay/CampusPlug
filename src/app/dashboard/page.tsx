import type { Metadata } from "next";
import Link from "next/link";
import { RunnerApply } from "@/components/RunnerApply";
import { Alert, Card, PageTitle } from "@/components/ui";
import { requireUser } from "@/server/auth/current";
import { hasRole } from "@/server/auth/rbac";
import { db } from "@/server/db";
import { getT } from "@/server/i18n";

export const metadata: Metadata = { title: "Dashboard" };

const ROLE_LABEL = { supplier: "a supplier account", reseller: "a reseller store", runner: "a runner profile", admin: "admin access" } as const;

export default async function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  const user = await requireUser({ next: "/dashboard" });
  const [{ t }, params, runner] = await Promise.all([
    getT(),
    searchParams,
    db.runnerProfile.findUnique({ where: { userId: user.id }, select: { isApproved: true } }),
  ]);
  const need = typeof params.need === "string" && params.need in ROLE_LABEL ? (params.need as keyof typeof ROLE_LABEL) : null;

  const tiles: { href: string; title: string; body: string; tone: "brand" | "plain" }[] = [];
  if (hasRole(user, "SUPPLIER")) tiles.push({ href: "/supplier", title: "Supplier dashboard", body: "Orders to fulfil, stock and earnings", tone: "brand" });
  if (hasRole(user, "RESELLER")) tiles.push({ href: "/reseller", title: "My store", body: "Share products and track your profit", tone: "brand" });
  if (hasRole(user, "RUNNER")) tiles.push({ href: "/runner", title: "Deliveries", body: "Orders to deliver and the buyer's code at handover", tone: "brand" });
  if (hasRole(user, "SUPPLIER") || hasRole(user, "RESELLER")) tiles.push({ href: "/payouts", title: "Payouts", body: "Withdraw your earnings to your bank", tone: "plain" });
  if (hasRole(user, "ADMIN")) tiles.push({ href: "/admin", title: "Admin", body: "Campuses, verification, moderation", tone: "brand" });
  if (!hasRole(user, "RESELLER"))
    tiles.push({ href: "/onboarding?add=reseller", title: t("dashboard.becomeReseller"), body: "No stock and no upfront money. Earn on every order.", tone: "plain" });
  if (!hasRole(user, "SUPPLIER"))
    tiles.push({ href: "/onboarding?add=supplier", title: t("dashboard.becomeSupplier"), body: "Let campus resellers sell your products for you.", tone: "plain" });
  tiles.push({ href: "/account", title: "Account", body: "Profile, language, privacy", tone: "plain" });

  return (
    <div>
      <PageTitle title={t("dashboard.title", { name: user.name?.split(" ")[0] ?? "" })} subtitle={t("dashboard.subtitle")} />
      {need && (
        <Alert tone="warning" className="mb-4">
          {t("dashboard.needRole", { role: ROLE_LABEL[need] })}{" "}
          {(need === "supplier" || need === "reseller") && (
            <Link className="font-semibold underline" href={`/onboarding?add=${need}`}>
              Set it up now
            </Link>
          )}
        </Alert>
      )}
      <ul className="grid gap-3 sm:grid-cols-2">
        {tiles.map((tile) => (
          <li key={tile.href}>
            <Link href={tile.href} className="block h-full">
              <Card className={`h-full transition hover:ring-brand-500 ${tile.tone === "brand" ? "bg-brand-50 ring-brand-200" : ""}`}>
                <p className="font-semibold text-stone-900">{tile.title}</p>
                <p className="mt-1 text-sm text-stone-600">{tile.body}</p>
              </Card>
            </Link>
          </li>
        ))}
        {!hasRole(user, "RUNNER") && user.homeCampusId && (
          <li>
            <RunnerApply pending={!!runner && !runner.isApproved} />
          </li>
        )}
      </ul>
    </div>
  );
}
