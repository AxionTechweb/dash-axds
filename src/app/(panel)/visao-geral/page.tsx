import type { Metadata } from "next";
import Link from "next/link";

import { Card } from "@/components/ui/card";
import { getActiveArea } from "@/lib/areas";
import { formatCurrency, formatNumber } from "@/lib/format";
import { loadOverview, type Totals } from "@/lib/overview/data";
import { BR_STATES } from "@/lib/overview/places";
import { resolveReportPeriod } from "@/lib/reports/data";
import { DEFAULT_SETTINGS, getSettings } from "@/lib/settings";
import { cn } from "@/lib/utils";

import { DailyChart, DeltaPill } from "./daily-chart";
import { SalesGlobe } from "./globe";

export const metadata: Metadata = { title: "Visão Geral" };

const PILLS = [
  { key: "today", label: "Hoje" },
  { key: "yesterday", label: "Ontem" },
  { key: "7d", label: "7 dias" },
  { key: "30d", label: "30 dias" },
];

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const dayLabel = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}`;

const countryNames = new Intl.DisplayNames(["pt-BR"], { type: "region" });
const countryLabel = (cc: string) => {
  try {
    return countryNames.of(cc) ?? cc;
  } catch {
    return cc;
  }
};

/** Variação relativa; null quando o período anterior não tem base. */
function change(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0) return null;
  return (cur - prev) / prev;
}
const roasOf = (t: Totals) => (t.spend && t.spend > 0 ? t.revenue / t.spend : null);
const cpaOf = (t: Totals) => (t.spend !== null && t.sales > 0 ? t.spend / t.sales : null);

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const period = resolveReportPeriod(params);
  const area = await getActiveArea();
  if (!area) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">Crie uma área no seletor do topo da sidebar para ver a visão geral.</p>
      </Card>
    );
  }

  const [data, settings] = await Promise.all([loadOverview(area.id, period.from, period.to), getSettings(area.id)]);
  const currency = settings?.currency ?? DEFAULT_SETTINGS.currency;
  const money = (v: number | null) => (v === null ? "—" : formatCurrency(v, currency));
  const { current: cur, previous: prev } = data;

  const series = {
    revenue: data.chart.map((d) => d.revenue),
    spend: data.chart.map((d) => d.spend ?? 0),
    roas: data.chart.map((d) => (d.spend ? d.revenue / d.spend : 0)),
    cpa: data.chart.map((d) => (d.spend && d.sales ? d.spend / d.sales : 0)),
  };
  const deltas = {
    revenue: change(cur.revenue, prev.revenue),
    sales: change(cur.sales, prev.sales),
    spend: change(cur.spend, prev.spend),
    roas: change(roasOf(cur), roasOf(prev)),
  };

  const lastDay = data.periodDays[data.periodDays.length - 1];
  const periodLabel = data.periodDays.length === 1 ? dayLabel(lastDay) : "o período";
  const topStates = data.states.slice(0, 5);
  const otherStates = data.states.slice(5).reduce((s, r) => s + r.sales, 0);
  const abroadTotal = data.abroad.reduce((s, r) => s + r.sales, 0);
  const now = new Date();
  const updated = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);
  const accounts = data.meta.accounts;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="flex flex-wrap items-center gap-x-3 text-sm">
            <span className="font-semibold">{area.nome}</span>
            <span className="text-xs text-primary">
              {accounts > 0 ? `Meta · ${accounts} ${accounts === 1 ? "conta" : "contas"} · ${dayLabel(lastDay)}` : dayLabel(lastDay)}
            </span>
          </p>
          <h1 className="display-title mt-1 text-4xl">Vendas</h1>
          <p className="text-xs text-muted-foreground">Dias no fuso de Brasília</p>
        </div>
        <nav aria-label="Período" className="flex flex-wrap gap-2">
          {PILLS.map((p) => (
            <Link
              key={p.key}
              href={`?period=${p.key}`}
              aria-current={period.key === p.key ? "page" : undefined}
              className={cn(
                "inline-flex min-h-10 items-center rounded-xl border px-4 text-sm font-medium transition-colors",
                period.key === p.key
                  ? "border-primary bg-[hsl(var(--primary)/0.12)] text-primary"
                  : "border-border hover:border-[hsl(var(--foreground)/0.3)]",
              )}
            >
              {p.label}
            </Link>
          ))}
        </nav>
      </div>

      {data.meta.errors.length > 0 && (
        <p className="rounded-xl border border-border px-4 py-2 text-xs text-muted-foreground">
          {`A Meta não respondeu agora (${data.meta.errors[0]}). Investimento, ROAS e custo por compra ficam em branco; as vendas continuam.`}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_minmax(0,15rem)]">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
          <Kpi
            label="Faturamento e vendas"
            value={money(cur.revenue)}
            sub={`${formatNumber(cur.sales)} ${cur.sales === 1 ? "venda aprovada" : "vendas aprovadas"}`}
            delta={deltas.revenue}
            series={series.revenue}
          />
          <Kpi label="Investimento" value={money(cur.spend)} sub="gasto na Meta" delta={deltas.spend} goodWhenUp={false} series={series.spend} />
          <Kpi
            label="ROAS"
            value={roasOf(cur) === null ? "—" : `${roasOf(cur)!.toFixed(2).replace(".", ",")}x`}
            sub="faturamento ÷ investimento"
            delta={deltas.roas}
            series={series.roas}
            plain
          />
          <Kpi
            label="Custo por compra"
            value={money(cpaOf(cur))}
            sub="gasto ÷ compras aprovadas"
            delta={change(cpaOf(cur), cpaOf(prev))}
            goodWhenUp={false}
            series={series.cpa}
          />
        </div>

        <div className="flex flex-col justify-center">
          <SalesGlobe points={data.points} />
          <p className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-primary" /> venda no período, no local do comprador
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-[hsl(var(--foreground)/0.4)]" /> continentes
            </span>
            {data.noLocation > 0 && (
              <span>
                {`${formatNumber(data.noLocation)} ${data.noLocation === 1 ? "venda sem local no mapa" : "vendas sem local no mapa"}`}
              </span>
            )}
          </p>
        </div>

        <Card className="self-start p-5">
          <h2 className="text-sm font-semibold">Vendas por estado</h2>
          {topStates.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">Nenhuma venda com estado no período.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border/60 text-sm">
              {topStates.map((s) => (
                <li key={s.uf} className="flex justify-between gap-3 py-2">
                  <span className="truncate">{BR_STATES[s.uf]?.name ?? s.uf}</span>
                  <span className="font-semibold tabular-nums text-primary">{formatNumber(s.sales)}</span>
                </li>
              ))}
              {otherStates > 0 && (
                <li className="flex justify-between gap-3 py-2">
                  <span>Outros</span>
                  <span className="font-semibold tabular-nums text-primary">{formatNumber(otherStates)}</span>
                </li>
              )}
            </ul>
          )}
          {abroadTotal > 0 && (
            <p className="mt-2 border-t border-border/60 pt-3 text-xs text-muted-foreground">
              {`Exterior: ${formatNumber(abroadTotal)} ${abroadTotal === 1 ? "venda" : "vendas"} · ${data.abroad
                .slice(0, 3)
                .map((a) => countryLabel(a.country))
                .join(", ")}${data.abroad.length > 3 ? "…" : ""}`}
            </p>
          )}
        </Card>
      </div>

      <Card className="p-5">
        <DailyChart days={data.chart} highlight={data.periodDays} deltas={deltas} currency={currency} periodLabel={periodLabel} />
      </Card>

      <p className="text-xs text-muted-foreground">{`Atualizado em ${updated}`}</p>
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  delta,
  series,
  goodWhenUp = true,
  plain = false,
}: {
  label: string;
  value: string;
  sub: string;
  delta: number | null;
  series: number[];
  goodWhenUp?: boolean;
  /** Valor sem moeda: não borra no "ocultar valores". */
  plain?: boolean;
}) {
  const max = Math.max(...series, 0) || 1;
  const step = series.length > 1 ? 100 / (series.length - 1) : 100;
  const line = series.map((v, i) => `${(i * step).toFixed(2)} ${(22 - (v / max) * 20).toFixed(2)}`).join(" L ");
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{label}</h2>
        {delta !== null && <DeltaPill value={delta} goodWhenUp={goodWhenUp} />}
      </div>
      <p className={cn("mt-2 text-3xl font-semibold tabular-nums tracking-tight", !plain && "sensitive")}>{value}</p>
      <p className="text-xs text-muted-foreground">{sub}</p>
      {series.length > 1 && (
        <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="mt-3 h-8 w-full text-primary" aria-hidden="true">
          <path d={`M ${line} L 100 24 L 0 24 Z`} fill="currentColor" fillOpacity="0.18" />
          <path d={`M ${line}`} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
    </Card>
  );
}
