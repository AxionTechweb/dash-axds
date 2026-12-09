/**
 * Monta os números das duas visões a partir dos dados carregados. Puro (sem
 * banco), usado pela página e pela exportação — os dois mostram exatamente os
 * mesmos valores.
 */
import {
  brtDay,
  computeFinance,
  cpa,
  roas,
  saleFee,
  salesByChannel,
  uniqueOrders,
  type Attributed,
  type FeeConfig,
  type FinanceResult,
  type FunnelStep,
  type OtherCostItem,
  type SaleRow,
} from "./calc";

export type BuildInput = {
  days: string[];
  prevDays: string[];
  sales: SaleRow[];
  prevSales: SaleRow[];
  fees: FeeConfig;
  /** Linha de configurações existe? (custos atribuíveis confiáveis) */
  settingsConfigured: boolean;
  media: {
    spend: number | null;
    impressions: number;
    linkClicks: number | null;
    landingPageView: number;
    initiateCheckout: number;
    metaPurchases: number;
    conversations: number | null;
    formLeads: number | null;
    dailySpend: Record<string, number>;
  };
  prevMedia: { spend: number | null; dailySpend: Record<string, number> };
  costs: OtherCostItem[];
};

/** Atribuição própria (Last Click por ad_id), um pedido uma vez. */
export function attributedByAd(sales: SaleRow[]): Map<string, Attributed> {
  const map = new Map<string, Attributed>();
  for (const sale of uniqueOrders(sales)) {
    if (!sale.adId) continue;
    const e = map.get(sale.adId) ?? { purchases: 0, revenue: 0 };
    e.purchases += 1;
    e.revenue += sale.valor;
    map.set(sale.adId, e);
  }
  return map;
}

export type TrafficSummary = {
  spend: number | null;
  purchases: number;
  revenue: number;
  cpa: number | null;
  roas: number | null;
};

function trafficSummary(sales: SaleRow[], spend: number | null): TrafficSummary {
  let purchases = 0;
  let revenue = 0;
  for (const s of uniqueOrders(sales)) {
    if (!s.adId) continue;
    purchases += 1;
    revenue += s.valor;
  }
  revenue = Math.round(revenue * 100) / 100;
  return {
    spend,
    purchases,
    revenue,
    cpa: spend === null ? null : cpa(spend, purchases),
    roas: spend === null ? null : roas(revenue, spend),
  };
}

export type TrafficDay = {
  day: string;
  spend: number | null;
  purchases: number;
  revenue: number;
  cpa: number | null;
  roas: number | null;
};

export type OwnerDay = {
  day: string;
  net: number;
  media: number | null;
  /** Lucro (custos completos) ou saldo após mídia — ver `resultKind`. */
  result: number | null;
};

export function buildReport(input: BuildInput) {
  const attributed = attributedByAd(input.sales);
  const prevAttributed = attributedByAd(input.prevSales);

  const traffic = trafficSummary(input.sales, input.media.spend);
  const prevTraffic = trafficSummary(input.prevSales, input.prevMedia.spend);

  // Vendas por dia (BRT).
  const orders = uniqueOrders(input.sales);
  const byDay = new Map<string, SaleRow[]>();
  for (const s of orders) {
    const day = brtDay(s.createdAt);
    byDay.set(day, [...(byDay.get(day) ?? []), s]);
  }

  const trafficDaily: TrafficDay[] = input.days.map((day) => {
    const daySales = (byDay.get(day) ?? []).filter((s) => s.adId);
    const revenue = Math.round(daySales.reduce((a, s) => a + s.valor, 0) * 100) / 100;
    const spend = input.media.spend === null ? null : Math.round((input.media.dailySpend[day] ?? 0) * 100) / 100;
    return {
      day,
      spend,
      purchases: daySales.length,
      revenue,
      cpa: spend === null ? null : cpa(spend, daySales.length),
      roas: spend === null ? null : roas(revenue, spend),
    };
  });

  const finance: FinanceResult = computeFinance({
    sales: input.sales,
    fees: input.fees,
    media: input.media.spend,
    days: input.days,
    otherCosts: { items: input.costs },
  });
  const prevFinance: FinanceResult = computeFinance({
    sales: input.prevSales,
    fees: input.fees,
    media: input.prevMedia.spend,
    days: input.prevDays,
    otherCosts: { items: input.costs },
  });

  // Diário do dono: mesma conta do total, dia a dia.
  const monthDays = (m: string) => {
    const [y, mo] = m.split("-").map(Number);
    return new Date(Date.UTC(y, mo, 0)).getUTCDate();
  };
  const ownerDaily: OwnerDay[] = input.days.map((day) => {
    const daySales = byDay.get(day) ?? [];
    const f = computeFinance({
      sales: daySales,
      fees: input.fees,
      media: input.media.spend === null ? null : input.media.dailySpend[day] ?? 0,
      days: [day],
      otherCosts: { items: input.costs },
    });
    let result: number | null = null;
    if (f.media !== null) {
      if (finance.resultKind === "profit") {
        const month = day.slice(0, 7);
        const monthCost = input.costs.filter((c) => c.month === month).reduce((a, c) => a + c.amount, 0);
        result = Math.round((f.netRevenue - f.media - monthCost / monthDays(month)) * 100) / 100;
      } else {
        result = Math.round((f.netRevenue - f.media) * 100) / 100;
      }
    }
    return { day, net: f.netRevenue, media: f.media, result };
  });

  // Custos atribuíveis por anúncio: imposto + taxa de checkout das vendas dele.
  const costsByAd = input.settingsConfigured ? new Map<string, number>() : null;
  if (costsByAd) {
    for (const s of orders) {
      if (!s.adId) continue;
      const tax = input.fees.taxRatePct === null ? 0 : s.valor * (input.fees.taxRatePct / 100);
      const fee = saleFee(s, input.fees).value;
      costsByAd.set(s.adId, (costsByAd.get(s.adId) ?? 0) + tax + fee);
    }
  }

  // Funil: etapas que a operação realmente mede. Etapas da Meta (pixel) só se
  // comparam entre si; compras do checkout ficam no grupo próprio.
  const m = input.media;
  const funnel: FunnelStep[] = [];
  if (m.linkClicks !== null && m.linkClicks > 0)
    funnel.push({ label: "Clique no link", value: m.linkClicks, source: "Meta Ads (inline_link_clicks)", group: "meta" });
  if (m.landingPageView > 0)
    funnel.push({ label: "Visita à página", value: m.landingPageView, source: "Pixel/CAPI da Meta (landing_page_view)", group: "meta" });
  if (m.initiateCheckout > 0)
    funnel.push({ label: "Início de checkout", value: m.initiateCheckout, source: "Pixel/CAPI da Meta (initiate_checkout)", group: "meta" });
  if (m.metaPurchases > 0)
    funnel.push({ label: "Compra (Meta)", value: m.metaPurchases, source: "Pixel/CAPI da Meta (purchase)", group: "meta" });
  const whatsapp: FunnelStep[] = [];
  if (m.linkClicks !== null && m.linkClicks > 0 && m.conversations !== null && m.conversations > 0)
    whatsapp.push({ label: "Clique no link", value: m.linkClicks, source: "Meta Ads", group: "meta" });
  if (m.conversations !== null && m.conversations > 0)
    whatsapp.push({ label: "Conversa iniciada", value: m.conversations, source: "Meta Ads (messaging_conversation_started_7d)", group: "meta" });
  // Lead de formulário é outro destino (não vem depois da conversa): grupo
  // próprio, sem taxa contra a etapa anterior.
  if (m.formLeads !== null && m.formLeads > 0)
    whatsapp.push({ label: "Lead (formulário instantâneo)", value: m.formLeads, source: "Meta Ads (Lead Ads)", group: "form" });

  return {
    attributed,
    prevAttributed,
    traffic,
    prevTraffic,
    trafficDaily,
    finance,
    prevFinance,
    ownerDaily,
    channels: salesByChannel(input.sales),
    costsByAd,
    funnel,
    whatsapp,
    ownPurchases: traffic.purchases,
  };
}

export type BuiltReport = ReturnType<typeof buildReport>;
