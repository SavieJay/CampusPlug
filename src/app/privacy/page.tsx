import type { Metadata } from "next";
import { PRIVACY_EMAIL, PRIVACY_NOTICE_VERSION } from "@/lib/legal";

export const metadata: Metadata = { title: "Privacy notice" };

export default function PrivacyPage() {
  return (
    <article className="prose-sm max-w-none space-y-4 text-[15px] leading-relaxed text-stone-700">
      <header>
        <h1 className="text-2xl font-bold text-stone-900">Privacy notice</h1>
        <p className="text-sm text-stone-500">Version {PRIVACY_NOTICE_VERSION}. Draft: to be reviewed by a lawyer before launch.</p>
      </header>

      <p>
        CampusPlug (&quot;we&quot;) processes personal data in line with the Nigeria Data Protection Act 2023 (NDPA). This notice
        explains what we collect, why, and the choices you have.
      </p>

      <Section title="What we collect">
        <ul className="list-disc space-y-1 pl-5">
          <li><b>Phone number</b>, to sign you in with a one-time code and to send order updates.</li>
          <li><b>Name and campus</b>, so sellers and runners can deliver to you.</li>
          <li><b>Delivery details</b> you type at checkout (hostel, department or meeting point).</li>
          <li><b>Bank account</b> (sellers only), to pay out your earnings. The account name is checked with our payment provider.</li>
          <li><b>Identity checks</b> (suppliers only): we send your BVN or NIN to a verification provider and keep only the result and the last 4 digits.</li>
          <li><b>Optional student verification</b>: school email or matric number and ID photo, for the &quot;Verified student&quot; badge.</li>
          <li><b>Technical data</b>: a scrambled (hashed) version of your IP address to stop abuse of sign-in codes.</li>
        </ul>
        <p>We do not collect your card details. Payments are handled by our payment provider.</p>
      </Section>

      <Section title="Why we use it (lawful basis)">
        <p>
          To provide the service you asked for (contract), to keep the platform safe and prevent fraud (legitimate interest),
          to keep financial records the law requires (legal obligation), and, where we ask, with your consent.
        </p>
      </Section>

      <Section title="Who we share it with">
        <p>
          Only what each party needs: the supplier and runner see your name, phone and delivery point for your order; the
          reseller sees your order status. We use service providers for payments (Paystack or Flutterwave), SMS and WhatsApp
          messages (Termii or Africa&apos;s Talking), identity checks, and hosting. We never sell your data.
        </p>
      </Section>

      <Section title="How long we keep it">
        <p>
          Account data is kept while your account is open. Order and payment records are kept for the period Nigerian tax
          and financial law requires, even after you delete your account, but without your name and phone number. Sign-in
          codes expire after 10 minutes.
        </p>
      </Section>

      <Section title="Your rights">
        <p>
          You can access, correct or delete your data, withdraw consent, and object to processing. You can delete your
          account yourself from the Account page. For anything else, email{" "}
          <a className="font-semibold text-brand-700 underline" href={`mailto:${PRIVACY_EMAIL}`}>
            {PRIVACY_EMAIL}
          </a>
          . If you are not satisfied, you can complain to the Nigeria Data Protection Commission (NDPC).
        </p>
      </Section>
    </article>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-bold text-stone-900">{title}</h2>
      {children}
    </section>
  );
}
