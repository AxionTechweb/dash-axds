import type { Metadata } from "next";
import Link from "next/link";

import { listPlans } from "@/lib/billing/service";
import { getBranding } from "@/lib/branding";
import { formatCurrency } from "@/lib/format";

import { CheckoutShell } from "./shell";

export const metadata: Metadata = { title: "Assinar" };
export const dynamic = "force-dynamic";

export default async function AssinarPage() {
  const [branding, plans] = await Promise.all([getBranding(), listPlans(true)]);

  return (
    <CheckoutShell branding={branding} wide={plans.length > 1}>
      {plans.length === 0 ? (
        <div className="glass p-6 text-center text-sm text-muted-foreground">
          Nenhum plano disponível no momento.
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {plans.map((plan) => (
            <Link
              key={plan.id}
              href={`/assinar/${plan.slug}`}
              className="glass flex flex-col gap-3 p-6 transition hover:border-primary/60"
            >
              <span className="micro-label">{plan.nome}</span>
              <span className="stat-value text-3xl">
                {formatCurrency(plan.valor, "BRL")}
                <span className="text-sm text-muted-foreground">/mês</span>
              </span>
              {plan.descricao ? (
                <p className="whitespace-pre-line text-sm text-muted-foreground">{plan.descricao}</p>
              ) : null}
              <span className="mt-auto text-sm text-primary">Assinar →</span>
            </Link>
          ))}
        </div>
      )}
    </CheckoutShell>
  );
}
