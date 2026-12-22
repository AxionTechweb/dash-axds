"use client";

import { useState } from "react";

import { cn } from "@/lib/utils";

/**
 * Série diária da Visão Geral com quatro leituras (faturamento, compras,
 * gasto, ROAS). Os dias do período escolhido ficam em destaque; os demais
 * dão o contexto das duas semanas anteriores.
 */

export type ChartDay = { date: string; revenue: number; sales: number; spend: number | null };
type Metric = "revenue" | "sales" | "spend" | "roas";

const TABS: { id: Metric; label: string; title: string; source: string }[] = [
  { id: "revenue", label: "Vendas", title: "Faturamento por dia", source: "vendas aprovadas" },
  { id: "sales", label: "Compras", title: "Compras por dia", source: "vendas aprovadas" },
  { id: "spend", label: "Gasto", title: "Gasto por dia", source: "segundo a Meta" },
  { id: "roas", label: "ROAS", title: "ROAS por dia", source: "faturamento ÷ gasto" },
];

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const dayLabel = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}`;

function valueOf(d: ChartDay, m: Metric): number | null {
  if (m === "revenue") return d.revenue;
  if (m === "sales") return d.sales;
  if (m === "spend") return d.spend;
  return d.spend && d.spend > 0 ? d.revenue / d.spend : d.spend === null ? null : 0;
}

export function DailyChart({
  days,
  highlight,
  deltas,
  currency,
  periodLabel,
}: {
  days: ChartDay[];
  /** Dias do período (destacados). */
  highlight: string[];
  /** Variação contra o período anterior, por métrica (null = sem base). */
  deltas: Record<Metric, number | null>;
  currency: string;
  periodLabel: string;
}) {
  const [metric, setMetric] = useState<Metric>("revenue");
  const [hover, setHover] = useState<number | null>(null);
  const tab = TABS.find((t) => t.id === metric)!;

  const values = days.map((d) => valueOf(d, metric));
  const available = values.some((v) => v !== null);
  const max = Math.max(...values.map((v) => v ?? 0), 0) || 1;
  const n = days.length;
  const x = (i: number) => ((i + 0.5) / n) * 100;
  const y = (v: number | null) => 38 - ((v ?? 0) / max) * 34;
  const line = values.map((v, i) => `${x(i).toFixed(2)} ${y(v).toFixed(2)}`).join(" L ");
  const marks = new Set(highlight);
  const firstHi = days.findIndex((d) => marks.has(d.date));
  const lastHi = days.length - 1 - [...days].reverse().findIndex((d) => marks.has(d.date));

  const fmt = (v: number | null) => {
    if (v === null) return "—";
    if (metric === "sales") return new Intl.NumberFormat("pt-BR").format(v);
    if (metric === "roas") return `${v.toFixed(2).replace(".", ",")}x`;
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(v);
  };

  const labelEvery = Math.max(1, Math.ceil(n / 7));
  const delta = deltas[metric];
  const shown = hover ?? lastHi;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-sm font-semibold">{tab.title}</h2>
          {delta !== null && <DeltaPill value={delta} goodWhenUp={metric !== "spend"} />}
          <span className="text-xs text-muted-foreground">
            {`${tab.source} · últimos ${n} dias, ${periodLabel} em destaque`}
          </span>
        </div>
        <div role="tablist" aria-label="Métrica do gráfico" className="flex gap-1 rounded-xl border border-border p-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={metric === t.id}
              onClick={() => setMetric(t.id)}
              className={cn(
                "min-h-8 rounded-lg px-3 text-xs font-medium transition-colors",
                metric === t.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {available ? (
        <div className="relative mt-4" onPointerLeave={() => setHover(null)}>
          <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-32 w-full text-primary" aria-hidden="true">
            {firstHi >= 0 && (
              <rect
                x={(firstHi / n) * 100}
                width={((lastHi - firstHi + 1) / n) * 100}
                y="0"
                height="40"
                fill="currentColor"
                fillOpacity="0.06"
              />
            )}
            <path d={`M ${line} L ${x(n - 1)} 40 L ${x(0)} 40 Z`} fill="currentColor" fillOpacity="0.18" />
            <path d={`M ${line}`} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
          </svg>
          <div className="absolute inset-0 flex">
            {days.map((d, i) => (
              <div
                key={d.date}
                className="h-full flex-1"
                onPointerEnter={() => setHover(i)}
                aria-label={`${dayLabel(d.date)}: ${fmt(values[i])}`}
              />
            ))}
          </div>
          {shown >= 0 && shown < n && (
            <div
              className="pointer-events-none absolute top-0 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-background/90 px-2 py-1 text-xs tabular-nums"
              style={{ left: `${Math.min(92, Math.max(8, x(shown)))}%` }}
            >
              <span className="text-muted-foreground">{dayLabel(days[shown].date)}</span>{" "}
              <span className="sensitive font-semibold">{fmt(values[shown])}</span>
            </div>
          )}
          <div className="mt-2 flex text-[11px] text-muted-foreground">
            {days.map((d, i) => (
              <span
                key={d.date}
                className={cn("flex-1 text-center", marks.has(d.date) && i === lastHi && "font-semibold text-primary")}
              >
                {i % labelEvery === 0 || i === lastHi ? dayLabel(d.date) : ""}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <p className="mt-6 text-sm text-muted-foreground">Sem dados de gasto da Meta para este período.</p>
      )}
    </div>
  );
}

export function DeltaPill({ value, goodWhenUp = true }: { value: number; goodWhenUp?: boolean }) {
  const up = value >= 0;
  const good = up === goodWhenUp;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums",
        good ? "bg-[hsl(var(--primary)/0.15)] text-primary" : "bg-[hsl(var(--foreground)/0.08)] text-muted-foreground",
      )}
    >
      {up ? "↑" : "↓"} {Math.abs(Math.round(value * 100))}%
    </span>
  );
}
