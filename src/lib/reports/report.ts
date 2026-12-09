import "server-only";

import { buildReport } from "./build";
import { aggregatePerformance, type FeeConfig } from "./calc";
import { loadReportData, resolveReportPeriod } from "./data";

/** Definição + origem de cada métrica (ícone de ajuda e cabeçalho do CSV). */
export const HELP: Record<string, string> = {
  spend: "Investimento em mídia: valor gasto nas contas de anúncio conectadas (Meta Ads), convertido para a moeda da operação. Fonte: Meta Ads.",
  purchases: "Compras atribuídas: pedidos aprovados no checkout que chegaram com o ID de um anúncio (último clique). Cada pedido conta uma vez. Fonte: webhook do checkout.",
  revenue: "Receita atribuída: soma dos pedidos aprovados com ID de anúncio no período. Fonte: webhook do checkout (não o valor que a Meta reporta).",
  cpa: "CPA por compra = investimento ÷ compras atribuídas, com os totais do período.",
  roas: "ROAS = receita atribuída à mídia ÷ investimento em mídia, com os totais do período (não é a média dos dias).",
  impressions: "Impressões entregues. Fonte: Meta Ads.",
  linkClicks: "Cliques no link (inline_link_clicks) — não inclui cliques em curtir, perfil etc. Fonte: Meta Ads.",
  ctr: "CTR de link = cliques no link ÷ impressões × 100.",
  cpc: "CPC de link = investimento ÷ cliques no link.",
  cpm: "CPM = investimento ÷ impressões × 1.000.",
  gross: "Receita bruta: soma dos pedidos APROVADOS no período, cada pedido uma vez (chave: código da transação). Reembolsos e chargebacks saem da conta porque mudam o status da própria venda. Fonte: webhook do checkout.",
  net: "Receita líquida = receita bruta − imposto sobre o faturamento (alíquota de Configurações) − taxas de checkout (a taxa real informada pela plataforma; sem ela, a estimativa de taxa do gateway de Configurações).",
  media: "Investimento em mídia no período. Fonte: Meta Ads.",
  profit: "Lucro da operação = receita líquida − investimento em mídia − custos operacionais cadastrados (rateados pelos dias do período).",
  afterMedia: "Saldo após mídia = receita líquida − investimento em mídia. Aparece no lugar do lucro quando falta cadastrar os custos operacionais de algum mês do período.",
  margin: "Margem de lucro = lucro da operação ÷ receita líquida × 100. Só existe quando todos os custos do período estão informados.",
  orders: "Pedidos aprovados no período, cada transação uma vez. Fonte: webhook do checkout.",
  ticket: "Ticket médio = receita bruta ÷ pedidos aprovados.",
  channels: "Canal pelo modelo de atribuição do painel (último clique): com ID de anúncio = Meta Ads; sem ID mas com utm_source = a origem declarada; sem nada = Sem atribuição.",
};

export async function getReport(
  areaId: string,
  params: { period?: string; from?: string; to?: string },
) {
  const period = resolveReportPeriod(params);
  const data = await loadReportData(areaId, period.from, period.to);
  const fees: FeeConfig = {
    taxRatePct: data.settings.taxRatePct,
    gatewayPct: data.settings.gatewayPct,
    gatewayFixed: data.settings.gatewayFixed,
  };
  const built = buildReport({
    days: data.current.days,
    prevDays: data.previous.days,
    sales: data.sales,
    prevSales: data.prevSales,
    fees,
    settingsConfigured: data.settings.configured,
    media: data.media,
    prevMedia: data.prevMedia,
    costs: data.costs,
  });
  // Anúncio sem gasto, impressão nem venda no período fica fora das tabelas
  // (a Meta devolve todos os anúncios da conta, até os parados há meses).
  data.media.ads = data.media.ads.filter((a) => a.spend > 0 || a.impressions > 0 || built.attributed.has(a.adId));
  data.prevMedia.ads = data.prevMedia.ads.filter(
    (a) => a.spend > 0 || a.impressions > 0 || built.prevAttributed.has(a.adId),
  );
  const campaigns = aggregatePerformance(data.media.ads, built.attributed, "campaign");
  const prevCampaigns = aggregatePerformance(data.prevMedia.ads, built.prevAttributed, "campaign");
  return { period, data, built, fees, campaigns, prevCampaigns };
}

export type Report = Awaited<ReturnType<typeof getReport>>;

/** Quais custos entram na contribuição de cada criativo. */
export function attributableCostsText(r: Report): string {
  const parts: string[] = [];
  if (r.fees.taxRatePct !== null) parts.push(`imposto de ${r.fees.taxRatePct}% sobre a receita da peça`);
  parts.push(
    r.fees.gatewayPct > 0 || r.fees.gatewayFixed > 0
      ? "taxa de checkout de cada venda (real quando a plataforma informa; senão a estimativa configurada)"
      : "taxa de checkout real das vendas que a informam",
  );
  return parts.join(" + ") + ". Custos operacionais fixos não são rateados por criativo";
}
