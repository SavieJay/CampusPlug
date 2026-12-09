import type { Metadata } from "next";
import Link from "next/link";
import { ProductForm } from "@/components/supplier/ProductForm";
import { PageTitle } from "@/components/ui";
import { requireArea } from "@/server/auth/current";
import { categoriesForForm, podTerms } from "@/server/catalogue/supplier-pages";
import { db } from "@/server/db";

export const metadata: Metadata = { title: "Add a product" };

export default async function NewProductPage() {
  await requireArea("supplier");
  const [categories, pod] = await Promise.all([categoriesForForm(db), podTerms(db)]);
  return (
    <div>
      <Link href="/supplier" className="mb-2 inline-block text-sm font-semibold text-brand-700">
        ← Your products
      </Link>
      <PageTitle title="Add a product" subtitle="Resellers will see your price and photos, and add their profit on top." />
      <ProductForm
        mode="create"
        categories={categories}
        pod={pod}
        initial={{
          title: "",
          description: "",
          categoryId: "",
          basePrice: "",
          marginMin: "",
          marginMax: "",
          allowPayOnDelivery: false,
          hasOptions: false,
          variants: [],
        }}
      />
    </div>
  );
}
