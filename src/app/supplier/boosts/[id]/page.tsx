import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PaymentPanel } from "@/components/checkout/PaymentPanel";
import { Alert, PageTitle } from "@/components/ui";
import { isMockPaymentExposed } from "@/lib/env";
import { formatNaira } from "@/lib/money";
import { requireArea } from "@/server/auth/current";
import { boostForSupplier } from "@/server/boosts/purchase";
import { supplierForUser } from "@/server/catalogue/products";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "Boost" };

const when = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

/** Paying for a boost, then its result. */
export default async function BoostPage({ params }: PageProps<"/supplier/boosts/[id]">) {
  const user = await requireArea("supplier");
  const [{ id }, supplier] = await Promise.all([params, supplierForUser(db, user.id)]);
  const boost = await boostForSupplier(db, supplier.id, id);
  if (!boost) notFound();
  const pay = boost.payment;
  const waiting = boost.status === "PENDING_PAYMENT" && pay?.status === "INITIALIZED" && pay.transferAccountNumber && pay.transferBankName && pay.expiresAt;
  const refund = pay && pay.refundDueKobo > 0 ? formatNaira(pay.refundDueKobo) : null;

  return (
    <div className="space-y-4">
      <div>
        <Link href={`/supplier/products/${boost.product.id}`} className="mb-2 inline-block text-sm font-semibold text-brand-700">
          ← {boost.product.title}
        </Link>
        <PageTitle title={`${boost.plan.name} boost`} subtitle={formatNaira(boost.priceKobo)} />
      </div>
      {boost.status === "ACTIVE" && boost.endsAt && (
        <Alert tone="success">
          {boost.startsAt && boost.startsAt > new Date() ? `Paid. Your boost starts ${when.format(boost.startsAt)}` : "Paid. Your product is boosted"} and runs until{" "}
          {when.format(boost.endsAt)}.
        </Alert>
      )}
      {boost.status === "EXPIRED" && <Alert tone="info">This boost has ended.</Alert>}
      {boost.status === "CANCELLED" && <Alert tone="warning">This boost was cancelled because it wasn&apos;t paid in time.</Alert>}
      {refund && <Alert tone="info">We owe you {refund} from this payment. We&apos;ll text you to send it back.</Alert>}
      {waiting && (
        <PaymentPanel
          accountNumber={pay.transferAccountNumber!}
          bankName={pay.transferBankName!}
          accountName={pay.transferAccountName ?? "CampusPlug"}
          amountKobo={pay.amountKobo}
          expiresAt={pay.expiresAt!.toISOString()}
          checkUrl={`/api/supplier/boosts/${boost.id}/check`}
          testReference={pay.provider === "MOCK" && isMockPaymentExposed() ? pay.reference : null}
        />
      )}
    </div>
  );
}
