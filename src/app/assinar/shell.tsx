import Link from "next/link";

import { Brand } from "@/components/brand";
import { LanguageSwitcher } from "@/components/language-switcher";
import { CHECKOUT_TRACK_AREA } from "@/lib/billing/plan-links";
import type { Branding } from "@/lib/branding";
import type { Dict, Locale } from "@/lib/i18n/dict";

/** Moldura das páginas públicas do checkout (mesmo visual do login). */
export function CheckoutShell({
  branding,
  children,
  wide = false,
  locale,
  t,
}: {
  branding: Branding;
  locale: Locale;
  t: Dict;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden p-6">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 size-[560px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[hsl(var(--primary)/0.07)] blur-[120px]"
      />
      <div className={`relative w-full ${wide ? "max-w-4xl" : "max-w-md"}`}>
        <div className="mb-8 flex flex-col items-center gap-4 text-center">
          <Brand branding={branding} imgClassName="h-9 w-auto" />
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-[hsl(var(--foreground)/0.04)] px-3 py-1">
            <span className="status-dot" />
            <span className="micro-label">{t.checkout.badge}</span>
          </div>
        </div>
        {children}
        <div className="hairline-fade mx-auto mt-8 w-2/3" />
        <p className="mt-4 text-center text-xs text-muted-foreground">
          {t.checkout.poweredBy} ·{" "}
          <Link href="/privacidade" className="hover:text-foreground">
            {t.common.privacyPolicy}
          </Link>
        </p>
        <div className="mt-4 flex justify-center">
          <LanguageSwitcher locale={locale} label={t.common.language} />
        </div>
      </div>
      {/* Rastreio do painel: visitas, UTMs e cliques nos links de pagamento. */}
      <script
        src="https://dash.axionmitsc.com.br/track.js"
        data-area={CHECKOUT_TRACK_AREA}
        defer
      />
    </main>
  );
}
