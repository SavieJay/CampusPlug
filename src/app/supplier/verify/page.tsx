import type { Metadata } from "next";
import Link from "next/link";
import { KycForm } from "@/components/supplier/KycForm";
import { Alert, Card, PageTitle } from "@/components/ui";
import { requireArea } from "@/server/auth/current";
import { db } from "@/server/db";
import { kycOverview } from "@/server/trust/kyc";

export const metadata: Metadata = { title: "Verify your identity" };

const day = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" });

/** A supplier verifies their identity with a BVN or NIN before withdrawing (D57, D65). */
export default async function VerifyPage() {
  const user = await requireArea("supplier");
  const { status, last } = await kycOverview(db, user.id);

  return (
    <div className="space-y-4">
      <div>
        <Link href="/supplier" className="mb-2 inline-block text-sm font-semibold text-brand-700">
          ← Supplier dashboard
        </Link>
        <PageTitle title="Verify your identity" subtitle="Needed once, before you withdraw supplier earnings." />
      </div>

      {status === "VERIFIED" && (
        <Alert tone="success">
          You&apos;re verified{last?.verifiedAt ? ` since ${day.format(last.verifiedAt)}` : ""} ({last?.idType} ending {last?.idNumberLast4}). You can{" "}
          <Link href="/payouts" className="font-semibold underline">
            withdraw your earnings
          </Link>
          .
        </Alert>
      )}
      {status === "PENDING" && (
        <Alert tone="info">
          We&apos;re checking your {last?.idType} ending {last?.idNumberLast4} by hand. We&apos;ll text you when it&apos;s done, usually within a working day.
        </Alert>
      )}
      {status === "REJECTED" && last?.failureReason && <Alert tone="warning">Your last check didn&apos;t go through: {last.failureReason}.</Alert>}

      {(status === "NOT_STARTED" || status === "REJECTED") && (
        <Card className="space-y-3">
          <p className="text-sm text-stone-700">
            We check that the name on your BVN or NIN matches your account name, <strong>{user.name}</strong>. We keep only the last 4 digits; your full number is never
            stored. One number can verify one account.
          </p>
          <KycForm />
        </Card>
      )}
    </div>
  );
}
