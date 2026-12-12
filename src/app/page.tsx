import { Suspense } from "react";
import { LinkButton, Card } from "@/components/ui";
import { translator, type Translator } from "@/lib/i18n";
import { getT } from "@/server/i18n";

const STEPS = [1, 2, 3, 4] as const;

/**
 * The home page. The static shell is the English page; the visitor's language streams in from the locale
 * cookie, so the page stays prerendered and fast for everyone.
 */
export default function HomePage() {
  return (
    <Suspense fallback={<HomeContent t={translator("en")} />}>
      <LocalizedHome />
    </Suspense>
  );
}

async function LocalizedHome() {
  const { t } = await getT();
  return <HomeContent t={t} />;
}

function HomeContent({ t }: { t: Translator }) {
  return (
    <div className="space-y-8">
      <section className="space-y-4 pt-2">
        <p className="inline-flex rounded-full bg-accent-100 px-3 py-1 text-xs font-semibold text-accent-700">{t("home.badge")}</p>
        <h1 className="text-3xl font-extrabold leading-tight tracking-tight text-stone-900">
          {t("home.title")} <span className="text-brand-700">{t("home.titleHighlight")}</span>
        </h1>
        <p className="text-[17px] leading-relaxed text-stone-600">{t("home.intro")}</p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <LinkButton href="/login" block className="sm:w-auto">
            {t("home.startSelling")}
          </LinkButton>
          <LinkButton href="/login?next=/onboarding" variant="secondary" block className="sm:w-auto">
            {t("home.supply")}
          </LinkButton>
        </div>
      </section>

      <section aria-labelledby="how" className="space-y-3">
        <h2 id="how" className="text-lg font-bold">
          {t("home.howTitle")}
        </h2>
        <ol className="grid gap-3 sm:grid-cols-2">
          {STEPS.map((n) => (
            <li key={n}>
              <Card className="h-full">
                <p className="text-sm font-bold text-brand-700">{t("home.step", { n })}</p>
                <p className="mt-1 font-semibold">{t(`home.step${n}Title`)}</p>
                <p className="mt-1 text-sm text-stone-600">{t(`home.step${n}Body`)}</p>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      <section className="rounded-2xl bg-brand-700 p-5 text-white">
        <h2 className="text-lg font-bold">{t("home.protectedTitle")}</h2>
        <p className="mt-1 text-sm text-brand-100">{t("home.protectedBody")}</p>
      </section>
    </div>
  );
}
