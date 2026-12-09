import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { LOCALE_COOKIE, LOCALES } from "@/lib/i18n";
import { setLocale } from "@/server/auth/accounts";
import { getCurrentUser } from "@/server/auth/current";
import { db } from "@/server/db";
import { assertSameOrigin, handler, readJson } from "@/server/http";

const body = z.object({ locale: z.enum(LOCALES) });

/** Works signed in or out: always sets a cookie, and saves the preference for signed-in users. */
export const POST = handler(async (request: Request) => {
  assertSameOrigin(request);
  const { locale } = await readJson(request, body);
  (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  const user = await getCurrentUser();
  if (user) await setLocale(db, user.id, locale);
  return NextResponse.json({ ok: true, locale });
});
