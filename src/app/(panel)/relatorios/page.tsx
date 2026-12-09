import { AlertTriangle, ArrowRight, Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { Card } from "@/components/ui/card";
import { getActiveArea } from "@/lib/areas";
import { formatCurrency, formatNumber, formatPercent, formatRoas } from "@/lib/format";
import { attentionPoints, delta, formatMonth, funnelRates, type PerfLevel } from "@/lib/reports/calc";
import { attributableCostsText, getReport, HELP } from "@/lib/reports/report";
import { cn } from "@/lib/utils";

import { MetricHelp, OwnerTrendChart, TrafficTrendChart } from "./charts";
import { CostsEditor } from "./costs-editor";
import { PerformanceTable, WinnersRanking } from "./tables";

export const metadata: Metadata = { title: "Relatórios" };
export const dynamic = "force-dynamic";

type Params = {
  view?: string;
  period?: string;
  from?: string;
  to?: string;
  compare?: string;
  level?: string;
  campaign?: string;
  focus?: string;
};

const BRT = "America/Sao_Paulo";
const fmtDateTime = (d: Date | string) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: BRT, dateStyle: "short", timeStyle: "short" }).format(new Date(d));
const fmtDate = (d: Date) => new Intl.DateTimeFormat("pt-BR", { timeZone: BRT, dateStyle: "short" }).format(d);

/** Mantém período/visão na URL ao trocar um parâmetro. */
function href(params: Params, next: Partial<Params>, hash = ""): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...params, ...next })) {
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  }
  return `/relatorios?${p.toString()}${hash}`;
}

function Delta({ current, previous, invert = false, show }: { current: number | null; previous: number | null; invert?: boolean; show: boolean }) {
  if (!show) return null;
  const d = delta(current, previous);
  if (d === null) return <p className="mt-1.5 text-xs text-muted-foreground">vs anterior: — (sem base de comparação)</p>;
  const good = invert ? d < 0 : d > 0;
  return (
    <p className={cn("mt-1.5 text-xs", d === 0 ? "text-muted-foreground" : good ? "text-emerald" : "text-destructive")}>
      vs anterior: {d > 0 ? "+" : ""}
      {formatNumber(d, 1)}%
    </p>
  );
}

function Stat({
  label,
  help,
  value,
  sub,
  current,
  previous,
  invert,
  compare,
  big,
  tone,
}: {
  label: string;
  help: string;
  value: string;
  sub?: string;
  current: number | null;
  previous: number | null;
  invert?: boolean;
  compare: boolean;
  big?: boolean;
  tone?: "destructive" | "primary";
}) {
  return (
    <div className="glass p-5">
      <p className="micro-label mb-3 flex items-center gap-1.5">
        {label} <MetricHelp text={help} />
      </p>
      <p
        className={cn(
          "stat-value sensitive",
          big ? "text-4xl" : "text-2xl",
          tone === "destructive" && "text-destructive",
          tone === "primary" && "text-primary",
        )}
      >
        {value}
      </p>
      {sub ? <p className="mt-1.5 text-xs text-muted-foreground">{sub}</p> : null}
      <Delta current={current} previous={previous} invert={invert} show={compare} />
    </div>
  );
}

export default async function RelatoriosPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const view = params.view === "dono" ? "dono" : "gestor";
  const compare = params.compare !== "0";

  const area = await getActiveArea();
  if (!area) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">Crie uma área para ver os relatórios.</p>
      </Card>
    );
  }

  const r = await getReport(area.id, params);
  const { data, built } = r;
  const cur = data.settings.currency;
  const money = (v: number) => formatCurrency(v, cur);
  const moneyOr = (v: number | null, why: string) => (v === null ? `— ${why}` : money(v));
  const exportParams = new URLSearchParams();
  for (const k of ["period", "from", "to"] as const) if (params[k]) exportParams.set(k, params[k]!);
  exportParams.set("view", view);

  return (
    <div className="space-y-5">
      {/* Cabeçalho comum */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="display-title text-2xl">Relatórios</h2>
          <p className="font-mono text-xs text-muted-foreground">
            {r.period.label} · {fmtDate(data.current.from)} – {fmtDate(data.current.to)} (horário de Brasília)
            {compare ? ` · comparando com ${fmtDate(data.previous.from)} – ${fmtDate(data.previous.to)}` : ""}
          </p>
          <p className="font-mono text-[0.7rem] text-muted-foreground">
            Atualizado em {fmtDateTime(data.generatedAt)} · última venda aprovada:{" "}
            {data.lastSaleAt ? fmtDateTime(data.lastSaleAt) : "nenhuma no período"} · Meta Ads em cache de até 5 min · moeda {cur}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 rounded-full border border-border bg-[hsl(var(--foreground)/0.04)] p-1">
            {(
              [
                ["gestor", "Gestor de Tráfego"],
                ["dono", "Dono da Operação"],
              ] as const
            ).map(([k, label]) => (
              <Link
                key={k}
                href={href(params, { view: k, level: undefined, campaign: undefined, focus: undefined })}
                className={cn(
                  "rounded-full px-4 py-1.5 text-xs font-medium transition-all",
                  view === k
                    ? "bg-gradient-to-b from-[hsl(var(--gold-light))] to-[hsl(var(--gold))] font-semibold text-black"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </Link>
            ))}
          </div>
          <Link href={href(params, { compare: compare ? "0" : undefined })} className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground">
            {compare ? "Ocultar comparação" : "Comparar com período anterior"}
          </Link>
          <a href={`/api/relatorios/export?${exportParams}`} className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground">
            <Download className="size-3.5" /> Exportar CSV
          </a>
        </div>
      </div>

      {data.media.errors.length > 0 ? (
        <Card className="flex items-start gap-2 p-4 text-xs text-amber">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>Meta Ads: {data.media.errors.join(" · ")}</span>
        </Card>
      ) : null}

      {view === "gestor" ? gestorView() : donoView()}
    </div>
  );

  /* ================================================== GESTOR DE TRÁFEGO */
  function gestorView() {
    const t = built.traffic;
    const p = built.prevTraffic;
    const noSpend = "(sem conta de anúncio com dados)";
    const rates = funnelRates(built.funnel);
    const waRates = funnelRates(built.whatsapp);
    const attention = attentionPoints({
      current: r.campaigns,
      previous: r.prevCampaigns,
      cpaGoal: data.settings.cpaGoal,
      roasGoal: data.settings.roasGoal,
      fmtMoney: money,
      fmtRoas: formatRoas,
    });
    const level = (["campaign", "adset", "ad", "creative"].includes(params.level ?? "") ? params.level : "campaign") as PerfLevel;

    return (
      <>
        <section className="space-y-2">
          <p className="micro-label">Resumo do período</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Stat label="Investimento em mídia" help={HELP.spend} value={moneyOr(t.spend, noSpend)} current={t.spend} previous={p.spend} invert compare={compare} />
            <Stat label="Compras atribuídas" help={HELP.purchases} value={formatNumber(t.purchases)} current={t.purchases} previous={p.purchases} compare={compare} sub={`A Meta reporta ${formatNumber(data.media.metaPurchases)} (pixel)`} />
            <Stat label="Receita atribuída" help={HELP.revenue} value={money(t.revenue)} current={t.revenue} previous={p.revenue} compare={compare} />
            <Stat label="CPA por compra" help={HELP.cpa} value={t.cpa === null ? "—" : money(t.cpa)} sub={t.cpa === null ? (t.purchases === 0 ? "Sem compras atribuídas" : "Sem investimento") : undefined} current={t.cpa} previous={p.cpa} invert compare={compare} />
            <Stat label="ROAS" help={HELP.roas} value={t.roas === null ? "—" : formatRoas(t.roas)} sub={t.roas === null ? "Sem investimento no período" : undefined} current={t.roas} previous={p.roas} compare={compare} />
          </div>
        </section>

        <Card>
          <div className="border-b border-border p-4">
            <span className="micro-label">Evolução diária</span>
          </div>
          <div className="sensitive">
            <TrafficTrendChart data={built.trafficDaily} currency={cur} />
          </div>
        </Card>

        <div className="grid gap-3 lg:grid-cols-2">
          <Card>
            <div className="border-b border-border p-4">
              <span className="micro-label">Funil de conversão</span>
            </div>
            <div className="space-y-4 p-4 text-xs">
              {built.funnel.length === 0 && built.whatsapp.length === 0 ? (
                <p className="text-muted-foreground">
                  Nenhuma etapa medida no período. O funil usa cliques no link e os eventos do pixel/CAPI da Meta (visita à página,
                  início de checkout, compra) — confira se o pixel está enviando esses eventos.
                </p>
              ) : null}
              {[
                { title: "Site / checkout", steps: built.funnel, rates },
                { title: "WhatsApp e formulário instantâneo", steps: built.whatsapp, rates: waRates },
              ]
                .filter((f) => f.steps.length > 0)
                .map((f) => (
                  <div key={f.title}>
                    <p className="mb-2 text-muted-foreground">{f.title}</p>
                    <ol className="space-y-1.5">
                      {f.steps.map((s, i) => {
                        const max = f.steps[0].value || 1;
                        return (
                          <li key={s.label}>
                            <div className="flex items-baseline justify-between gap-3">
                              <span>
                                {s.label} <span className="text-muted-foreground">· {s.source}</span>
                              </span>
                              <span className="font-mono tabular">
                                {formatNumber(s.value)}
                                {i > 0 ? (
                                  <span className="ml-2 text-muted-foreground">
                                    {f.rates[i] === null ? "— (não comparável com a etapa anterior)" : `${formatPercent(f.rates[i]!, 1)} da etapa anterior`}
                                  </span>
                                ) : null}
                              </span>
                            </div>
                            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                              <div className="fill-neon h-full rounded-full" style={{ width: `${Math.max(2, (s.value / max) * 100)}%` }} />
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                ))}
              <p className="text-muted-foreground">
                Vendas no checkout com ID de anúncio: <strong className="text-foreground">{formatNumber(built.ownPurchases)}</strong>. Não
                dividimos essas vendas pelas etapas da Meta: são fontes diferentes (pixel × webhook do checkout).
              </p>
            </div>
          </Card>

          <Card>
            <div className="border-b border-border p-4">
              <span className="micro-label">Pontos de atenção</span>
            </div>
            <div className="p-4">
              {attention.length === 0 ? (
                <p className="text-xs text-muted-foreground">Nenhum caso verificável no período.</p>
              ) : (
                <ul className="space-y-2">
                  {attention.map((a, i) => (
                    <li key={i}>
                      <Link
                        href={href(params, { view: "gestor", level: "campaign", campaign: a.campaignId ?? undefined, focus: undefined }, "#desempenho")}
                        className="group block rounded-xl border border-border p-3 hover:border-[hsl(var(--primary)/0.4)]"
                        scroll={false}
                      >
                        <p className="flex items-center justify-between gap-2 text-sm font-medium">
                          {a.title}
                          <ArrowRight className="size-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
                        </p>
                        <p className="sensitive mt-0.5 text-xs text-muted-foreground">{a.evidence}</p>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-[0.7rem] text-muted-foreground">
                Metas: CPA {data.settings.cpaGoal ? money(data.settings.cpaGoal) : "não configurada"} · ROAS{" "}
                {data.settings.roasGoal ? formatRoas(data.settings.roasGoal) : "não configurada"} — edite em{" "}
                <Link href={href(params, { view: "dono" }, "#custos")} className="text-primary hover:underline">
                  Dono da Operação › Custos e metas
                </Link>
                . Queda de ROAS = 30% ou mais abaixo do período anterior.
              </p>
            </div>
          </Card>
        </div>

        <Card id="desempenho" className="scroll-mt-24">
          <div className="border-b border-border p-4">
            <span className="micro-label">Desempenho detalhado</span>
          </div>
          <PerformanceTable
            key={`${level}|${params.campaign ?? ""}|${params.focus ?? ""}`}
            ads={data.media.ads}
            attributed={[...built.attributed]}
            currency={cur}
            initialLevel={level}
            initialCampaign={params.campaign ?? null}
            initialFocus={params.focus ?? null}
            help={HELP}
          />
        </Card>
      </>
    );
  }

  /* ================================================== DONO DA OPERAÇÃO */
  function donoView() {
    const f = built.finance;
    const pf = built.prevFinance;
    const isProfit = f.resultKind === "profit";
    const resultLabel = isProfit ? "Lucro da operação" : "Saldo após mídia";
    const ch = built.channels;

    const lines: { label: string; value: number | null; note: string; strong?: boolean; sign?: string }[] = [
      { label: "Vendas aprovadas", value: f.grossRevenue, note: `${formatNumber(f.orders)} pedido(s), cada transação uma vez`, strong: true },
      {
        label: "Imposto sobre o faturamento",
        value: f.tax,
        sign: "−",
        note: f.tax === null ? "Sem informação: salve a alíquota em Configurações" : `${formatNumber(r.fees.taxRatePct ?? 0, 2)}% configurado (0% conta como cadastrado)`,
      },
      {
        label: "Taxas de checkout",
        value: f.fees.total,
        sign: "−",
        note: `${money(f.fees.real)} reais em ${f.fees.realCount} venda(s) + ${money(f.fees.estimated)} estimados em ${f.fees.estimatedCount} venda(s) (gateway ${formatNumber(r.fees.gatewayPct, 2)}% + ${money(r.fees.gatewayFixed)} por venda)`,
      },
      { label: "Receita líquida", value: f.netRevenue, note: "Vendas − deduções", strong: true, sign: "=" },
      { label: "Investimento em mídia", value: f.media, sign: "−", note: f.media === null ? "Sem informação: conecte a conta de anúncio" : "Meta Ads" },
      {
        label: "Demais custos",
        value: f.otherCosts.status === "missing" ? null : f.otherCosts.amount,
        sign: "−",
        note:
          f.otherCosts.status === "complete"
            ? f.otherCosts.byCategory.length
              ? f.otherCosts.byCategory.map((c) => `${c.category} ${money(c.amount)}`).join(" · ") + " (rateado pelos dias)"
              : "Cadastrados como zero"
            : `Sem informação para ${f.otherCosts.missingMonths.map(formatMonth).join(", ")}${f.otherCosts.status === "partial" ? ` (cadastrado nos demais: ${money(f.otherCosts.amount)}, fora do resultado)` : ""}`,
      },
      { label: resultLabel, value: f.result, note: isProfit ? HELP.profit : HELP.afterMedia, strong: true, sign: "=" },
    ];

    return (
      <>
        <section className="space-y-2">
          <p className="micro-label">Resumo financeiro</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat big label="Receita líquida" help={HELP.net} value={money(f.netRevenue)} current={f.netRevenue} previous={pf.netRevenue} compare={compare} />
            <Stat big label="Investimento em mídia" help={HELP.media} value={moneyOr(f.media, "")} sub={f.media === null ? "Sem conta de anúncio com dados" : undefined} current={f.media} previous={pf.media} invert compare={compare} />
            <Stat
              big
              label={resultLabel}
              help={isProfit ? HELP.profit : HELP.afterMedia}
              value={f.result === null ? "—" : money(f.result)}
              tone={f.result !== null && f.result < 0 ? "destructive" : "primary"}
              sub={isProfit ? "Receita líquida − mídia − demais custos" : "Faltam custos para calcular o lucro (veja abaixo)"}
              current={f.result}
              previous={pf.resultKind === f.resultKind ? pf.result : null}
              compare={compare}
            />
            <Stat
              big
              label="Margem de lucro"
              help={HELP.margin}
              value={f.margin === null ? "—" : formatPercent(f.margin, 1)}
              sub={f.margin === null ? (isProfit ? "Receita líquida zero" : "Indisponível sem os custos do período") : "Lucro ÷ receita líquida"}
              current={f.margin}
              previous={pf.margin}
              compare={compare}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat label="Receita bruta" help={HELP.gross} value={money(f.grossRevenue)} current={f.grossRevenue} previous={pf.grossRevenue} compare={compare} />
            <Stat label="Pedidos aprovados" help={HELP.orders} value={formatNumber(f.orders)} current={f.orders} previous={pf.orders} compare={compare} />
            <Stat label="Ticket médio" help={HELP.ticket} value={f.ticket === null ? "—" : money(f.ticket)} sub={f.ticket === null ? "Sem pedidos" : undefined} current={f.ticket} previous={pf.ticket} compare={compare} />
          </div>
        </section>

        <Card>
          <div className="border-b border-border p-4">
            <span className="micro-label">Composição do resultado</span>
          </div>
          <ul className="divide-y divide-border">
            {lines.map((l) => (
              <li key={l.label} className={cn("flex flex-wrap items-baseline justify-between gap-3 px-4 py-3", l.strong && "bg-[hsl(var(--foreground)/0.02)]")}>
                <span className={cn("text-sm", l.strong && "font-semibold")}>
                  <span className="mr-2 inline-block w-3 font-mono text-muted-foreground">{l.sign ?? ""}</span>
                  {l.label}
                  <span className="block pl-5 text-xs font-normal text-muted-foreground">{l.note}</span>
                </span>
                <span className={cn("sensitive font-mono tabular", l.strong ? "text-base" : "text-sm", l.value !== null && l.value < 0 && "text-destructive")}>
                  {l.value === null ? "— sem informação" : money(l.value)}
                </span>
              </li>
            ))}
          </ul>
          <div className="space-y-1 border-t border-border p-4 text-xs text-muted-foreground">
            <p>
              <strong className="text-foreground">Fórmula:</strong>{" "}
              {isProfit
                ? "Lucro = (vendas aprovadas − imposto − taxas de checkout) − investimento em mídia − demais custos. Margem = lucro ÷ receita líquida."
                : "Saldo após mídia = (vendas aprovadas − imposto − taxas de checkout) − investimento em mídia. O lucro só aparece quando todos os custos do período estão informados."}
            </p>
            <p>
              <strong className="text-foreground">Datas:</strong> cada venda entra no dia em que foi criada no checkout (horário de Brasília).
              Reembolso ou chargeback muda o status da própria venda, que sai do faturamento desse dia —{" "}
              {formatNumber(data.refunds.count)} no período ({money(data.refunds.value)}), já fora da conta.
            </p>
            {f.missing.length > 0 ? (
              <p className="text-amber">
                <strong>Faltando:</strong> {f.missing.join(" · ")}
              </p>
            ) : null}
          </div>
        </Card>

        <Card>
          <div className="border-b border-border p-4">
            <span className="micro-label">Evolução da operação</span>
          </div>
          <div className="sensitive">
            <OwnerTrendChart data={built.ownerDaily} currency={cur} resultLabel={resultLabel} />
          </div>
          {!isProfit ? (
            <p className="px-4 pb-3 text-xs text-muted-foreground">
              As barras mostram o <strong>saldo após mídia</strong>, não o lucro: faltam custos do período.
            </p>
          ) : null}
        </Card>

        <Card>
          <div className="border-b border-border p-4">
            <span className="micro-label">Criativos vencedores</span>
          </div>
          <WinnersRanking
            ads={data.media.ads}
            attributed={[...built.attributed]}
            costsByAd={built.costsByAd ? [...built.costsByAd] : null}
            currency={cur}
            costsDescription={attributableCostsText(r)}
          />
        </Card>

        <Card>
          <div className="flex items-center justify-between border-b border-border p-4">
            <span className="micro-label flex items-center gap-1.5">
              Vendas por origem <MetricHelp text={HELP.channels} />
            </span>
            <span className="text-xs text-muted-foreground">
              Tracking explicou{" "}
              <strong className="text-foreground">{ch.explainedShare === null ? "—" : formatPercent(ch.explainedShare * 100, 1)}</strong> da receita
            </span>
          </div>
          {ch.rows.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">Sem vendas aprovadas no período.</p>
          ) : (
            <ul className="divide-y divide-border">
              {ch.rows.map((c) => (
                <li key={c.channel} className="px-4 py-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className={cn("text-sm", c.channel === "Sem atribuição" && "text-muted-foreground")}>{c.channel}</span>
                    <span className="sensitive font-mono text-xs tabular">
                      {money(c.revenue)} · {formatNumber(c.orders)} pedido(s) · {c.share === null ? "—" : formatPercent(c.share * 100, 1)}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn("h-full rounded-full", c.channel === "Sem atribuição" ? "bg-muted-foreground/40" : "fill-neon")}
                      style={{ width: `${(c.share ?? 0) * 100}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
            Receita total da operação {money(ch.total)} · atribuída à mídia (Meta Ads, ROAS) {money(built.traffic.revenue)}. Se mais de uma
            plataforma reivindicar o mesmo pedido, ele conta uma vez aqui; o que cada plataforma reporta fica na visão do gestor.
          </p>
        </Card>

        <Card id="custos" className="scroll-mt-24">
          <div className="border-b border-border p-4">
            <span className="micro-label">Custos e metas</span>
          </div>
          <CostsEditor
            costs={data.costs}
            months={[...new Set(data.current.days.map((d) => d.slice(0, 7)))]}
            currency={cur}
            cpaGoal={data.settings.cpaGoal}
            roasGoal={data.settings.roasGoal}
            unavailable={data.costsUnavailable}
          />
        </Card>
      </>
    );
  }
}
