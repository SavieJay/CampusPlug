import Link from "next/link";
import { getCurrentUser } from "@/server/auth/current";
import { isOnboarded } from "@/server/auth/rbac";
import { getT } from "@/server/i18n";
import { Logo } from "./Logo";

/** Reads the session, so it renders inside <Suspense> with <HeaderActionsFallback/>. */
export async function HeaderActions() {
  const [user, { t }] = await Promise.all([getCurrentUser(), getT()]);
  if (!user) {
    return (
      <Link href="/login" className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
        {t("nav.signIn")}
      </Link>
    );
  }
  const initial = (user.name ?? "?").trim().charAt(0).toUpperCase() || "?";
  return (
    <nav aria-label={t("nav.account")} className="flex items-center gap-2">
      <Link
        href={isOnboarded(user) ? "/dashboard" : "/onboarding"}
        className="rounded-xl px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50"
      >
        {t("nav.dashboard")}
      </Link>
      <Link
        href="/account"
        aria-label={t("nav.account")}
        className="grid size-9 place-items-center rounded-full bg-brand-100 text-sm font-bold text-brand-800"
      >
        {initial}
      </Link>
    </nav>
  );
}

export function HeaderActionsFallback() {
  return <span aria-hidden className="h-9 w-20 animate-pulse rounded-xl bg-stone-200" />;
}

export function HeaderShell({ children }: { children: React.ReactNode }) {
  return (
    <header className="sticky top-0 z-20 border-b border-stone-200 bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/80">
      <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-4">
        <Link href="/" aria-label="CampusPlug home">
          <Logo />
        </Link>
        {children}
      </div>
    </header>
  );
}
