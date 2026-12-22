"use client";

import { ChevronDown, RefreshCw } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

import { FILTER_PARAMS, NONE, SALE_STATUSES } from "@/lib/dashboard-filters-model";
import type { FilterOptions, Option } from "@/lib/dashboard-filters";
import { PeriodField } from "@/components/panel/period-field";
import { cn } from "@/lib/utils";

/**
 * Barra de filtros do Dashboard: período, conta de anúncio, fonte de tráfego,
 * plataforma e produto; em "Mais filtros", campanha, status e método de
 * pagamento. Tudo na URL, então o Dashboard filtrado pode ser compartilhado.
 */

const field =
  "h-11 w-full rounded-lg border border-border bg-[hsl(var(--muted)/0.5)] px-3 text-base text-foreground transition-colors hover:border-[hsl(var(--foreground)/0.25)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 sm:text-sm";

function since(iso: string, now: number): string {
  const min = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "Atualizado agora mesmo";
  if (min < 60) return `Atualizado há ${min} min`;
  return `Atualizado há ${Math.floor(min / 60)} h`;
}

export function DashboardFilters({ options, renderedAt }: { options: FilterOptions; renderedAt: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [now, setNow] = useState(() => Date.now());

  const extraKeys = [FILTER_PARAMS.campaign, FILTER_PARAMS.status, FILTER_PARAMS.method];
  const [more, setMore] = useState(() => extraKeys.some((k) => params.get(k)));

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);


  function apply(next: Record<string, string | null>) {
    const q = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === "") q.delete(k);
      else q.set(k, v);
    }
    const s = q.toString();
    startTransition(() => router.push(s ? `${pathname}?${s}` : pathname));
  }


  const select = (id: string, label: string, param: string, opts: Option[], withNone = false) => (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-sm text-muted-foreground">{label}</span>
      <select
        id={id}
        className={cn(field, params.get(param) && "border-[hsl(var(--primary)/0.5)]")}
        value={params.get(param) ?? ""}
        onChange={(e) => apply({ [param]: e.target.value })}
      >
        <option value="">Qualquer</option>
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
        {withNone && <option value={NONE}>Sem informação</option>}
      </select>
    </label>
  );

  const anyFilter = Object.values(FILTER_PARAMS).some((k) => params.get(k));

  return (
    <section className="glass p-4 sm:p-5" aria-label="Filtros do resumo">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-semibold">Resumo</h3>
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {pending ? "Atualizando…" : since(renderedAt, now)}
          </span>
          <button
            type="button"
            onClick={() => startTransition(() => router.refresh())}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
            disabled={pending}
          >
            <RefreshCw className={cn("size-4", pending && "animate-spin")} />
            Atualizar
          </button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 border-t border-border/60 pt-4 sm:grid-cols-2 lg:grid-cols-5">
        <PeriodField className="sm:col-span-2 lg:col-span-1" />
        {select("dash-account", "Conta de anúncio", FILTER_PARAMS.account, options.accounts)}
        {select("dash-source", "Fonte de tráfego", FILTER_PARAMS.source, options.sources, true)}
        {select("dash-platform", "Plataforma", FILTER_PARAMS.platform, options.platforms)}
        {select("dash-product", "Produto", FILTER_PARAMS.product, options.products)}
      </div>

      {more && (
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {select("dash-campaign", "Campanha (UTM)", FILTER_PARAMS.campaign, options.campaigns, true)}
          {select(
            "dash-status",
            "Status da venda",
            FILTER_PARAMS.status,
            SALE_STATUSES.map((s) => ({ value: s.id, label: s.label })),
          )}
          {select("dash-method", "Método de pagamento", FILTER_PARAMS.method, options.methods)}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-end gap-4">
        {anyFilter && (
          <button
            type="button"
            onClick={() => apply(Object.fromEntries(Object.values(FILTER_PARAMS).map((k) => [k, null])))}
            className="min-h-11 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Limpar filtros
          </button>
        )}
        <button
          type="button"
          aria-expanded={more}
          onClick={() => setMore((m) => !m)}
          className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          {more ? "Menos filtros" : "Mais filtros"}
          <ChevronDown className={cn("size-4 transition-transform", more && "rotate-180")} />
        </button>
      </div>
    </section>
  );
}
