import type { Metadata } from "next";
import { AdminForm } from "@/components/admin/AdminForm";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { Badge, Card, PageTitle } from "@/components/ui";
import { formatNgPhone } from "@/lib/phone";
import { adminTabCounts, runnerApplications } from "@/server/admin/admin";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";
import { pendingAccountReviews } from "@/server/payouts/account-names";
import { pendingKycChecks } from "@/server/trust/kyc";

export const metadata: Metadata = { title: "Verification · Admin" };

const day = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });

/** Identity checks the provider couldn't settle (D65), payout accounts to approve (D72) and runner applications (D54). */
export default async function AdminVerificationPage() {
  await requireArea("admin");
  const [checks, accounts, runners, counts] = await Promise.all([pendingKycChecks(db), pendingAccountReviews(db), runnerApplications(db), adminTabCounts(db)]);

  return (
    <div className="space-y-5">
      <AdminTabs active="verification" counts={counts} />
      <PageTitle title="Verification" subtitle="Suppliers' identity checks and bank accounts, and runner applications" />

      <section aria-labelledby="kyc-heading" className="space-y-3">
        <h2 id="kyc-heading" className="text-lg font-bold">
          Identity checks ({checks.length})
        </h2>
        {checks.length === 0 && <Card className="text-stone-600">No checks waiting.</Card>}
        {checks.map((c) => (
          <Card key={c.id} className="space-y-2" data-testid="kyc-check">
            <p className="font-bold">
              {c.user.name} · {c.user.supplierProfile?.businessName}
            </p>
            <p className="text-sm text-stone-600">
              {formatNgPhone(c.user.phone)} · {c.idType} ending {c.idNumberLast4} · {day.format(c.createdAt)} · via {c.provider}
            </p>
            <p className="text-sm">
              {c.matchedName ? (
                <>
                  Name on record: <strong>{c.matchedName}</strong>
                </>
              ) : (
                "The provider couldn't look it up: check the number and name by hand."
              )}
            </p>
            {c.failureReason && <p className="text-sm text-amber-800">{c.failureReason}</p>}
            <AdminForm
              endpoint={`/api/admin/kyc/${c.id}`}
              done="Done."
              fields={[{ name: "reason", label: "Reason (needed to reject; the supplier sees it)" }]}
              actions={[
                {
                  label: "Verify",
                  json: { decision: "approve" },
                  confirm: `Their supplier earnings become withdrawable, to an account in the name ${c.matchedName ?? c.user.name ?? "on their account"}.`,
                },
                { label: "Reject", json: { decision: "reject" }, variant: "danger" },
              ]}
            />
          </Card>
        ))}
      </section>

      <section aria-labelledby="accounts-heading" className="space-y-3">
        <h2 id="accounts-heading" className="text-lg font-bold">
          Bank accounts to approve ({accounts.length})
        </h2>
        <p className="text-sm text-stone-600">
          Supplier earnings go only to an account in the name the supplier verified with. Approve another account only when
          it&apos;s clearly theirs, such as their business&apos;s account (check the CAC record).
        </p>
        {accounts.length === 0 && <Card className="text-stone-600">No accounts waiting.</Card>}
        {accounts.map((a) => (
          <Card key={a.id} className="space-y-2" data-testid="account-review">
            <p className="font-bold">
              {a.user.name} · {a.user.supplierProfile?.businessName}
            </p>
            <p className="text-sm text-stone-600">
              {formatNgPhone(a.user.phone)}
              {a.nameReviewRequestedAt && <> · asked {day.format(a.nameReviewRequestedAt)}</>}
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-stone-600">Verified name</dt>
              <dd className="font-semibold">{a.verifiedName ?? "None on record"}</dd>
              <dt className="text-stone-600">Account</dt>
              <dd>
                <strong>{a.accountName}</strong> · {a.bankName} <span className="font-mono">{a.accountNumber}</span>
              </dd>
              <dt className="text-stone-600">They say</dt>
              <dd>{a.nameReviewRequest}</dd>
            </dl>
            <AdminForm
              endpoint={`/api/admin/bank-accounts/${a.id}`}
              done="Done."
              fields={[{ name: "reason", label: "Reason (needed to turn down; the supplier sees it)" }]}
              actions={[
                { label: "Approve account", json: { decision: "approve" }, confirm: `Supplier earnings can then be withdrawn to ${a.accountName}.` },
                { label: "Turn down", json: { decision: "reject" }, variant: "danger" },
              ]}
            />
          </Card>
        ))}
      </section>

      <section aria-labelledby="runners-heading" className="space-y-3">
        <h2 id="runners-heading" className="text-lg font-bold">
          Runner applications ({runners.length})
        </h2>
        {runners.length === 0 && <Card className="text-stone-600">No applications.</Card>}
        {runners.map((r) => (
          <Card key={r.id} className="space-y-2">
            <p className="font-bold">
              {r.user.name ?? "No name"} {r.user.isVerifiedStudent && <Badge tone="brand">Verified student</Badge>}
            </p>
            <p className="text-sm text-stone-600">
              {formatNgPhone(r.user.phone)} · {r.campus.shortName} · applied {day.format(r.createdAt)}
            </p>
            <AdminForm
              endpoint={`/api/admin/runners/${r.id}`}
              done="Done."
              actions={[
                { label: "Approve runner", json: { decision: "approve" } },
                { label: "Turn down", json: { decision: "reject" }, variant: "secondary" },
              ]}
            />
          </Card>
        ))}
      </section>
    </div>
  );
}
