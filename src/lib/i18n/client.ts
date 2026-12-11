"use client";

import { useSyncExternalStore } from "react";
import { isLocale, LOCALE_COOKIE, type Locale } from "./index";

/** Fired on `window` after the language changes, so cookie readers on the page update straight away. */
export const LOCALE_EVENT = "cp-locale";

export function readLocaleCookie(): Locale | null {
  try {
    const match = document.cookie.match(new RegExp(`(?:^|; )${LOCALE_COOKIE}=([^;]*)`));
    const value = match ? decodeURIComponent(match[1]) : null;
    return isLocale(value) ? value : null;
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(LOCALE_EVENT, onChange);
  return () => window.removeEventListener(LOCALE_EVENT, onChange);
}

/**
 * The visitor's language from the `cp_locale` cookie, for static HTML (the root layout, the offline and
 * not-found pages) that can't read cookies on the server. English while rendering on the server.
 */
export function useCookieLocale(): Locale | null {
  return useSyncExternalStore(subscribe, readLocaleCookie, () => null);
}
