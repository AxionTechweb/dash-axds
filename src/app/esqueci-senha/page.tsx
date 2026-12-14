import type { Metadata } from "next";

import { Brand } from "@/components/brand";
import { LanguageSwitcher } from "@/components/language-switcher";
import { getBranding } from "@/lib/branding";
import { getDict } from "@/lib/i18n/server";

import { ForgotPasswordForm } from "./forgot-password-form";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getDict();
  return { title: t.forgot.title };
}

export default async function ForgotPasswordPage() {
  const [branding, { locale, t }] = await Promise.all([getBranding(), getDict()]);

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden p-6">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 size-[560px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[hsl(var(--primary)/0.07)] blur-[120px]"
      />

      <div className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-4 text-center">
          <Brand branding={branding} imgClassName="h-9 w-auto" />
          <div>
            <h1 className="text-base font-semibold tracking-tight">
              {t.forgot.heading}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t.forgot.intro}
            </p>
          </div>
        </div>

        <div className="glass p-6">
          <ForgotPasswordForm t={{ ...t.common, ...t.forgot }} />
        </div>
        <div className="mt-6 flex justify-center">
          <LanguageSwitcher locale={locale} label={t.common.language} />
        </div>
      </div>
    </main>
  );
}
