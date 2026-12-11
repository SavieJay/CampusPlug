import type { Metadata } from "next";
import Link from "next/link";
import { CheckoutForm } from "@/components/checkout/CheckoutForm";
import { Alert, Card, LinkButton } from "@/components/ui";
import { formatNgPhone } from "@/lib/phone";
import { getCurrentUser } from "@/server/auth/current";
import { db } from "@/server/db";
import { checkoutContext } from "@/server/orders/checkout";

export const metadata: Metadata = { title: "Checkout", robots: { index: false, follow: false } };

/** Checkout for one product from a store. The option and quantity come from the product page's form. */
export default async function CheckoutPage({ params, searchParams }: PageProps<"/s/[slug]/p/[code]/checkout">) {
  const [{ slug, code }, sp] = await Promise.all([params, searchParams]);
  const [ctx, user] = await Promise.all([checkoutContext(db, slug, code), getCurrentUser()]);
  const back = `/s/${slug}/p/${code}`;

  if (!ctx || ctx.options.every((o) => o.maxQuantity === 0) || ctx.campuses.length === 0) {
    return (
      <Card className="space-y-3">
        <h1 className="text-xl font-bold">You can&apos;t order this right now</h1>
        <p className="text-stone-600">It may have sold out or been taken down. Have a look at what else the store has.</p>
        <LinkButton href={`/s/${slug}`} block>
          See the store
        </LinkButton>
      </Card>
    );
  }
  if (ctx.store.isPaused) {
    return (
      <div className="space-y-4">
        <Alert tone="warning">{ctx.store.pauseMessage ?? `${ctx.store.name} is on a break. Check back soon.`}</Alert>
        <LinkButton href={back} variant="secondary" block>
          Back to the product
        </LinkButton>
      </div>
    );
  }

  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const wanted = ctx.options.find((o) => o.id === one(sp.option) && o.maxQuantity > 0);
  const qty = Number.parseInt(one(sp.qty) ?? "1", 10);
  const option = wanted ?? ctx.options.find((o) => o.maxQuantity > 0)!;

  return (
    <div className="space-y-4">
      <Link href={back} className="inline-block text-sm font-semibold text-brand-700">
        ← Back to the product
      </Link>
      <div>
        <h1 className="text-2xl font-bold">Checkout</h1>
        <p className="text-stone-600">From {ctx.store.name}</p>
      </div>
      <CheckoutForm
        storeSlug={ctx.store.slug}
        itemCode={ctx.code}
        title={ctx.title}
        image={ctx.image}
        options={ctx.options}
        campuses={ctx.campuses}
        payOnDelivery={ctx.payOnDelivery}
        paymentMinutes={ctx.paymentMinutes}
        initial={{
          optionId: option.id,
          quantity: Number.isInteger(qty) && qty >= 1 ? Math.min(qty, option.maxQuantity) : 1,
          name: user?.name ?? "",
          phone: user ? formatNgPhone(user.phone) : "",
        }}
        signedInPhone={user?.phone ?? null}
      />
    </div>
  );
}
