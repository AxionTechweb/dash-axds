import "server-only";

import { getDb } from "@/lib/db/client";
import { getUsdToBrlRate } from "@/lib/exchange-rate";
import { getAreaInsights, type MetaResult } from "@/lib/meta/client";
import { getMetaEntities } from "@/lib/meta/campaigns";

import { brtDay, type AdInput, type OtherCostItem, type SaleRow } from "./calc";

/**
 * Fontes dos Relatórios — tudo da área ATIVA (quem chama resolve a área pela
 * sessão; nada aqui confia em id vindo do navegador).
 *
 *  - Vendas: `purchases` aprovadas (webhook do checkout) — fonte do financeiro.
 *    A data da venda é `created_at`; reembolso/chargeback muda o STATUS da
 *    própria venda, que sai do faturamento do dia em que foi criada.
 *  - Mídia: Meta Ads (insights por conta, por dia e por anúncio).
 *  - Custos: `settings` (imposto, taxa de gateway, metas) e `operation_costs`
 *    (custos operacionais por mês).
 */

export type ReportSettings = {
  /** Há linha de configurações salva para a área? */
  configured: boolean;
  currency: string;
  taxRatePct: number | null;
  gatewayPct: number;
  gatewayFixed: number;
  cpaGoal: number | null;
  roasGoal: number | null;
};

export type ReportRange = { from: Date; to: Date; days: string[] };

export type MediaSide = {
  configured: boolean;
  errors: string[];
  spend: number | null;
  impressions: number;
  linkClicks: number | null;
  landingPageView: number;
  initiateCheckout: number;
  metaPurchases: number;
  conversations: number | null;
  formLeads: number | null;
  dailySpend: Record<string, number>;
  ads: AdInput[];
};

export type ReportData = {
  generatedAt: string;
  lastSaleAt: string | null;
  current: ReportRange;
  previous: ReportRange;
  settings: ReportSettings;
  sales: SaleRow[];
  prevSales: SaleRow[];
  refunds: { count: number; value: number };
  media: MediaSide;
  prevMedia: MediaSide;
  costs: OtherCostItem[];
  /** A tabela de custos ainda não existe neste banco (migration pendente). */
  costsUnavailable: boolean;
};

/** Dias (BRT) entre dois instantes, inclusive. */
export function daysBetween(from: Date, to: Date): string[] {
  const out: string[] = [];
  const last = brtDay(to);
  // Meio-dia UTC evita pular/duplicar dia por causa do fuso.
  const cursor = new Date(`${brtDay(from)}T12:00:00.000Z`);
  for (let i = 0; i < 400; i++) {
    const day = cursor.toISOString().slice(0, 10);
    out.push(day);
    if (day >= last) break;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

export type ReportPeriod = { key: string; label: string; from: Date; to: Date };

const LABELS: Record<string, string> = {
  today: "Hoje",
  yesterday: "Ontem",
  "7d": "Últimos 7 dias",
  "30d": "Últimos 30 dias",
  custom: "Personalizado",
};

/** 00:00 BRT de um dia "YYYY-MM-DD" (BRT = UTC−3, sem horário de verão). */
function brtStart(ymd: string): Date {
  return new Date(`${ymd}T03:00:00.000Z`);
}

function shiftDay(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Mesmas opções do seletor do topo (?period= / ?from=&to=), mas com os dias
 * fechados no fuso de Brasília — o servidor roda em UTC, e "hoje" do relatório
 * precisa ser o dia de quem opera.
 */
export function resolveReportPeriod(params: { period?: string; from?: string; to?: string }): ReportPeriod {
  const today = brtDay(new Date());
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  let key = params.period && LABELS[params.period] ? params.period : "7d";
  if (key === "custom" && !(ymd.test(params.from ?? "") && ymd.test(params.to ?? ""))) key = "7d";

  let fromYmd = shiftDay(today, -6);
  let toYmd = today;
  if (key === "custom") {
    [fromYmd, toYmd] = [params.from!, params.to!].sort();
  } else if (key === "today") {
    fromYmd = today;
  } else if (key === "yesterday") {
    fromYmd = toYmd = shiftDay(today, -1);
  } else if (key === "30d") {
    fromYmd = shiftDay(today, -29);
  }
  return {
    key,
    label: LABELS[key],
    from: brtStart(fromYmd),
    to: new Date(brtStart(shiftDay(toYmd, 1)).getTime() - 1),
  };
}

/** Período anterior de mesma duração, imediatamente antes do atual. */
export function previousRange(from: Date, to: Date): { from: Date; to: Date } {
  const span = to.getTime() - from.getTime();
  const prevTo = new Date(from.getTime() - 1);
  return { from: new Date(prevTo.getTime() - span), to: prevTo };
}

async function loadSettings(areaId: string): Promise<ReportSettings> {
  const db = await getDb();
  type Row = {
    currency: string | null;
    tax_rate: number | null;
    gateway_fee_pct: number | null;
    gateway_fee_fixed: number | null;
    cpa_goal?: number | null;
    roas_goal?: number | null;
  };
  let row: Row | null = null;
  try {
    row = (await db
      .prepare(
        "SELECT currency, tax_rate, gateway_fee_pct, gateway_fee_fixed, cpa_goal, roas_goal FROM settings WHERE area_id = ?",
      )
      .bind(areaId)
      .first()) as Row | null;
  } catch {
    // Banco sem as colunas de meta (migration 0009 pendente): segue sem metas.
    row = (await db
      .prepare("SELECT currency, tax_rate, gateway_fee_pct, gateway_fee_fixed FROM settings WHERE area_id = ?")
      .bind(areaId)
      .first()) as Row | null;
  }
  const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
  return {
    configured: !!row,
    currency: row?.currency ?? "BRL",
    taxRatePct: row ? (num(row.tax_rate) ?? 0) : null,
    gatewayPct: num(row?.gateway_fee_pct) ?? 0,
    gatewayFixed: num(row?.gateway_fee_fixed) ?? 0,
    cpaGoal: num(row?.cpa_goal) ?? null,
    roasGoal: num(row?.roas_goal) ?? null,
  };
}

type PurchaseRow = {
  transaction_id: string;
  created_at: string;
  valor: number | null;
  status: string;
  ad_id: string | null;
  utm_source: string | null;
  taxa_plataforma: number | null;
};

async function loadSales(areaId: string, from: Date, to: Date): Promise<PurchaseRow[]> {
  const db = await getDb();
  const { results } = await db
    .prepare(
      `SELECT transaction_id, created_at, valor, status, ad_id, utm_source, taxa_plataforma
         FROM purchases
        WHERE area_id = ? AND created_at >= ? AND created_at <= ?
          AND status IN ('approved','refunded','chargeback')
        ORDER BY created_at DESC
        LIMIT 50000`,
    )
    .bind(areaId, from.toISOString(), to.toISOString())
    .all();
  return (results ?? []) as PurchaseRow[];
}

function toSale(r: PurchaseRow): SaleRow {
  return {
    transactionId: r.transaction_id,
    createdAt: r.created_at,
    valor: Number(r.valor) || 0,
    adId: r.ad_id && /^\d{5,25}$/.test(r.ad_id) ? r.ad_id : null,
    utmSource: r.utm_source,
    taxa: r.taxa_plataforma === null || r.taxa_plataforma === undefined ? null : Number(r.taxa_plataforma),
  };
}

async function loadCosts(areaId: string): Promise<{ items: OtherCostItem[]; unavailable: boolean }> {
  try {
    const db = await getDb();
    const { results } = await db
      .prepare("SELECT month, category, amount FROM operation_costs WHERE area_id = ? ORDER BY month, category")
      .bind(areaId)
      .all();
    return {
      items: ((results ?? []) as { month: string; category: string; amount: number }[]).map((r) => ({
        month: r.month,
        category: r.category,
        amount: Number(r.amount) || 0,
      })),
      unavailable: false,
    };
  } catch {
    return { items: [], unavailable: true };
  }
}

async function loadMedia(areaId: string, from: Date, to: Date, rate: number | null): Promise<MediaSide> {
  const [area, entities] = await Promise.all([
    getAreaInsights(areaId, from, to),
    getMetaEntities(areaId, "ad", from, to),
  ]);
  return toMedia(area, entities.rows, entities.errors, rate);
}

function toMedia(
  area: MetaResult,
  rows: Awaited<ReturnType<typeof getMetaEntities>>["rows"],
  entityErrors: string[],
  rate: number | null,
): MediaSide {
  const errors = [...new Set([...area.errors, ...entityErrors])];
  // Insights por anúncio vêm na moeda da conta; a visão da área já converte.
  const fx = (currency: string | null) => (currency?.toUpperCase() === "USD" && rate ? rate : 1);
  const ads: AdInput[] = rows.map((r) => ({
    adId: r.id,
    adName: r.name,
    adsetId: r.adsetId,
    adsetName: r.adsetName ?? null,
    campaignId: r.campaignId,
    campaignName: r.campaignName,
    creativeId: r.creativeId ?? null,
    thumbnailUrl: r.thumbnailUrl,
    accountLabel: r.accountLabel,
    spend: r.spend * fx(r.accountCurrency),
    impressions: r.impressions,
    linkClicks: r.linkClicks ?? null,
    metaPurchases: r.metaPurchases,
    metaRevenue: r.metaRevenue * fx(r.accountCurrency),
  }));
  return {
    configured: area.configured,
    errors,
    // Sem conta, ou toda conta falhou sem devolver nada: investimento desconhecido.
    spend:
      !area.configured || (errors.length > 0 && area.insights.spend === 0 && rows.length === 0)
        ? null
        : area.insights.spend,
    impressions: area.insights.impressions,
    linkClicks: area.insights.linkClicks ?? null,
    landingPageView: area.insights.landingPageView,
    initiateCheckout: area.insights.initiateCheckout,
    metaPurchases: area.insights.metaPurchases,
    conversations: area.insights.conversations ?? null,
    formLeads: area.insights.formLeads ?? null,
    dailySpend: area.dailySpend,
    ads,
  };
}

export async function loadReportData(areaId: string, from: Date, to: Date): Promise<ReportData> {
  const prev = previousRange(from, to);
  const fxRate = await getUsdToBrlRate().catch(() => null);
  const rate = fxRate?.usdToBrl ?? null;

  const [settings, rows, costs, media, prevMedia] = await Promise.all([
    loadSettings(areaId),
    loadSales(areaId, prev.from, to),
    loadCosts(areaId),
    loadMedia(areaId, from, to, rate),
    loadMedia(areaId, prev.from, prev.to, rate),
  ]);

  const inCurrent = (r: PurchaseRow) => r.created_at >= from.toISOString();
  const approved = rows.filter((r) => r.status === "approved");
  const reverted = rows.filter((r) => r.status !== "approved" && inCurrent(r));

  return {
    generatedAt: new Date().toISOString(),
    lastSaleAt: approved[0]?.created_at ?? null,
    current: { from, to, days: daysBetween(from, to) },
    previous: { from: prev.from, to: prev.to, days: daysBetween(prev.from, prev.to) },
    settings,
    sales: approved.filter(inCurrent).map(toSale),
    prevSales: approved.filter((r) => !inCurrent(r)).map(toSale),
    refunds: {
      count: reverted.length,
      value: reverted.reduce((s, r) => s + (Number(r.valor) || 0), 0),
    },
    media,
    prevMedia,
    costs: costs.items,
    costsUnavailable: costs.unavailable,
  };
}
