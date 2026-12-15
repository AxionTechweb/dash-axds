import type { Metadata } from "next";
import Link from "next/link";

import { Brand } from "@/components/brand";
import { LanguageSwitcher } from "@/components/language-switcher";
import { getBranding } from "@/lib/branding";
import { getDict } from "@/lib/i18n/server";

import { LoginForm } from "./login-form";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getDict();
  return { title: t.login.title };
}

export default async function LoginPage() {
  const [branding, { locale, t }] = await Promise.all([getBranding(), getDict()]);

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden p-6">
      {/* Glow ambiente atrás do cartão — assinatura da referência. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 size-[560px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[hsl(var(--primary)/0.07)] blur-[120px]"
      />

      <div className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-4 text-center">
          <Brand branding={branding} className="login-brand" imgClassName="h-9 w-auto" />
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-[hsl(var(--foreground)/0.04)] px-3 py-1">
            <span className="status-dot" />
            <span className="micro-label">{t.login.restricted}</span>
          </div>
        </div>

        <div className="glass p-6">
          <LoginForm t={{ ...t.common, ...t.login }} />
        </div>

        {/* Linha decorativa que some nas pontas */}
        <div className="hairline-fade mx-auto mt-8 w-2/3" />

        <p className="micro-label mt-4 text-center">
          {t.login.signupDisabled}
        </p>
        <p className="mt-3 text-center text-xs text-muted-foreground">
          <Link href="/docs" className="hover:text-foreground">
            {t.common.docs}
          </Link>
          {" · "}
          <Link href="/privacidade" className="hover:text-foreground">
            {t.common.privacyPolicy}
          </Link>
        </p>
        <div className="mt-4 flex justify-center">
          <LanguageSwitcher locale={locale} label={t.common.language} />
        </div>
      </div>
    </main>
  );
}
