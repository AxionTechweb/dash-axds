import type { Metadata } from "next";
import Link from "next/link";

import { Brand } from "@/components/brand";
import { LanguageSwitcher } from "@/components/language-switcher";
import { getBranding } from "@/lib/branding";
import { getDict } from "@/lib/i18n/server";
import { getCurrentUser } from "@/lib/auth";

import { ResetPasswordForm } from "./reset-password-form";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getDict();
  return { title: t.reset.title };
}
export const dynamic = "force-dynamic";

export default async function ResetPasswordPage() {
  const [branding, user, { locale, t }] = await Promise.all([
    getBranding(),
    getCurrentUser(),
    getDict(),
  ]);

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
            <h1 className="text-base font-semibold tracking-tight">{t.reset.heading}</h1>
            {user?.email ? (
              <p className="mt-1 text-sm text-muted-foreground">{t.reset.account}: {user.email}</p>
            ) : null}
          </div>
        </div>

        <div className="glass p-6">
          {user ? (
            <ResetPasswordForm t={t.reset} />
          ) : (
            <div className="space-y-3 text-center text-sm text-muted-foreground">
              <p>{t.reset.expired}</p>
              <Link
                href="/esqueci-senha"
                className="inline-block text-xs text-primary hover:underline"
              >
                {t.reset.newLink}
              </Link>
            </div>
          )}
        </div>
        <div className="mt-6 flex justify-center">
          <LanguageSwitcher locale={locale} label={t.common.language} />
        </div>
      </div>
    </main>
  );
}
