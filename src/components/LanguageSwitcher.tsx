"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, useTransition } from "react";
import { isLocale, LOCALE_COOKIE, LOCALE_LABELS, LOCALES, type Locale } from "@/lib/i18n";

function readLocaleCookie(): Locale | null {
  try {
    const match = document.cookie.match(new RegExp(`(?:^|; )${LOCALE_COOKIE}=([^;]*)`));
    const value = match ? decodeURIComponent(match[1]) : null;
    return isLocale(value) ? value : null;
  } catch {
    return null;
  }
}

const noopSubscribe = () => () => {};

/** English / Pidgin toggle. Works signed in or out; the server saves it for signed-in users. */
export function LanguageSwitcher({ current }: { current?: Locale }) {
  const router = useRouter();
  // The footer is static HTML, so read the saved choice from the cookie on the client.
  const fromCookie = useSyncExternalStore(noopSubscribe, readLocaleCookie, () => null);
  const [chosen, setChosen] = useState<Locale | null>(null);
  const [pending, startTransition] = useTransition();
  const value = chosen ?? current ?? fromCookie ?? "en";

  async function change(locale: Locale) {
    if (locale === value) return;
    setChosen(locale);
    const res = await fetch("/api/account/locale", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locale }),
    }).catch(() => null);
    if (res?.ok) startTransition(() => router.refresh());
  }

  return (
    <div role="group" aria-label="Language" className="inline-flex rounded-lg bg-stone-100 p-0.5">
      {LOCALES.map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={value === l}
          disabled={pending}
          onClick={() => change(l)}
          className={`min-h-9 rounded-md px-3 text-sm font-medium ${value === l ? "bg-white text-stone-900 shadow-sm" : "text-stone-600"}`}
        >
          {LOCALE_LABELS[l]}
        </button>
      ))}
    </div>
  );
}
