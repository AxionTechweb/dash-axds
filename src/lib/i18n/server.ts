import "server-only";

import { cookies, headers } from "next/headers";

import { DEFAULT_LOCALE, DICTS, isLocale, LOCALE_COOKIE, type Dict, type Locale } from "./dict";

/** Primeiro idioma suportado do Accept-Language (es-AR → es, en-US → en). */
function fromAcceptLanguage(value: string | null): Locale | null {
  if (!value) return null;
  const tags = value
    .split(",")
    .map((part) => {
      const [tag, q] = part.trim().split(";q=");
      return { tag: tag.toLowerCase().slice(0, 2), q: q ? Number(q) : 1 };
    })
    .sort((a, b) => b.q - a.q);
  for (const { tag } of tags) if (isLocale(tag)) return tag;
  return null;
}

/** Idioma da requisição: cookie `lang` (seletor) > navegador > português. */
export async function getLocale(): Promise<Locale> {
  const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(fromCookie)) return fromCookie;
  return fromAcceptLanguage((await headers()).get("accept-language")) ?? DEFAULT_LOCALE;
}

export async function getDict(): Promise<{ locale: Locale; t: Dict }> {
  const locale = await getLocale();
  return { locale, t: DICTS[locale] };
}
