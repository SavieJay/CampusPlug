import { en, pcm, LOCALES, type Locale, type MessageKey } from "./messages";

export { LOCALES, LOCALE_COOKIE, LOCALE_LABELS, type Locale, type MessageKey } from "./messages";

const dictionaries: Record<Locale, Partial<Record<MessageKey, string>>> = { en, pcm };

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

export function translate(locale: Locale, key: MessageKey, vars?: Record<string, string | number>): string {
  const template = dictionaries[locale][key] ?? en[key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

export type Translator = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function translator(locale: Locale): Translator {
  return (key, vars) => translate(locale, key, vars);
}
