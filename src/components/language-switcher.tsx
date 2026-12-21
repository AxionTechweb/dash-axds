"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { LOCALE_COOKIE, LOCALE_LABEL, LOCALE_NAME, LOCALES, type Locale } from "@/lib/i18n/dict";

/** Grava o cookie `lang` (1 ano) no domínio-pai quando houver. */
function saveLocaleCookie(next: Locale) {
  const host = window.location.hostname;
  const parts = host.split(".");
  // dash.exemplo.com.br → .exemplo.com.br; localhost/workers.dev/IP ficam no host.
  const domain =
    parts.length >= 3 && !host.endsWith("workers.dev") && !/^\d+(\.\d+){3}$/.test(host)
      ? `; domain=.${parts.slice(1).join(".")}`
      : "";
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax${domain}${secure}`;
}

/**
 * Seletor PT/ES/EN das páginas públicas. Grava o cookie `lang` (1 ano) no
 * domínio-pai quando houver (vale para dash., checkout. etc.) e recarrega
 * os componentes de servidor. No painel (`reload`) recarrega a página: a
 * tradução de lá é aplicada sobre o texto em português (ver panel-i18n.tsx).
 */
export function LanguageSwitcher({
  locale,
  label,
  reload = false,
}: {
  locale: Locale;
  label: string;
  reload?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function choose(next: Locale) {
    if (next === locale) return;
    saveLocaleCookie(next);
    if (reload) {
      window.location.reload();
      return;
    }
    startTransition(() => router.refresh());
  }

  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex items-center gap-1 rounded-full border border-border bg-[hsl(var(--foreground)/0.04)] p-0.5"
    >
      {LOCALES.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          title={LOCALE_NAME[l]}
          aria-pressed={l === locale}
          disabled={pending}
          onClick={() => choose(l)}
          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium tracking-wide transition ${
            l === locale
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {LOCALE_LABEL[l]}
        </button>
      ))}
    </div>
  );
}
