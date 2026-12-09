import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { LoginForm } from "@/components/LoginForm";
import { Card, Skeleton } from "@/components/ui";
import { env } from "@/lib/env";
import { getCurrentUser } from "@/server/auth/current";
import { homePathFor, safeNextPath } from "@/server/auth/rbac";
import { getT } from "@/server/i18n";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <div className="mx-auto max-w-md">
      <Suspense fallback={<LoginSkeleton />}>
        <LoginPanel searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function LoginPanel({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const [user, { t, locale }, params] = await Promise.all([getCurrentUser(), getT(), searchParams]);
  const next = typeof params.next === "string" ? params.next : undefined;
  if (user) redirect(homePathFor(user) === "/onboarding" ? "/onboarding" : safeNextPath(next));

  return (
    <Card className="p-5">
      <h1 className="text-xl font-bold">{t("login.title")}</h1>
      <p className="mt-1 text-[15px] text-stone-600">{t("login.subtitle")}</p>
      <div className="mt-5">
        <LoginForm locale={locale} next={next} whatsappEnabled={env().WHATSAPP_OTP_ENABLED} />
      </div>
    </Card>
  );
}

function LoginSkeleton() {
  return (
    <Card className="space-y-3 p-5" aria-busy="true">
      <Skeleton className="h-6 w-3/4" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="mt-4 h-11" />
      <Skeleton className="h-11" />
    </Card>
  );
}
