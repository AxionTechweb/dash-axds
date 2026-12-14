import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { planBySlug } from "@/lib/billing/service";
import { getBranding } from "@/lib/branding";
import { formatCurrency } from "@/lib/format";
import { getDict } from "@/lib/i18n/server";

import { CheckoutShell } from "../shell";
import { CheckoutForm } from "./checkout-form";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getDict();
  return { title: t.checkout.title };
}
export const dynamic = "force-dynamic";

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function AssinarPlanoPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const [branding, plan, { locale, t }] = await Promise.all([
    getBranding(),
    planBySlug(slug),
    getDict(),
  ]);
  if (!plan) notFound();

  return (
    <CheckoutShell branding={branding} locale={locale} t={t}>
      <div className="glass space-y-5 p-6">
        <div className="space-y-1">
          <span className="micro-label">{plan.nome}</span>
          <p className="stat-value text-3xl">{formatCurrency(plan.valor, "BRL")}</p>
          {plan.descricao ? (
            <p className="whitespace-pre-line text-sm text-muted-foreground">{plan.descricao}</p>
          ) : null}
        </div>
        <CheckoutForm
          t={{ ...t.common, ...t.checkout }}
          slug={plan.slug} utmContent={first(query.utm_content)} sck={first(query.sck)} />
      </div>
    </CheckoutShell>
  );
}
