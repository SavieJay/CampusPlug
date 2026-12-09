import { LinkButton, Card } from "@/components/ui";

const steps = [
  { title: "Suppliers list stock", body: "Market traders, wholesalers and students with stock upload products with a base price." },
  { title: "Resellers add their profit", body: "Pick products, set your margin, and share a ready-made card on WhatsApp Status." },
  { title: "Buyers pay safely", body: "Your friends pay by card, transfer or USSD. We hold the money until they receive the item." },
  { title: "Everyone gets paid", body: "After delivery on campus, the supplier and reseller are paid straight to their bank accounts." },
];

export default function HomePage() {
  return (
    <div className="space-y-8">
      <section className="space-y-4 pt-2">
        <p className="inline-flex rounded-full bg-accent-100 px-3 py-1 text-xs font-semibold text-accent-700">
          For students at UNILAG, UI, OAU, UNN, ABU and more
        </p>
        <h1 className="text-3xl font-extrabold leading-tight tracking-tight text-stone-900">
          Run a campus business from your phone. <span className="text-brand-700">No stock. No upfront money.</span>
        </h1>
        <p className="text-[17px] leading-relaxed text-stone-600">
          Share snacks, thrift, skincare and gadgets from trusted suppliers, add your own profit, and get paid when
          your hostel-mates receive their orders.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <LinkButton href="/login" block className="sm:w-auto">
            Start selling
          </LinkButton>
          <LinkButton href="/login?next=/onboarding" variant="secondary" block className="sm:w-auto">
            I have stock to supply
          </LinkButton>
        </div>
      </section>

      <section aria-labelledby="how" className="space-y-3">
        <h2 id="how" className="text-lg font-bold">
          How it works
        </h2>
        <ol className="grid gap-3 sm:grid-cols-2">
          {steps.map((s, i) => (
            <li key={s.title}>
              <Card className="h-full">
                <p className="text-sm font-bold text-brand-700">Step {i + 1}</p>
                <p className="mt-1 font-semibold">{s.title}</p>
                <p className="mt-1 text-sm text-stone-600">{s.body}</p>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      <section className="rounded-2xl bg-brand-700 p-5 text-white">
        <h2 className="text-lg font-bold">Your money is protected</h2>
        <p className="mt-1 text-sm text-brand-100">
          Buyers&apos; payments are held until they confirm delivery with a code. Sellers never see buyers&apos; card details,
          and buyers never see the supplier&apos;s price.
        </p>
      </section>
    </div>
  );
}
