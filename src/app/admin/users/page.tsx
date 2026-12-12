import type { Metadata } from "next";
import { AdminForm } from "@/components/admin/AdminForm";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { Badge, Button, Card, Input, PageTitle } from "@/components/ui";
import { formatNgPhone } from "@/lib/phone";
import { adminTabCounts, findUsers } from "@/server/admin/admin";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "Users · Admin" };

/** Find an account by phone or name; suspend or reactivate it, or mark a verified student (D62, D66). */
export default async function AdminUsersPage({ searchParams }: PageProps<"/admin/users">) {
  const admin = await requireArea("admin");
  const q = String((await searchParams).q ?? "").slice(0, 60);
  const [users, counts] = await Promise.all([findUsers(db, q), adminTabCounts(db)]);

  return (
    <div className="space-y-4">
      <AdminTabs active="users" counts={counts} />
      <PageTitle title="Users" subtitle="Search by phone number or name" />
      <form method="get" className="flex gap-2" role="search">
        <label htmlFor="q" className="sr-only">
          Phone or name
        </label>
        <Input id="q" name="q" defaultValue={q} placeholder="0803 123 4567 or Ada" className="flex-1" />
        <Button type="submit">Search</Button>
      </form>
      {q.length >= 3 && users.length === 0 && <Card className="text-stone-600">No one matches &ldquo;{q}&rdquo;.</Card>}
      {users.map((u) => (
        <Card key={u.id} className="space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-bold">{u.name ?? "No name yet"}</p>
              <p className="text-sm text-stone-600">{formatNgPhone(u.phone)}</p>
            </div>
            <Badge tone={u.status === "ACTIVE" ? "neutral" : "accent"}>{u.status === "ACTIVE" ? "Active" : "Suspended"}</Badge>
          </div>
          <p className="flex flex-wrap gap-1 text-sm">
            {u.roles.map((r) => (
              <Badge key={r}>{r.toLowerCase()}</Badge>
            ))}
            {u.isVerifiedStudent && <Badge tone="brand">Verified student</Badge>}
          </p>
          <ul className="text-sm text-stone-600">
            {u.supplierProfile && (
              <li>
                Supplier: {u.supplierProfile.businessName} (identity {u.supplierProfile.kycStatus.toLowerCase().replace("_", " ")})
              </li>
            )}
            {u.resellerProfile?.storefronts[0] && (
              <li>
                Store: {u.resellerProfile.storefronts[0].name} (/s/{u.resellerProfile.storefronts[0].slug})
              </li>
            )}
            {u.runnerProfile && (
              <li>
                Runner on {u.runnerProfile.campus.shortName} {u.runnerProfile.isApproved ? "" : "(waiting for approval)"}
              </li>
            )}
          </ul>
          {u.id !== admin.id && (
            <AdminForm
              endpoint={`/api/admin/users/${u.id}`}
              done="Done."
              fields={u.status === "ACTIVE" ? [{ name: "reason", label: "Reason (needed to suspend)" }] : []}
              actions={[
                u.status === "ACTIVE"
                  ? { label: "Suspend", json: { action: "suspend" }, variant: "danger" as const, confirm: "They're signed out and their store and listings stop showing." }
                  : { label: "Reactivate", json: { action: "reactivate" } },
                u.isVerifiedStudent
                  ? { label: "Remove verified student", json: { action: "unverify_student" }, variant: "secondary" as const }
                  : { label: "Mark verified student", json: { action: "verify_student" }, variant: "secondary" as const },
              ]}
            />
          )}
        </Card>
      ))}
    </div>
  );
}
