"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";

import { DASHBOARD_PERIOD_OPTIONS } from "@/lib/period";
import { cn } from "@/lib/utils";

/**
 * "Período de visualização" (Máximo, Hoje, Ontem, 7 dias, Esse mês, Mês
 * passado, Personalizado). Vive na URL (?period= / ?from=&to=); a página lê
 * com `resolvePagePeriod`. Usado no Dashboard, em Campanhas e em Vendas.
 */

export const periodFieldClass =
  "h-11 w-full rounded-lg border border-border bg-[hsl(var(--muted)/0.5)] px-3 text-base text-foreground transition-colors hover:border-[hsl(var(--foreground)/0.25)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 sm:text-sm";

export function PeriodField({ className }: { className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [, startTransition] = useTransition();
  const period = params.get("period") ?? "7d";
  const [from, setFrom] = useState(params.get("from") ?? "");
  const [to, setTo] = useState(params.get("to") ?? "");

  function apply(next: Record<string, string | null>) {
    const q = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === "") q.delete(k);
      else q.set(k, v);
    }
    // Paginação de tabela volta para o começo ao trocar o período.
    q.delete("page");
    const s = q.toString();
    startTransition(() => router.push(s ? `${pathname}?${s}` : pathname));
  }

  return (
    <div className={cn("flex flex-wrap items-end gap-3", className)}>
      <label className="block min-w-44 flex-1">
        <span className="mb-1.5 block text-sm text-muted-foreground">Período de visualização</span>
        <select
          id="period-field"
          className={periodFieldClass}
          value={period}
          onChange={(e) =>
            e.target.value === "custom"
              ? apply({ period: "custom", from: from || null, to: to || null })
              : apply({ period: e.target.value, from: null, to: null })
          }
        >
          {DASHBOARD_PERIOD_OPTIONS.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
          {!DASHBOARD_PERIOD_OPTIONS.some((o) => o.key === period) && (
            <option value={period}>{period === "30d" ? "Últimos 30 dias" : "Período do link"}</option>
          )}
        </select>
      </label>
      {period === "custom" && (
        <>
          <label className="block">
            <span className="mb-1.5 block text-sm text-muted-foreground">De</span>
            <input id="period-from" type="date" className={periodFieldClass} value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm text-muted-foreground">Até</span>
            <input id="period-to" type="date" className={periodFieldClass} value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button
            type="button"
            disabled={!from || !to}
            onClick={() => apply({ period: "custom", from, to })}
            className="h-11 rounded-lg border border-border px-4 text-sm font-medium hover:bg-[hsl(var(--foreground)/0.05)] disabled:opacity-50"
          >
            Aplicar datas
          </button>
        </>
      )}
    </div>
  );
}
