import "server-only";

import { aggregatePerformance, formatMonth } from "./calc";
import { HELP, type Report } from "./report";

/** CSV com ";" e vírgula decimal (abre direto no Excel em pt-BR). */
function cell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return "—";
    return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(".", ",");
  }
  return /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
const line = (...cells: (string | number | null | undefined)[]) => cells.map(cell).join(";");

function header(r: Report, title: string): string[] {
  const fmt = (d: Date) =>
    new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(d);
  return [
    line(title),
    line("Período", `${fmt(r.data.current.from)} a ${fmt(r.data.current.to)} (horário de Brasília)`),
    line("Período anterior", `${fmt(r.data.previous.from)} a ${fmt(r.data.previous.to)}`),
    line("Moeda", r.data.settings.currency),
    line("Gerado em", fmt(new Date(r.data.generatedAt))),
    "",
  ];
}

export function gestorCsv(r: Report): string {
  const t = r.built.traffic;
  const p = r.built.prevTraffic;
  const rows = [
    ...header(r, "Relatório do Gestor de Tráfego"),
    line("Resumo", "Atual", "Anterior", "Definição"),
    line("Investimento em mídia", t.spend, p.spend, HELP.spend),
    line("Compras atribuídas", t.purchases, p.purchases, HELP.purchases),
    line("Receita atribuída", t.revenue, p.revenue, HELP.revenue),
    line("CPA por compra", t.cpa, p.cpa, HELP.cpa),
    line("ROAS", t.roas, p.roas, HELP.roas),
    "",
    line("Dia", "Investimento", "Compras", "Receita atribuída", "CPA", "ROAS"),
    ...r.built.trafficDaily.map((d) => line(d.day, d.spend, d.purchases, d.revenue, d.cpa, d.roas)),
    "",
    line("Nível", "Nome", "Campanha", "Investimento", "Impressões", "Cliques no link", "CTR link %", "CPC link", "CPM", "Compras", "CPA", "Receita atribuída", "ROAS"),
  ];
  for (const level of ["campaign", "adset", "ad", "creative"] as const) {
    for (const x of aggregatePerformance(r.data.media.ads, r.built.attributed, level)) {
      rows.push(
        line(level, x.name, x.campaignName, x.spend, x.impressions, x.linkClicks, x.ctr, x.cpc, x.cpm, x.purchases, x.cpa, x.revenue, x.roas),
      );
    }
  }
  return rows.join("\r\n");
}

export function donoCsv(r: Report): string {
  const f = r.built.finance;
  const pf = r.built.prevFinance;
  const resultLabel = f.resultKind === "profit" ? "Lucro da operação" : "Saldo após mídia (custos incompletos)";
  const rows = [
    ...header(r, "Relatório do Dono da Operação"),
    line("Composição", "Atual", "Anterior", "Observação"),
    line("Vendas aprovadas (receita bruta)", f.grossRevenue, pf.grossRevenue, HELP.gross),
    line("(−) Imposto", f.tax, pf.tax, f.tax === null ? "Sem alíquota configurada" : `${r.fees.taxRatePct}%`),
    line("(−) Taxas de checkout (reais)", f.fees.real, pf.fees.real, `${f.fees.realCount} venda(s) com taxa informada pela plataforma`),
    line("(−) Taxas de checkout (estimadas)", f.fees.estimated, pf.fees.estimated, `${f.fees.estimatedCount} venda(s) pela taxa de gateway configurada`),
    line("(=) Receita líquida", f.netRevenue, pf.netRevenue, HELP.net),
    line("(−) Investimento em mídia", f.media, pf.media, HELP.media),
    line(
      "(−) Demais custos",
      f.otherCosts.status === "missing" ? null : f.otherCosts.amount,
      pf.otherCosts.status === "missing" ? null : pf.otherCosts.amount,
      f.otherCosts.status === "complete"
        ? "Custos operacionais cadastrados, rateados pelos dias"
        : `Sem informação para ${f.otherCosts.missingMonths.map(formatMonth).join(", ")}`,
    ),
    line(`(=) ${resultLabel}`, f.result, pf.result, f.resultKind === "profit" ? HELP.profit : HELP.afterMedia),
    line("Margem de lucro %", f.margin, pf.margin, f.margin === null ? "Indisponível: faltam custos" : HELP.margin),
    line("Pedidos aprovados", f.orders, pf.orders, HELP.orders),
    line("Ticket médio", f.ticket, pf.ticket, HELP.ticket),
    "",
    line("Faltando para o cálculo completo"),
    ...(f.missing.length ? f.missing.map((m) => line(m)) : [line("Nada — todos os custos do período estão informados")]),
    "",
    line("Dia", "Receita líquida", "Investimento em mídia", resultLabel),
    ...r.built.ownerDaily.map((d) => line(d.day, d.net, d.media, d.result)),
    "",
    line("Canal", "Pedidos", "Receita", "Participação %"),
    ...r.built.channels.rows.map((c) => line(c.channel, c.orders, c.revenue, c.share === null ? null : c.share * 100)),
    line("Receita explicada pelo tracking %", null, null, r.built.channels.explainedShare === null ? null : r.built.channels.explainedShare * 100),
  ];
  return rows.join("\r\n");
}
