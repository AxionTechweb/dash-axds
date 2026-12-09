/**
 * Relatórios (Gestor de Tráfego e Dono da Operação) — cálculos PUROS, sem
 * banco nem rede, para poderem ser testados isoladamente.
 *
 * Regras que valem para o arquivo inteiro:
 *  - Indicadores saem dos TOTAIS do período (ROAS do mês = receita do mês ÷
 *    investimento do mês), nunca da média de valores diários.
 *  - `null` = indisponível (denominador zero ou dado que não existe). A UI
 *    mostra "—" com a explicação; zero medido continua sendo 0.
 *  - Um pedido conta UMA vez (chave: transaction_id), mesmo que mais de uma
 *    plataforma de anúncio o reivindique. O que cada plataforma reporta fica só
 *    na visão de mídia.
 */

/* --------------------------------------------------------------- fórmulas */

export function ratio(numerator: number, denominator: number): number | null {
  return denominator > 0 && Number.isFinite(numerator) ? numerator / denominator : null;
}

/** CTR de link = cliques no link ÷ impressões × 100. */
export function ctr(linkClicks: number | null, impressions: number): number | null {
  if (linkClicks === null) return null;
  const r = ratio(linkClicks, impressions);
  return r === null ? null : r * 100;
}

/** CPC de link = investimento ÷ cliques no link. */
export function cpc(spend: number, linkClicks: number | null): number | null {
  return linkClicks === null ? null : ratio(spend, linkClicks);
}

/** CPM = investimento ÷ impressões × 1.000. */
export function cpm(spend: number, impressions: number): number | null {
  const r = ratio(spend, impressions);
  return r === null ? null : r * 1000;
}

/** CPA por compra = investimento ÷ compras atribuídas. */
export function cpa(spend: number, purchases: number): number | null {
  return ratio(spend, purchases);
}

/** ROAS = receita atribuída à mídia ÷ investimento em mídia. */
export function roas(revenue: number, spend: number): number | null {
  return ratio(revenue, spend);
}

/** Margem de lucro = lucro ÷ receita líquida × 100. */
export function margin(profit: number, netRevenue: number): number | null {
  const r = ratio(profit, netRevenue);
  return r === null ? null : r * 100;
}

/** Variação percentual frente ao período anterior (null sem base). */
export function delta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/* ----------------------------------------------------------------- vendas */

export type SaleRow = {
  transactionId: string;
  createdAt: string;
  valor: number;
  adId: string | null;
  utmSource: string | null;
  /** Taxa REAL informada pela plataforma; null = não veio no webhook. */
  taxa: number | null;
};

/** Um pedido por transaction_id — o primeiro visto vale. */
export function uniqueOrders(sales: SaleRow[]): SaleRow[] {
  const seen = new Set<string>();
  const out: SaleRow[] = [];
  for (const sale of sales) {
    if (seen.has(sale.transactionId)) continue;
    seen.add(sale.transactionId);
    out.push(sale);
  }
  return out;
}

/** "YYYY-MM-DD" no fuso de Brasília. */
export function brtDay(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
}

/* ------------------------------------------------------------- canais */

export const UNATTRIBUTED = "Sem atribuição";
export const META_ADS = "Meta Ads";

/**
 * Canal da venda pelo modelo já adotado no painel (Last Click por ad_id):
 *  - com ad_id                → Meta Ads (é a receita "atribuída à mídia");
 *  - sem ad_id, com utm_source → a origem declarada (não entra no ROAS);
 *  - sem nada                 → Sem atribuição.
 */
export function channelOf(sale: Pick<SaleRow, "adId" | "utmSource">): string {
  if (sale.adId) return META_ADS;
  const src = sale.utmSource?.trim().toLowerCase();
  if (!src) return UNATTRIBUTED;
  if (/^(fb|facebook|ig|instagram|meta|an|msg)$/.test(src)) return "Meta (sem ID de anúncio)";
  if (/^(google|gads|adwords|youtube|yt)$/.test(src)) return "Google";
  if (/^(email|e-mail|newsletter)$/.test(src)) return "E-mail";
  if (/^(whatsapp|wpp|wa|zap)$/.test(src)) return "WhatsApp";
  if (/^(tiktok|tt)$/.test(src)) return "TikTok";
  return src.charAt(0).toUpperCase() + src.slice(1);
}

export type ChannelRow = { channel: string; orders: number; revenue: number; share: number | null };

export function salesByChannel(sales: SaleRow[]): {
  rows: ChannelRow[];
  total: number;
  explained: number;
  explainedShare: number | null;
} {
  const orders = uniqueOrders(sales);
  const map = new Map<string, { orders: number; revenue: number }>();
  let total = 0;
  for (const sale of orders) {
    const ch = channelOf(sale);
    const e = map.get(ch) ?? { orders: 0, revenue: 0 };
    e.orders += 1;
    e.revenue += sale.valor;
    map.set(ch, e);
    total += sale.valor;
  }
  const rows = [...map.entries()]
    .map(([channel, e]) => ({ channel, ...e, revenue: round2(e.revenue), share: ratio(e.revenue, total) }))
    // "Sem atribuição" sempre por último, para não se confundir com um canal.
    .sort((a, b) =>
      a.channel === UNATTRIBUTED ? 1 : b.channel === UNATTRIBUTED ? -1 : b.revenue - a.revenue,
    );
  const unexplained = map.get(UNATTRIBUTED)?.revenue ?? 0;
  const explained = round2(total - unexplained);
  return { rows, total: round2(total), explained, explainedShare: ratio(explained, total) };
}

/* ------------------------------------------------------------ financeiro */

export type FeeConfig = {
  /** null = área sem configuração salva (sem informação). */
  taxRatePct: number | null;
  gatewayPct: number;
  gatewayFixed: number;
};

/** Taxa de checkout de UMA venda: a real, ou a estimativa configurada. */
export function saleFee(sale: Pick<SaleRow, "valor" | "taxa">, cfg: FeeConfig): {
  value: number;
  real: boolean;
} {
  if (sale.taxa !== null) return { value: sale.taxa, real: true };
  return { value: sale.valor * (cfg.gatewayPct / 100) + cfg.gatewayFixed, real: false };
}

export type OtherCostItem = { month: string; category: string; amount: number };

/** Custos operacionais por mês ("YYYY-MM"), rateados pelos dias do período. */
export type OtherCostsInput = {
  /** Linhas cadastradas (valor 0 = cadastrado como zero). */
  items: OtherCostItem[];
};

export type OtherCostsResult = {
  /** complete = todo mês do período tem cadastro (mesmo que zero). */
  status: "complete" | "partial" | "missing";
  amount: number;
  byCategory: { category: string; amount: number }[];
  missingMonths: string[];
};

function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Dias (BRT) de cada mês que o período cobre. */
export function monthsCovered(days: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const day of days) {
    const month = day.slice(0, 7);
    map.set(month, (map.get(month) ?? 0) + 1);
  }
  return map;
}

export function otherCostsFor(days: string[], input: OtherCostsInput): OtherCostsResult {
  const covered = monthsCovered(days);
  const byCategory = new Map<string, number>();
  const missingMonths: string[] = [];
  let amount = 0;
  for (const [month, count] of covered) {
    const rows = input.items.filter((i) => i.month === month);
    if (rows.length === 0) {
      missingMonths.push(month);
      continue;
    }
    const factor = count / daysInMonth(month);
    for (const row of rows) {
      const part = row.amount * factor;
      amount += part;
      byCategory.set(row.category, (byCategory.get(row.category) ?? 0) + part);
    }
  }
  const status =
    missingMonths.length === 0 ? "complete" : missingMonths.length === covered.size ? "missing" : "partial";
  return {
    status,
    amount: round2(amount),
    byCategory: [...byCategory.entries()].map(([category, v]) => ({ category, amount: round2(v) })),
    missingMonths,
  };
}

export type FinanceResult = {
  orders: number;
  grossRevenue: number;
  ticket: number | null;
  tax: number | null;
  fees: { real: number; estimated: number; realCount: number; estimatedCount: number; total: number };
  deductions: number;
  netRevenue: number;
  media: number | null;
  otherCosts: OtherCostsResult;
  /**
   * profit      → lucro da operação (todos os custos do período informados);
   * after_media → saldo após mídia (faltam custos: veja `missing`).
   */
  resultKind: "profit" | "after_media";
  result: number | null;
  margin: number | null;
  missing: string[];
};

/**
 * Do faturamento ao resultado:
 *   vendas aprovadas (pedidos únicos)
 * − deduções (imposto sobre o faturamento + taxas de checkout)
 * = receita líquida
 * − investimento em mídia
 * − demais custos (custos operacionais cadastrados, rateados no período)
 * = lucro da operação
 *
 * Sem custos operacionais cadastrados para algum mês do período, o resultado
 * vira "saldo após mídia" (receita líquida − mídia) e `missing` diz o que falta.
 */
export function computeFinance(args: {
  sales: SaleRow[];
  fees: FeeConfig;
  media: number | null;
  days: string[];
  otherCosts: OtherCostsInput;
}): FinanceResult {
  const orders = uniqueOrders(args.sales);
  const gross = orders.reduce((s, o) => s + o.valor, 0);
  const tax = args.fees.taxRatePct === null ? null : gross * (args.fees.taxRatePct / 100);

  const fees = { real: 0, estimated: 0, realCount: 0, estimatedCount: 0, total: 0 };
  for (const o of orders) {
    const f = saleFee(o, args.fees);
    if (f.real) {
      fees.real += f.value;
      fees.realCount += 1;
    } else {
      fees.estimated += f.value;
      fees.estimatedCount += 1;
    }
  }
  fees.real = round2(fees.real);
  fees.estimated = round2(fees.estimated);
  fees.total = round2(fees.real + fees.estimated);

  const deductions = round2((tax ?? 0) + fees.total);
  const net = round2(gross - deductions);
  const other = otherCostsFor(args.days, args.otherCosts);

  const missing: string[] = [];
  if (args.fees.taxRatePct === null) missing.push("Alíquota de imposto (Configurações)");
  if (args.media === null) missing.push("Investimento em mídia (conta de anúncio sem dados)");
  if (other.status !== "complete") {
    missing.push(
      `Custos operacionais de ${other.missingMonths.map(formatMonth).join(", ")} (Relatórios › Dono da Operação › Custos e metas)`,
    );
  }

  let resultKind: FinanceResult["resultKind"] = "profit";
  let result: number | null = null;
  if (args.media !== null) {
    if (other.status === "complete") {
      result = round2(net - args.media - other.amount);
    } else {
      resultKind = "after_media";
      result = round2(net - args.media);
    }
  } else {
    resultKind = "after_media";
  }

  return {
    orders: orders.length,
    grossRevenue: round2(gross),
    ticket: ratio(gross, orders.length),
    tax: tax === null ? null : round2(tax),
    fees,
    deductions,
    netRevenue: net,
    media: args.media === null ? null : round2(args.media),
    otherCosts: other,
    resultKind,
    result,
    margin: resultKind === "profit" && result !== null ? margin(result, net) : null,
    missing,
  };
}

export function formatMonth(month: string): string {
  const [y, m] = month.split("-");
  return `${m}/${y}`;
}

/* ------------------------------------------------------- desempenho de mídia */

export type AdInput = {
  adId: string;
  adName: string;
  adsetId: string | null;
  adsetName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  creativeId: string | null;
  thumbnailUrl: string | null;
  accountLabel: string;
  spend: number;
  impressions: number;
  /** null = a plataforma não devolveu cliques no link. */
  linkClicks: number | null;
  metaPurchases: number;
  metaRevenue: number;
};

export type Attributed = { purchases: number; revenue: number };

export type PerfLevel = "campaign" | "adset" | "ad" | "creative";

export type PerfRow = {
  key: string;
  level: PerfLevel;
  name: string;
  channel: string;
  campaignId: string | null;
  campaignName: string | null;
  adsetId: string | null;
  thumbnailUrl: string | null;
  /** Anúncios que compõem a linha (composição de um criativo). */
  ads: { adId: string; adName: string; campaignName: string | null; spend: number; purchases: number; revenue: number }[];
  spend: number;
  impressions: number;
  linkClicks: number | null;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  purchases: number;
  cpa: number | null;
  revenue: number;
  roas: number | null;
  metaPurchases: number;
  /** Criativo sem id confiável: fica sozinho, sem agrupar. */
  ungrouped?: boolean;
};

export const UNKNOWN_AD = "__nao_identificado__";

function keyFor(ad: AdInput, level: PerfLevel): { key: string; name: string; ungrouped?: boolean } {
  switch (level) {
    case "campaign":
      return { key: ad.campaignId ?? "—", name: ad.campaignName ?? ad.campaignId ?? "Campanha sem nome" };
    case "adset":
      return { key: ad.adsetId ?? "—", name: ad.adsetName ?? ad.adsetId ?? "Conjunto sem nome" };
    case "ad":
      return { key: ad.adId, name: ad.adName };
    case "creative":
      // Só agrupa por id de criativo — nome igual NÃO basta.
      return ad.creativeId
        ? { key: `c:${ad.creativeId}`, name: ad.adName }
        : { key: `a:${ad.adId}`, name: ad.adName, ungrouped: true };
  }
}

/**
 * Agrega os anúncios no nível pedido e junta a atribuição própria (Last Click
 * por ad_id). Vendas com ad_id que não está entre os anúncios das contas
 * conectadas viram a linha "Anúncio não identificado na Meta" — assim a soma
 * da tabela bate com a receita atribuída.
 */
export function aggregatePerformance(
  ads: AdInput[],
  attributed: Map<string, Attributed>,
  level: PerfLevel,
): PerfRow[] {
  const rows = new Map<string, PerfRow>();
  const known = new Set(ads.map((a) => a.adId));

  for (const ad of ads) {
    const { key, name, ungrouped } = keyFor(ad, level);
    const att = attributed.get(ad.adId) ?? { purchases: 0, revenue: 0 };
    const row =
      rows.get(key) ??
      ({
        key,
        level,
        name,
        channel: META_ADS,
        campaignId: ad.campaignId,
        campaignName: ad.campaignName,
        adsetId: ad.adsetId,
        thumbnailUrl: ad.thumbnailUrl,
        ads: [],
        spend: 0,
        impressions: 0,
        linkClicks: 0,
        ctr: null,
        cpc: null,
        cpm: null,
        purchases: 0,
        cpa: null,
        revenue: 0,
        roas: null,
        metaPurchases: 0,
        ungrouped,
      } as PerfRow);
    row.spend += ad.spend;
    row.impressions += ad.impressions;
    row.linkClicks = row.linkClicks === null || ad.linkClicks === null ? null : row.linkClicks + ad.linkClicks;
    row.purchases += att.purchases;
    row.revenue += att.revenue;
    row.metaPurchases += ad.metaPurchases;
    if (!row.thumbnailUrl && ad.thumbnailUrl) row.thumbnailUrl = ad.thumbnailUrl;
    // Linha que mistura campanhas (mesmo criativo em várias) não tem uma campanha só.
    if (row.campaignId !== ad.campaignId) {
      row.campaignId = null;
      row.campaignName = "Várias campanhas";
    }
    row.ads.push({
      adId: ad.adId,
      adName: ad.adName,
      campaignName: ad.campaignName,
      spend: ad.spend,
      purchases: att.purchases,
      revenue: att.revenue,
    });
    rows.set(key, row);
  }

  // Vendas atribuídas a anúncios fora das contas conectadas.
  let orphanPurchases = 0;
  let orphanRevenue = 0;
  for (const [adId, att] of attributed) {
    if (known.has(adId)) continue;
    orphanPurchases += att.purchases;
    orphanRevenue += att.revenue;
  }
  if (orphanPurchases > 0) {
    rows.set(UNKNOWN_AD, {
      key: UNKNOWN_AD,
      level,
      name: "Anúncio não identificado na Meta",
      channel: META_ADS,
      campaignId: null,
      campaignName: null,
      adsetId: null,
      thumbnailUrl: null,
      ads: [],
      spend: 0,
      impressions: 0,
      linkClicks: null,
      ctr: null,
      cpc: null,
      cpm: null,
      purchases: orphanPurchases,
      cpa: null,
      revenue: orphanRevenue,
      roas: null,
      metaPurchases: 0,
    });
  }

  for (const row of rows.values()) {
    row.spend = round2(row.spend);
    row.revenue = round2(row.revenue);
    row.ctr = ctr(row.linkClicks, row.impressions);
    row.cpc = cpc(row.spend, row.linkClicks);
    row.cpm = cpm(row.spend, row.impressions);
    row.cpa = cpa(row.spend, row.purchases);
    row.roas = roas(row.revenue, row.spend);
  }
  // Anúncio fora das contas conectadas: o investimento dele é desconhecido,
  // então CPA e ROAS não existem (não é "custo zero").
  const orphan = rows.get(UNKNOWN_AD);
  if (orphan) {
    orphan.cpa = null;
    orphan.roas = null;
    orphan.cpm = null;
  }
  return [...rows.values()];
}

/* ---------------------------------------------------------- pontos de atenção */

export type Attention = {
  kind: "spend_no_purchase" | "cpa_above_goal" | "cpa_observed" | "roas_drop" | "roas_below_goal";
  title: string;
  /** O dado que gerou o destaque. */
  evidence: string;
  campaignId: string | null;
  /** Classificado contra uma meta configurada? */
  judged: boolean;
};

export function attentionPoints(args: {
  current: PerfRow[];
  previous: PerfRow[];
  cpaGoal: number | null;
  roasGoal: number | null;
  fmtMoney: (n: number) => string;
  fmtRoas: (n: number) => string;
}): Attention[] {
  const { current, previous, cpaGoal, roasGoal, fmtMoney, fmtRoas } = args;
  const out: Attention[] = [];
  const real = current.filter((r) => r.key !== UNKNOWN_AD);

  for (const r of [...real].filter((r) => r.spend > 0 && r.purchases === 0).sort((a, b) => b.spend - a.spend).slice(0, 5)) {
    out.push({
      kind: "spend_no_purchase",
      title: `Gasto sem compra: ${r.name}`,
      evidence: `${fmtMoney(r.spend)} investidos e 0 compras atribuídas no período.`,
      campaignId: r.campaignId,
      judged: false,
    });
  }

  for (const r of real.filter((r) => r.cpa !== null)) {
    if (cpaGoal !== null && cpaGoal > 0) {
      if (r.cpa! > cpaGoal) {
        out.push({
          kind: "cpa_above_goal",
          title: `CPA acima da meta: ${r.name}`,
          evidence: `CPA ${fmtMoney(r.cpa!)} (${fmtMoney(r.spend)} ÷ ${r.purchases} compra${r.purchases === 1 ? "" : "s"}) vs meta ${fmtMoney(cpaGoal)}.`,
          campaignId: r.campaignId,
          judged: true,
        });
      }
    }
  }
  if (cpaGoal === null || cpaGoal <= 0) {
    const withCpa = real.filter((r) => r.cpa !== null).sort((a, b) => b.cpa! - a.cpa!);
    if (withCpa[0]) {
      const r = withCpa[0];
      out.push({
        kind: "cpa_observed",
        title: `Maior CPA observado: ${r.name}`,
        evidence: `CPA ${fmtMoney(r.cpa!)} (${fmtMoney(r.spend)} ÷ ${r.purchases}). Sem meta de CPA configurada — não classificado como bom ou ruim.`,
        campaignId: r.campaignId,
        judged: false,
      });
    }
  }

  const prevByKey = new Map(previous.map((p) => [p.key, p]));
  for (const r of real) {
    const p = prevByKey.get(r.key);
    if (!p || p.roas === null || p.roas === 0 || r.spend <= 0) continue;
    const now = r.roas ?? 0;
    const change = ((now - p.roas) / p.roas) * 100;
    if (change <= -30) {
      out.push({
        kind: "roas_drop",
        title: `Queda de ROAS: ${r.name}`,
        evidence: `ROAS ${fmtRoas(now)} agora vs ${fmtRoas(p.roas)} no período anterior (${Math.round(change)}%).`,
        campaignId: r.campaignId,
        judged: false,
      });
    }
  }

  if (roasGoal !== null && roasGoal > 0) {
    for (const r of real.filter((r) => r.roas !== null && r.roas < roasGoal && r.purchases > 0)) {
      out.push({
        kind: "roas_below_goal",
        title: `ROAS abaixo da meta: ${r.name}`,
        evidence: `ROAS ${fmtRoas(r.roas!)} vs meta ${fmtRoas(roasGoal)}.`,
        campaignId: r.campaignId,
        judged: true,
      });
    }
  }
  return out;
}

/* ---------------------------------------------------------- criativos vencedores */

export type WinnerCriterion = "contribution" | "revenue" | "purchases" | "roas" | "cpa";

export type WinnerRow = PerfRow & {
  /** Receita − mídia − custos atribuíveis (imposto + taxa de checkout das vendas da peça). */
  contribution: number | null;
  attributableCosts: number | null;
  lowData: boolean;
};

export function rankWinners(args: {
  rows: PerfRow[];
  /** Custos atribuíveis por anúncio (imposto + taxas das vendas dele); null = indisponível. */
  costsByAd: Map<string, number> | null;
  criterion: WinnerCriterion;
  minPurchases: number;
  minSpend: number;
}): { ranked: WinnerRow[]; others: WinnerRow[]; criterion: WinnerCriterion } {
  const { rows, costsByAd, minPurchases, minSpend } = args;
  const criterion: WinnerCriterion =
    args.criterion === "contribution" && !costsByAd ? "revenue" : args.criterion;

  const enriched: WinnerRow[] = rows
    .filter((r) => r.key !== UNKNOWN_AD)
    .map((r) => {
      const costs = costsByAd ? round2(r.ads.reduce((s, a) => s + (costsByAd.get(a.adId) ?? 0), 0)) : null;
      return {
        ...r,
        attributableCosts: costs,
        contribution: costs === null ? null : round2(r.revenue - r.spend - costs),
        lowData: r.purchases < Math.max(minPurchases, 2),
      };
    });

  const eligible = (r: WinnerRow) => r.purchases >= minPurchases && r.spend >= minSpend && r.purchases > 0;
  const value = (r: WinnerRow): number => {
    switch (criterion) {
      case "contribution":
        return r.contribution ?? -Infinity;
      case "revenue":
        return r.revenue;
      case "purchases":
        return r.purchases;
      case "roas":
        return r.roas ?? -Infinity;
      case "cpa":
        return r.cpa === null ? -Infinity : -r.cpa; // menor CPA primeiro
    }
  };
  const sorted = [...enriched].sort((a, b) => value(b) - value(a) || b.revenue - a.revenue);
  return {
    ranked: sorted.filter(eligible).slice(0, 5),
    others: sorted.filter((r) => !eligible(r)),
    criterion,
  };
}

/* ---------------------------------------------------------------- funil */

export type FunnelStep = { label: string; value: number; source: string; group: string };

/**
 * Conversão entre etapas SÓ quando as duas vêm da mesma fonte (mesmo `group`):
 * cliques/visitas/checkout do pixel da Meta não se dividem por vendas do
 * checkout próprio.
 */
export function funnelRates(steps: FunnelStep[]): (number | null)[] {
  return steps.map((step, i) => {
    if (i === 0) return null;
    const prev = steps[i - 1];
    if (prev.group !== step.group) return null;
    const r = ratio(step.value, prev.value);
    return r === null ? null : r * 100;
  });
}
