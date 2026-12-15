import type { Metadata } from "next";

import { KpiCard } from "@/components/panel/kpi-card";
import { ReceivablesChart } from "@/components/panel/receivables-chart";
import { RevenueChart } from "@/components/panel/revenue-chart";
import { Card } from "@/components/ui/card";
import { getActiveArea } from "@/lib/areas";
import { formatCurrency, formatNumber, formatPercent } from "@/lib/format";
import { getAreaInsights } from "@/lib/meta/client";
import { getPurchaseMetrics, mergeDailySpend } from "@/lib/metrics";
import { resolvePeriod } from "@/lib/period";
import { getReceivables } from "@/lib/receivables";
import { RECEIVABLE_PLATFORMS, RECEIVABLE_PLATFORM_LABEL, describeReceivableRules, joinPt } from "@/lib/receivables/calc";
import { DEFAULT_SETTINGS, getSettings } from "@/lib/settings";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Financeiro" };
export const dynamic = "force-dynamic";

type Breakdown = { key: string; sales: number; revenue: number };

export default async function FinanceiroPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const period = resolvePeriod(params);

  const activeArea = await getActiveArea();
  if (!activeArea) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">
          Crie uma área para ver o financeiro.
        </p>
      </Card>
    );
  }

  const settings = await getSettings(activeArea.id);
  const currency = settings?.currency ?? DEFAULT_SETTINGS.currency;
  const taxRate = Number(settings?.tax_rate ?? DEFAULT_SETTINGS.tax_rate);

  // "Gasto com Ads" no gráfico vem da Meta, separado das vendas — sem isso,
  // o gráfico mostrava só a linha de faturamento, com o gasto sempre zerado.
  const [metrics, meta, receivables] = await Promise.all([
    getPurchaseMetrics(activeArea.id, period.from, period.to),
    getAreaInsights(activeArea.id, period.from, period.to),
    getReceivables(activeArea.id),
  ]);
  const daily = mergeDailySpend(metrics.daily, meta.dailySpend);

  // Recortes por produto e plataforma.
  const supabase = await createClient();
  const { data } = await supabase
    .from("purchases")
    .select("produto, plataforma, valor")
    .eq("area_id", activeArea.id)
    .eq("status", "approved")
    .gte("created_at", period.from.toISOString())
    .lte("created_at", period.to.toISOString())
    .limit(10_000);

  const byProduct = new Map<string, Breakdown>();
  const byPlatform = new Map<string, Breakdown>();

  for (const row of data ?? []) {
    const value = Number(row.valor) || 0;

    for (const [map, key] of [
      [byProduct, (row.produto as string) ?? "—"],
      [byPlatform, (row.plataforma as string) ?? "—"],
    ] as const) {
      const entry = map.get(key) ?? { key, sales: 0, revenue: 0 };
      entry.sales += 1;
      entry.revenue += value;
      map.set(key, entry);
    }
  }

  // Título e legenda só com as plataformas que a área usa (todas, se ainda não houver venda).
  const shownPlatforms = receivables.platforms.length ? receivables.platforms : RECEIVABLE_PLATFORMS;
  const receivablePlatforms = joinPt(shownPlatforms.map((id) => RECEIVABLE_PLATFORM_LABEL[id] ?? id));

  const gross = metrics.revenue;
  const tax = gross * (taxRate / 100);
  const net = gross - tax;
  const ticket = metrics.sales > 0 ? gross / metrics.sales : 0;

  // Taxas sobre o total de transações do ciclo (aprovadas + revertidas).
  const cycleTotal =
    metrics.sales + metrics.refundedCount + metrics.chargebackCount;
  const refundRate =
    cycleTotal > 0 ? (metrics.refundedCount / cycleTotal) * 100 : 0;
  const chargebackRate =
    cycleTotal > 0 ? (metrics.chargebackCount / cycleTotal) * 100 : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">Financeiro</h2>
        <p className="font-mono text-xs text-muted-foreground">
          {period.label} · {period.from.toLocaleDateString("pt-BR")} –{" "}
          {period.to.toLocaleDateString("pt-BR")}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <KpiCard
          label="Receita Bruta"
          value={formatCurrency(gross, currency)}
        />
        <KpiCard
          label="Receita Líquida"
          value={formatCurrency(net, currency)}
          accent="primary"
          sub={`Descontado imposto de ${formatNumber(taxRate)}% (${formatCurrency(tax, currency)})`}
        />
        <KpiCard
          label="Ticket Médio"
          value={formatCurrency(ticket, currency)}
        />
        <KpiCard
          label="Reembolsos"
          value={formatCurrency(metrics.refundedValue, currency)}
          sub={`${formatNumber(metrics.refundedCount)} transações · ${formatPercent(refundRate)}`}
        />
        <KpiCard
          label="Chargebacks"
          value={formatCurrency(metrics.chargebackValue, currency)}
          accent={metrics.chargebackCount > 0 ? "destructive" : "default"}
          sub={`${formatNumber(metrics.chargebackCount)} transações · ${formatPercent(chargebackRate)}`}
        />
        <KpiCard
          label="Pendentes"
          value={formatNumber(metrics.pendingCount)}
          sensitive={false}
        />
      </div>

      <Card>
        <div className="border-b border-border p-4">
          <span className="micro-label">
            Evolução do faturamento
          </span>
        </div>
        <div className="sensitive">
          <RevenueChart data={daily} currency={currency} />
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border p-4">
          <span className="micro-label">Meus próximos recebimentos · {receivablePlatforms}</span>
          <span className="sensitive font-mono text-xs text-muted-foreground tabular">
            {formatCurrency(receivables.total, currency)} em {formatNumber(receivables.count)}{" "}
            {receivables.count === 1 ? "venda" : "vendas"} · próximos {receivables.days.length} dias
          </span>
        </div>
        {receivables.count === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            Nenhum recebimento de {receivablePlatforms} previsto para os próximos {receivables.days.length} dias.
          </p>
        ) : (
          <div className="sensitive">
            <ReceivablesChart data={receivables.days} currency={currency} />
          </div>
        )}
        <p className="border-t border-border px-4 py-2 text-[0.7rem] text-muted-foreground">
          Vendas aprovadas, contadas do dia da venda (dias corridos, salvo onde diz &quot;útil&quot;) e já sem a taxa da plataforma ({describeReceivableRules(shownPlatforms)}).
          Reembolso e chargeback saem da conta.
          {receivables.skipped > 0
            ? ` ${formatNumber(receivables.skipped)} venda(s) recente(s) com método sem prazo cadastrado não entram.`
            : ""}
        </p>
      </Card>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <BreakdownCard
          title="Por produto"
          rows={[...byProduct.values()].sort((a, b) => b.revenue - a.revenue)}
          currency={currency}
          total={gross}
        />
        <BreakdownCard
          title="Por plataforma"
          rows={[...byPlatform.values()].sort((a, b) => b.revenue - a.revenue)}
          currency={currency}
          total={gross}
        />
      </div>
    </div>
  );
}

function BreakdownCard({
  title,
  rows,
  currency,
  total,
}: {
  title: string;
  rows: Breakdown[];
  currency: string;
  total: number;
}) {
  return (
    <Card>
      <div className="border-b border-border p-4">
        <span className="micro-label">
          {title}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="p-6 text-center text-sm text-muted-foreground">
          Sem vendas aprovadas no período.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.slice(0, 10).map((row) => {
            const share = total > 0 ? (row.revenue / total) * 100 : 0;
            return (
              <li key={row.key} className="px-4 py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-sm capitalize">{row.key}</span>
                  <span className="sensitive shrink-0 font-mono text-xs tabular">
                    {formatCurrency(row.revenue, currency)}
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className="fill-neon h-full rounded-full"
                      style={{ width: `${share}%` }}
                    />
                  </div>
                  <span className="shrink-0 font-mono text-[0.65rem] text-muted-foreground tabular">
                    {formatNumber(row.sales)} · {formatPercent(share)}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
