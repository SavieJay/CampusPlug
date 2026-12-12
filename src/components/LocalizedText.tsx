"use client";

import { translate, type MessageKey } from "@/lib/i18n";
import { useCookieLocale } from "@/lib/i18n/client";

/**
 * Text from the dictionary in the visitor's language, for static pages that can't read cookies on the server.
 * The server HTML is English; it switches after hydration when the cookie says otherwise.
 */
export function LocalizedText({ k, vars }: { k: MessageKey; vars?: Record<string, string | number> }) {
  const locale = useCookieLocale() ?? "en";
  return <>{translate(locale, k, vars)}</>;
}
