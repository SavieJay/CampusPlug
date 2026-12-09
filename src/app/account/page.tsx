import type { Metadata } from "next";
import { DeleteAccountForm, SignOutButton } from "@/components/AccountActions";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { Badge, Card, PageTitle } from "@/components/ui";
import { formatNgPhone } from "@/lib/phone";
import { requireUser } from "@/server/auth/current";
import { db } from "@/server/db";
import { getT } from "@/server/i18n";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage() {
  const user = await requireUser({ next: "/account", allowIncompleteOnboarding: true });
  const [{ t, locale }, campus] = await Promise.all([
    getT(),
    user.homeCampusId ? db.campus.findUnique({ where: { id: user.homeCampusId }, select: { shortName: true } }) : null,
  ]);

  return (
    <div className="space-y-5">
      <PageTitle title={t("account.title")} />

      <Card className="space-y-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[15px]">
          <dt className="text-stone-500">Name</dt>
          <dd className="font-medium">{user.name ?? "Not set"}</dd>
          <dt className="text-stone-500">Phone</dt>
          <dd className="font-medium tabular-nums">{formatNgPhone(user.phone)}</dd>
          <dt className="text-stone-500">Campus</dt>
          <dd className="font-medium">{campus?.shortName ?? "Not set"}</dd>
          <dt className="text-stone-500">Roles</dt>
          <dd className="flex flex-wrap gap-1">
            <Badge>buyer</Badge>
            {user.roles.map((r) => (
              <Badge key={r} tone="brand">
                {r.toLowerCase()}
              </Badge>
            ))}
            {user.isVerifiedStudent && <Badge tone="accent">verified student</Badge>}
          </dd>
        </dl>
      </Card>

      <Card id="language" className="flex items-center justify-between gap-3">
        <p className="font-semibold">{t("account.language")}</p>
        <LanguageSwitcher current={locale} />
      </Card>

      <Card>
        <SignOutButton label={t("nav.signOut")} />
      </Card>

      <Card className="space-y-3 ring-red-200">
        <h2 className="font-bold text-red-800">{t("account.delete")}</h2>
        <p className="text-sm text-stone-600">{t("account.deleteWarning")}</p>
        <DeleteAccountForm confirmLabel={t("account.deleteConfirm")} buttonLabel={t("account.delete")} />
      </Card>
    </div>
  );
}
