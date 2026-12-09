import "server-only";
import { cookies } from "next/headers";
import { isLocale, LOCALE_COOKIE, translator, type Locale, type Translator } from "@/lib/i18n";
import { getCurrentUser } from "@/server/auth/current";

/** Locale for this request: explicit cookie first, then the signed-in user's saved preference, then English. */
export async function getLocale(): Promise<Locale> {
  const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(fromCookie)) return fromCookie;
  const user = await getCurrentUser();
  return user?.locale ?? "en";
}

export async function getT(): Promise<{ t: Translator; locale: Locale }> {
  const locale = await getLocale();
  return { t: translator(locale), locale };
}
