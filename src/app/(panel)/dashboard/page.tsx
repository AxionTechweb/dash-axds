import {
  Activity,
  CalendarDays,
  Clock,
  CreditCard,
  Filter,
  Globe2,
  Package,
  Radio,
  Share2,
  TriangleAlert,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { FunnelFlow } from "@/components/panel/funnel-flow";
import { KpiCard } from "@/components/panel/kpi-card";
import { OriginDonut } from "@/components/panel/origin-donut";
import { PaymentMethodDonut } from "@/components/panel/payment-method-donut";
import { ProductBreakdown } from "@/components/panel/product-breakdown";
import { RealtimeSales } from "@/components/panel/realtime-sales";
import { RegionBreakdown } from "@/components/panel/region-breakdown";
import { RevenueChart } from "@/components/panel/revenue-chart";
import {
  HourSalesChart,
  WeekdaySalesChart,
} from "@/components/panel/sales-timing-charts";
import { Card } from "@/components/ui/card";
import { getActiveArea } from "@/lib/areas";
import { getRoasSegments } from "@/lib/attribution";
import {
  formatCurrency,
  formatNumber,
  formatPercent,
  formatRoas,
} from "@/lib/format";
import { getAreaInsights } from "@/lib/meta/client";
import {
  EMPTY_METRICS,
  getPurchaseMetrics,
  mergeDailySpend,
} from "@/lib/metrics";
import { accountAdIds, getFilterOptions, resolvePagePeriod } from "@/lib/dashboard-filters";
import { hasSaleOnlyFilter, parseDashFilters, saleMatcher } from "@/lib/dashboard-filters-model";
import { onboardingInProgress, shouldStartOnboarding } from "@/lib/onboarding";
import { DEFAULT_SETTINGS, getSettings } from "@/lib/settings";

import { DashboardFilters } from "./filters";

export const metadata: Metadata = { title: "Dashboard" };

/** Next.js 16: searchParams é assíncrono. */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const filters = parseDashFilters(params);

  const activeArea = await getActiveArea();
  const period = await resolvePagePeriod(activeArea?.id ?? null, params);
  const settings = activeArea ? await getSettings(activeArea.id) : null;
  const currency = settings?.currency ?? DEFAULT_SETTINGS.currency;
  const taxRate = settings?.tax_rate ?? DEFAULT_SETTINGS.tax_rate;
  const gatewayFeePct =
    settings?.gateway_fee_pct ?? DEFAULT_SETTINGS.gateway_fee_pct;
  const gatewayFeeFixed =
    settings?.gateway_fee_fixed ?? DEFAULT_SETTINGS.gateway_fee_fixed;

  if (!activeArea) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">
          Crie uma área no seletor do topo da sidebar para ver o dashboard.
        </p>
      </Card>
    );
  }

  // Área nova (sem Meta e sem checkout): começa pelos Primeiros passos.
  if (await shouldStartOnboarding(activeArea.id)) redirect("/primeiros-passos");
  const onboarding = await onboardingInProgress(activeArea.id);

  // Dados próprios (Last Click) + mídia e funil (pixel) da Meta, em paralelo.
  // weekday/hour (timing de vendas) já vêm de dentro de getPurchaseMetrics —
  // antes era uma segunda query idêntica a essa mesma tabela/período.
  // Conta de anúncio: gasto só dela e vendas dos anúncios dela.
  const [accountAds, filterOptions] = await Promise.all([
    filters.account ? accountAdIds(activeArea.id, filters.account, period.from, period.to) : null,
    getFilterOptions(activeArea.id),
  ]);
  const matches = saleMatcher(filters, accountAds);
  const [metrics, meta, roasSegments] = await Promise.all([
    getPurchaseMetrics(activeArea.id, period.from, period.to, matches),
    getAreaInsights(activeArea.id, period.from, period.to, filters.account ?? undefined),
    getRoasSegments(activeArea.id, period.from, period.to, matches),
  ]);

  const cartRecovery = {
    count: roasSegments.recoveryCount,
    revenue: roasSegments.recoveryRevenue,
  };

  const safeMetrics = metrics ?? EMPTY_METRICS;

  const revenue = safeMetrics.revenue;
  const adSpend = meta.insights.spend;
  const sales = safeMetrics.sales;
  // Lucro = Faturamento − Gasto com Ads − Imposto sobre faturamento (alíquota
  // configurável) − taxa do gateway de pagamento (% + fixa por venda, ex.:
  // PayT). Conta em dólar não paga o imposto que a Meta retinha sobre contas
  // brasileiras — sem esse desconto aqui.
  const tax = revenue * (Number(taxRate) / 100);
  // Vendas em que a plataforma informou a taxa usam o valor REAL; as demais,
  // a estimativa configurada (% + fixa por venda).
  const estimatedFees =
    (revenue - safeMetrics.platformFeeRevenue) * (Number(gatewayFeePct) / 100) +
    Number(gatewayFeeFixed) * (sales - safeMetrics.platformFeeSales);
  const gatewayFees = safeMetrics.platformFees + estimatedFees;
  const profit = revenue - adSpend - tax - gatewayFees;

  const roas = adSpend > 0 ? revenue / adSpend : 0;
  const cpa = sales > 0 ? adSpend / sales : 0;
  const ticketMedio = sales > 0 ? revenue / sales : 0;

  // ROAS Front (produtos VD/Outro) vs ROAS Backend (Upsell + Downsell +
  // Recuperação de carrinho) — mutuamente exclusivos: uma venda
  // recuperada nunca conta como Front, mesmo sendo produto VD (decisão do
  // usuário, evita contar a mesma receita nos dois ROAS).
  const roasBackendRevenue =
    roasSegments.upsellRevenue +
    roasSegments.downsellRevenue +
    roasSegments.recoveryRevenue;
  const roasFront = adSpend > 0 ? roasSegments.frontRevenue / adSpend : 0;
  const roasBackend = adSpend > 0 ? roasBackendRevenue / adSpend : 0;

  const impressions = meta.insights.impressions;
  const clicks = meta.insights.clicks;
  const cpm = impressions > 0 ? (adSpend / impressions) * 1000 : 0;
  const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
  const cpc = clicks > 0 ? adSpend / clicks : 0;
  // Views/checkouts vêm do pixel/CAPI da própria Meta — funciona sem o
  // snippet de captura própria (que é opcional).
  const cpv =
    meta.insights.landingPageView > 0
      ? adSpend / meta.insights.landingPageView
      : 0;
  const cpi =
    meta.insights.initiateCheckout > 0
      ? adSpend / meta.insights.initiateCheckout
      : 0;

  const daily = mergeDailySpend(safeMetrics.daily, meta.dailySpend);
  // Séries diárias para as sparklines dos cards — cada métrica na sua
  // própria escala, em vez de forçar Vendas/ROAS/CPA num único gráfico.
  const salesSeries = daily.map((d) => d.sales);
  const roasSeries = daily.map((d) => (d.spend > 0 ? d.revenue / d.spend : 0));
  const cpaSeries = daily.map((d) => (d.sales > 0 ? d.spend / d.sales : 0));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">Visão geral</h2>
        <p className="font-mono text-xs text-muted-foreground">
          {period.label} · {period.from.toLocaleDateString("pt-BR")} –{" "}
          {period.to.toLocaleDateString("pt-BR")}
        </p>
      </div>

      {onboarding ? (
        <Link
          href="/primeiros-passos"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[hsl(var(--accent-amber)/0.45)] bg-[hsl(var(--accent-amber)/0.06)] px-4 py-3 text-sm hover:bg-[hsl(var(--accent-amber)/0.1)]"
        >
          <span>Sua configuração ainda não terminou. Os guardiões estão te esperando.</span>
          <span className="font-semibold text-[hsl(var(--accent-amber))]">Continuar os Primeiros passos →</span>
        </Link>
      ) : null}

      <DashboardFilters options={filterOptions} renderedAt={new Date().toISOString()} />

      {hasSaleOnlyFilter(filters) ? (
        <p className="text-xs text-muted-foreground">
          Fonte, plataforma, produto, campanha, status e método filtram só as vendas. O gasto da Meta continua o da conta
          inteira, então ROAS e CPA ficam aproximados.
        </p>
      ) : null}

      {!meta.configured ? (
        <Card className="flex items-start gap-3 p-4">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber" />
          <p className="text-sm text-muted-foreground">
            Nenhuma conta de anúncio da Meta conectada nesta área — gasto, ROAS
            e CPA ficam zerados. Conecte em <strong>Integrações</strong>.
          </p>
        </Card>
      ) : null}

      {meta.errors.length > 0 ? (
        <Card className="flex items-start gap-3 p-4">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="min-w-0 text-sm">
            <p className="font-medium">Falha ao ler insights da Meta</p>
            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
              {meta.errors.map((err) => (
                <li key={err} className="truncate font-mono">
                  {err}
                </li>
              ))}
            </ul>
          </div>
        </Card>
      ) : null}

      {/* Grade de KPIs: 3 colunas × 2 linhas (empilha no mobile) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <KpiCard
          label="Faturamento Bruto"
          value={formatCurrency(revenue, currency)}
        />
        <KpiCard
          label="Gasto com Ads"
          value={formatCurrency(adSpend, currency)}
          sub={
            meta.fx
              ? `US$ ${meta.fx.usdSpend.toFixed(2)} · câmbio R$ ${meta.fx.rate.toFixed(4)}`
              : undefined
          }
        />
        <KpiCard
          label="Lucro"
          value={formatCurrency(profit, currency)}
          accent={profit < 0 ? "destructive" : "primary"}
          sub={`Ads ${formatCurrency(adSpend, currency)} · Imposto ${formatNumber(Number(taxRate))}% (${formatCurrency(tax, currency)}) · Gateway ${formatCurrency(gatewayFees, currency)}`}
        />
        <KpiCard
          label="Margem de Lucro"
          value={revenue > 0 ? formatPercent((profit / revenue) * 100, 1) : "—"}
          accent={profit < 0 ? "destructive" : "primary"}
          sensitive={false}
          sub="Lucro / Faturamento Bruto"
        />
        <KpiCard
          label="Vendas Aprovadas"
          value={formatNumber(sales)}
          sensitive={false}
          series={salesSeries}
        />
        <KpiCard
          label="ROAS"
          value={formatRoas(roas)}
          accent={roas > 0 && roas < 1 ? "destructive" : "primary"}
          series={roasSeries}
        />
        <KpiCard
          label="ROAS Front"
          value={formatRoas(roasFront)}
          accent={roasFront > 0 && roasFront < 1 ? "destructive" : "primary"}
          sensitive={false}
          sub={`${formatCurrency(roasSegments.frontRevenue, currency)} (${formatNumber(roasSegments.frontCount)})`}
        />
        <KpiCard
          label="ROAS Backend"
          value={formatRoas(roasBackend)}
          accent={
            roasBackend > 0 && roasBackend < 1 ? "destructive" : "primary"
          }
          sensitive={false}
          sub={`${formatCurrency(roasBackendRevenue, currency)} (Upsell+Downsell+Recuperação)`}
        />
        <KpiCard
          label="CPA"
          value={formatCurrency(cpa, currency)}
          series={cpaSeries}
        />
      </div>

      {/* Funil de fluxo: cliques no anúncio → visita → checkout → compra */}
      <Card>
        <div className="flex items-center gap-2 border-b border-border p-4">
          <Filter className="size-4 text-muted-foreground" />
          <span className="micro-label">Funil de Fluxo</span>
        </div>
        <FunnelFlow
          clicks={clicks}
          views={meta.insights.landingPageView}
          checkouts={meta.insights.initiateCheckout}
          // Upsell e downsell são comprados depois do checkout principal (sem
          // passar pelo "Checkout Iniciado"): fora daqui, a etapa Compra ficava
          // maior que a anterior.
          purchases={Math.max(0, sales - safeMetrics.upsellCount - safeMetrics.downsellCount)}
          purchasesNote={
            safeMetrics.upsellCount + safeMetrics.downsellCount > 0 ? "Sem upsell e downsell" : undefined
          }
        />
      </Card>

      {/* Receita: recorte adicional sobre as vendas do período */}
      <div className="space-y-2">
        <span className="micro-label">Receita</span>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <KpiCard
            label="Ticket Médio"
            value={formatCurrency(ticketMedio, currency)}
          />
          <KpiCard
            label="Vendas Totais"
            value={formatNumber(sales)}
            sensitive={false}
          />
          <KpiCard
            label="Vendas Únicas"
            value={formatNumber(safeMetrics.uniqueSales)}
            sensitive={false}
            sub="Clientes distintos, por e-mail"
          />
          <KpiCard
            label="Conversão Funil"
            value={
              meta.insights.landingPageView > 0
                ? formatPercent(
                    (safeMetrics.uniqueSales / meta.insights.landingPageView) *
                      100,
                    2,
                  )
                : "—"
            }
            accent="emerald"
            sensitive={false}
            sub="Vendas únicas / Page View"
          />
          <KpiCard
            label="Taxa Checkout"
            value={formatCurrency(safeMetrics.platformFees, currency)}
            accent="destructive"
            sub={
              safeMetrics.platformFeeSales === sales
                ? `Cobrada pela plataforma em ${formatNumber(sales)} venda${sales === 1 ? "" : "s"}`
                : `Informada em ${formatNumber(safeMetrics.platformFeeSales)} de ${formatNumber(sales)} vendas`
            }
          />
          <KpiCard
            label="Reembolsos"
            value={formatCurrency(safeMetrics.refundedValue, currency)}
            accent="destructive"
            sub={`${formatNumber(safeMetrics.refundedCount)} reembolso${safeMetrics.refundedCount === 1 ? "" : "s"}`}
          />
          <KpiCard
            label="Vendas Upsell"
            value={formatCurrency(safeMetrics.upsellRevenue, currency)}
            accent="emerald"
            sensitive={false}
            sub={`${formatNumber(safeMetrics.upsellCount)} venda${safeMetrics.upsellCount === 1 ? "" : "s"}`}
          />
          <KpiCard
            label="Vendas Downsell"
            value={formatCurrency(safeMetrics.downsellRevenue, currency)}
            accent="purple"
            sensitive={false}
            sub={`${formatNumber(safeMetrics.downsellCount)} venda${safeMetrics.downsellCount === 1 ? "" : "s"}`}
          />
          <KpiCard
            label="Aguardando Pagamento"
            value={formatCurrency(safeMetrics.waitingPaymentValue, currency)}
            accent="purple"
            sensitive={false}
            sub={`${formatNumber(safeMetrics.waitingPaymentCount)} venda${safeMetrics.waitingPaymentCount === 1 ? "" : "s"}`}
          />
          <KpiCard
            label="Abandono de Checkout"
            value={formatCurrency(safeMetrics.abandonedValue, currency)}
            accent="destructive"
            sensitive={false}
            sub={`${formatNumber(safeMetrics.abandonedCount)} carrinho${safeMetrics.abandonedCount === 1 ? "" : "s"}`}
          />
          <KpiCard
            label="Recuperação de Carrinho"
            value={formatCurrency(cartRecovery.revenue, currency)}
            accent="emerald"
            sensitive={false}
            sub={`${formatNumber(cartRecovery.count)} venda${cartRecovery.count === 1 ? "" : "s"} recuperada${cartRecovery.count === 1 ? "" : "s"}`}
          />
        </div>
      </div>

      {/* Meta Ads: custo por resultado, além do gasto total já mostrado acima */}
      <div className="space-y-2">
        <span className="micro-label">Meta Ads · Custo & Tráfego</span>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <KpiCard
            label="CPM"
            value={formatCurrency(cpm, currency)}
            sub="Custo por mil impressões"
          />
          <KpiCard
            label="CTR"
            value={formatPercent(ctr)}
            sensitive={false}
          />
          <KpiCard
            label="CPC"
            value={formatCurrency(cpc, currency)}
          />
          <KpiCard
            label="CPV"
            value={formatCurrency(cpv, currency)}
            sub={
              meta.insights.landingPageView > 0
                ? "Custo por visita à landing page (pixel Meta)"
                : "Sem page view reportado pelo pixel da Meta no período"
            }
          />
          <KpiCard
            label="CPI"
            value={formatCurrency(cpi, currency)}
            sub={
              meta.insights.initiateCheckout > 0
                ? "Custo por checkout iniciado (pixel Meta)"
                : "Sem checkout iniciado reportado pelo pixel da Meta no período"
            }
          />
          <KpiCard
            label="Compras FB"
            value={formatNumber(meta.insights.metaPurchases)}
            sensitive={false}
            sub="Conversões reportadas pela própria Meta"
          />
        </div>
      </div>

      {/* Vendas por dia da semana e por horário (fuso de Brasília) */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card>
          <div className="flex items-center gap-2 border-b border-border p-4">
            <CalendarDays className="size-4 text-muted-foreground" />
            <span className="micro-label">Vendas por Dia da Semana</span>
          </div>
          <WeekdaySalesChart data={safeMetrics.weekday} />
        </Card>

        <Card>
          <div className="flex items-center gap-2 border-b border-border p-4">
            <Clock className="size-4 text-muted-foreground" />
            <span className="micro-label">Vendas por Horário</span>
          </div>
          <HourSalesChart data={safeMetrics.hour} />
        </Card>
      </div>

      {/* Vendas por produto, forma de pagamento e origem (pago vs orgânico) */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <Card>
          <div className="flex items-center gap-2 border-b border-border p-4">
            <Package className="size-4 text-muted-foreground" />
            <span className="micro-label">Vendas por Produto</span>
          </div>
          <ProductBreakdown
            products={safeMetrics.products}
            currency={currency}
          />
        </Card>

        <Card>
          <div className="flex items-center gap-2 border-b border-border p-4">
            <CreditCard className="size-4 text-muted-foreground" />
            <span className="micro-label">Vendas por Pagamento</span>
          </div>
          <PaymentMethodDonut methods={safeMetrics.paymentMethods} />
        </Card>

        <Card>
          <div className="flex items-center gap-2 border-b border-border p-4">
            <Share2 className="size-4 text-muted-foreground" />
            <span className="micro-label">Vendas por Origem</span>
          </div>
          <OriginDonut origin={safeMetrics.origin} />
        </Card>
      </div>

      {/* Gráfico + feed em tempo real */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <div className="flex items-center gap-2 border-b border-border p-4">
            <Activity className="size-4 text-muted-foreground" />
            <span className="micro-label">Faturamento vs Gasto</span>
          </div>
          <div className="sensitive">
            <RevenueChart data={daily} currency={currency} />
          </div>
        </Card>

        <Card>
          <div className="flex items-center gap-2 border-b border-border p-4">
            <Radio className="size-4 text-muted-foreground" />
            <span className="micro-label">Vendas em Tempo Real</span>
          </div>
          <RealtimeSales
            areaId={activeArea.id}
            currency={currency}
            initial={safeMetrics.recent}
          />
        </Card>

        <Card className="xl:col-span-3">
          <div className="flex items-center gap-2 border-b border-border p-4">
            <Globe2 className="size-4 text-muted-foreground" />
            <span className="micro-label">Vendas por Região</span>
          </div>
          <RegionBreakdown regions={safeMetrics.regions} currency={currency} />
        </Card>
      </div>
    </div>
  );
}
