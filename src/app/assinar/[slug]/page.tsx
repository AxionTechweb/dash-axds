import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { planBySlug } from "@/lib/billing/service";
import { getBranding } from "@/lib/branding";
import { formatCurrency } from "@/lib/format";

import { CheckoutShell } from "../shell";
import { CheckoutForm } from "./checkout-form";

export const metadata: Metadata = { title: "Checkout" };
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
  const [branding, plan] = await Promise.all([getBranding(), planBySlug(slug)]);
  if (!plan) notFound();

  return (
    <CheckoutShell branding={branding}>
      <div className="glass space-y-5 p-6">
        <div className="space-y-1">
          <span className="micro-label">{plan.nome}</span>
          <p className="stat-value text-3xl">{formatCurrency(plan.valor, "BRL")}</p>
          {plan.descricao ? (
            <p className="whitespace-pre-line text-sm text-muted-foreground">{plan.descricao}</p>
          ) : null}
        </div>
        <CheckoutForm slug={plan.slug} utmContent={first(query.utm_content)} sck={first(query.sck)} />
      </div>
    </CheckoutShell>
  );
}
