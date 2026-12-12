import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BoostCard } from "@/components/supplier/BoostCard";
import { PhotoManager } from "@/components/supplier/PhotoManager";
import { ProductForm } from "@/components/supplier/ProductForm";
import { StatusActions } from "@/components/supplier/StatusActions";
import { Alert, Badge, PageTitle } from "@/components/ui";
import { requireArea } from "@/server/auth/current";
import { boostPlans, productBoosts } from "@/server/boosts/purchase";
import { getProductForEdit, supplierForUser } from "@/server/catalogue/products";
import { categoriesForForm, podTerms, PRODUCT_NOTICES, STATUS_BADGE, toFormValues } from "@/server/catalogue/supplier-pages";
import { db } from "@/server/db";
import { userBalanceKobo } from "@/server/ledger/balances";

export const metadata: Metadata = { title: "Edit product" };

export default async function EditProductPage({ params, searchParams }: PageProps<"/supplier/products/[id]">) {
  const user = await requireArea("supplier");
  const [{ id }, query, supplier] = await Promise.all([params, searchParams, supplierForUser(db, user.id)]);
  const product = await getProductForEdit(db, supplier.id, id);
  if (!product || product.status === "REMOVED") notFound();
  const [categories, pod, plans, boosts, availableKobo] = await Promise.all([
    categoriesForForm(db),
    podTerms(db),
    boostPlans(db),
    productBoosts(db, supplier.id, product.id),
    userBalanceKobo(db, user.id, "SUPPLIER_BALANCE"),
  ]);
  const notice = typeof query.notice === "string" ? PRODUCT_NOTICES[query.notice] : undefined;
  const badge = STATUS_BADGE[product.status];
  const status = product.status as "DRAFT" | "PENDING_REVIEW" | "ACTIVE" | "PAUSED";

  return (
    <div className="space-y-5">
      <div>
        <Link href="/supplier" className="mb-2 inline-block text-sm font-semibold text-brand-700">
          ← Your products
        </Link>
        <PageTitle title={product.title} subtitle={badge ? <Badge tone={badge.tone}>{badge.label}</Badge> : undefined} />
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      <StatusActions productId={product.id} status={status} />
      <BoostCard
        productId={product.id}
        live={product.status === "ACTIVE"}
        plans={plans}
        availableKobo={availableKobo}
        boosts={boosts.map((b) => ({ id: b.id, status: b.status as "ACTIVE" | "PENDING_PAYMENT", endsAt: b.endsAt?.toISOString() ?? null, planName: b.plan.name }))}
      />
      <PhotoManager productId={product.id} initial={product.images.map((i) => ({ id: i.id, url: i.url, thumbUrl: i.thumbUrl }))} />
      <ProductForm key={product.updatedAt.toISOString()} mode="edit" productId={product.id} categories={categories} pod={pod} initial={toFormValues(product)} />
    </div>
  );
}
