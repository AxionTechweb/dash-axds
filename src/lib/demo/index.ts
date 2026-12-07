import "server-only";

import { cache } from "react";

import { getDb } from "@/lib/db/client";
import type { CampaignsResult, MetaEntity, MetaLevel } from "@/lib/meta/campaigns";
import type { MetaInsights, MetaResult } from "@/lib/meta/client";
import type { VturbByAd, VturbRow } from "@/lib/vturb/metrics";
import type {
  VturbFunnelCounts,
  VturbOriginRow,
  VturbPlayerStats,
  VturbRetentionPoint,
} from "@/lib/vturb/stats";

import {
  DEMO_ACCOUNT,
  DEMO_ADS,
  DEMO_ADSETS,
  DEMO_CAMPAIGNS,
  DEMO_DAILY_MAIN_SALES,
  DEMO_DAILY_SPEND,
  DEMO_PLAYER,
  DEMO_PRODUCTS,
  dayFactor,
  seeded,
} from "./catalog";

/**
 * MODO DEMONSTRAÇÃO. Áreas listadas em `demo_areas` não falam com a Meta nem
 * com a Vturb: estas funções devolvem números fictícios, determinísticos
 * (mesmo dia → mesmos números) e coerentes com as vendas fictícias que o
 * scripts/seed-demo gravou no banco com os mesmos ad_ids.
 *
 * Só leitura: escrita na Meta (status, orçamento, criar campanha) continua
 * indo para a API real e falha, porque a conta demo não tem token.
 */

/** A área é de demonstração? Uma consulta por requisição (cache do React). */
export const isDemoArea = cache(async (areaId: string): Promise<boolean> => {
  try {
    const db = await getDb();
    const row = await db
      .prepare("SELECT 1 AS ok FROM demo_areas WHERE area_id = ?")
      .bind(areaId)
      .first();
    return Boolean(row);
  } catch {
    // Tabela ainda não migrada: nenhuma área é demo.
    return false;
  }
});

function eachDay(from: Date, to: Date): string[] {
  const days: string[] = [];
  const start = new Date(`${from.toISOString().slice(0, 10)}T00:00:00Z`);
  const end = new Date(`${to.toISOString().slice(0, 10)}T00:00:00Z`);
  // Dia de hoje: a operação ainda está no meio do dia.
  for (let d = start; d <= end && days.length < 400; d = new Date(d.getTime() + 86_400_000)) {
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

/** Quanto do dia já passou (dias anteriores = 1). */
function dayProgress(ymd: string): number {
  const today = new Date().toISOString().slice(0, 10);
  if (ymd > today) return 0;
  if (ymd < today) return 1;
  const now = new Date();
  return Math.max(0.05, (now.getUTCHours() * 60 + now.getUTCMinutes()) / 1440);
}

type AdDay = {
  spend: number;
  impressions: number;
  clicks: number;
  landingPageView: number;
  initiateCheckout: number;
  metaPurchases: number;
  metaRevenue: number;
};

function adDay(adId: string, ymd: string): AdDay {
  const ad = DEMO_ADS.find((a) => a.id === adId)!;
  const progress = dayProgress(ymd);
  if (progress === 0) {
    return { spend: 0, impressions: 0, clicks: 0, landingPageView: 0, initiateCheckout: 0, metaPurchases: 0, metaRevenue: 0 };
  }
  const r = seeded(`ad:${adId}:${ymd}`);
  // Anúncio pausado: gastou até 10 dias atrás.
  const pausedCut = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
  if (ad.status === "PAUSED" && ymd > pausedCut) {
    return { spend: 0, impressions: 0, clicks: 0, landingPageView: 0, initiateCheckout: 0, metaPurchases: 0, metaRevenue: 0 };
  }

  const f = dayFactor(ymd) * progress;
  const spend = Math.round(DEMO_DAILY_SPEND * ad.spendShare * f * (0.8 + r() * 0.4) * 100) / 100;
  const cpm = 19 + r() * 14;
  const impressions = Math.round((spend / cpm) * 1000);
  const ctr = 0.011 + r() * 0.011;
  const clicks = Math.round(impressions * ctr);
  const landingPageView = Math.round(clicks * (0.68 + r() * 0.14));
  const expectedSales = DEMO_DAILY_MAIN_SALES * ad.salesShare * f;
  // O pixel da Meta costuma contar um pouco menos que o checkout.
  const metaPurchases = Math.max(0, Math.round(expectedSales * (0.7 + r() * 0.35)));
  const initiateCheckout = Math.max(metaPurchases, Math.round(landingPageView * (0.07 + r() * 0.04)));
  const metaRevenue = Math.round(metaPurchases * DEMO_PRODUCTS.main.price * (1.08 + r() * 0.12) * 100) / 100;
  return { spend, impressions, clicks, landingPageView, initiateCheckout, metaPurchases, metaRevenue };
}

function sumAd(adId: string, days: string[]): AdDay {
  const total: AdDay = { spend: 0, impressions: 0, clicks: 0, landingPageView: 0, initiateCheckout: 0, metaPurchases: 0, metaRevenue: 0 };
  for (const ymd of days) {
    const d = adDay(adId, ymd);
    total.spend += d.spend;
    total.impressions += d.impressions;
    total.clicks += d.clicks;
    total.landingPageView += d.landingPageView;
    total.initiateCheckout += d.initiateCheckout;
    total.metaPurchases += d.metaPurchases;
    total.metaRevenue += d.metaRevenue;
  }
  total.spend = Math.round(total.spend * 100) / 100;
  total.metaRevenue = Math.round(total.metaRevenue * 100) / 100;
  return total;
}

/** No lugar de getAreaInsights. */
export function demoAreaInsights(from: Date, to: Date): MetaResult {
  const days = eachDay(from, to);
  const insights: MetaInsights = {
    spend: 0,
    impressions: 0,
    clicks: 0,
    metaPurchases: 0,
    metaRevenue: 0,
    initiateCheckout: 0,
    landingPageView: 0,
  };
  const dailySpend: Record<string, number> = {};
  for (const ymd of days) {
    let daySpend = 0;
    for (const ad of DEMO_ADS) {
      const d = adDay(ad.id, ymd);
      daySpend += d.spend;
      insights.spend += d.spend;
      insights.impressions += d.impressions;
      insights.clicks += d.clicks;
      insights.metaPurchases += d.metaPurchases;
      insights.metaRevenue += d.metaRevenue;
      insights.initiateCheckout += d.initiateCheckout;
      insights.landingPageView += d.landingPageView;
    }
    dailySpend[ymd] = Math.round(daySpend * 100) / 100;
  }
  insights.spend = Math.round(insights.spend * 100) / 100;
  insights.metaRevenue = Math.round(insights.metaRevenue * 100) / 100;
  return { insights, dailySpend, configured: true, errors: [], fx: null };
}

/** No lugar de getMetaEntities. `accountId` = id interno da conta demo no banco. */
export function demoMetaEntities(
  level: MetaLevel,
  from: Date,
  to: Date,
  accountId: string,
): CampaignsResult {
  const days = eachDay(from, to);
  const perAd = new Map(DEMO_ADS.map((ad) => [ad.id, sumAd(ad.id, days)]));
  const campaignName = (id: string) => DEMO_CAMPAIGNS.find((c) => c.id === id)?.name ?? null;

  const base = (ids: string[]) => {
    const t = { spend: 0, impressions: 0, clicks: 0, metaPurchases: 0, metaRevenue: 0, metaInitiateCheckout: 0, metaLandingPageView: 0, metaFormLeads: 0 };
    for (const id of ids) {
      const d = perAd.get(id)!;
      t.spend += d.spend;
      t.impressions += d.impressions;
      t.clicks += d.clicks;
      t.metaPurchases += d.metaPurchases;
      t.metaRevenue += d.metaRevenue;
      t.metaInitiateCheckout += d.initiateCheckout;
      t.metaLandingPageView += d.landingPageView;
    }
    t.spend = Math.round(t.spend * 100) / 100;
    t.metaRevenue = Math.round(t.metaRevenue * 100) / 100;
    return t;
  };

  const common = {
    accountId,
    accountLabel: DEMO_ACCOUNT.label,
    accountCurrency: DEMO_ACCOUNT.currency,
    thumbnailUrl: null,
  };

  let rows: MetaEntity[];
  if (level === "campaign") {
    rows = DEMO_CAMPAIGNS.map((c) => {
      const ids = DEMO_ADS.filter((a) => a.campaignId === c.id).map((a) => a.id);
      return {
        id: c.id,
        name: c.name,
        level,
        status: c.status,
        effectiveStatus: c.status,
        budgetAmount: c.dailyBudget,
        budgetType: c.dailyBudget ? "daily" : null,
        campaignName: c.name,
        campaignId: c.id,
        adsetId: null,
        adIds: ids,
        ...base(ids),
        ...common,
      };
    });
  } else if (level === "adset") {
    rows = DEMO_ADSETS.map((s) => {
      const ids = DEMO_ADS.filter((a) => a.adsetId === s.id).map((a) => a.id);
      return {
        id: s.id,
        name: s.name,
        level,
        status: s.status,
        effectiveStatus: s.status,
        budgetAmount: s.dailyBudget,
        budgetType: s.dailyBudget ? "daily" : null,
        campaignName: campaignName(s.campaignId),
        campaignId: s.campaignId,
        adsetId: s.id,
        adIds: ids,
        ...base(ids),
        ...common,
      };
    });
  } else {
    rows = DEMO_ADS.map((a) => ({
      id: a.id,
      name: a.name,
      level,
      status: a.status,
      effectiveStatus: a.status,
      budgetAmount: null,
      budgetType: null,
      campaignName: campaignName(a.campaignId),
      campaignId: a.campaignId,
      adsetId: a.adsetId,
      adIds: [a.id],
      ...base([a.id]),
      ...common,
    }));
  }
  return { rows, configured: true, errors: [] };
}

/* --------------------------------------------------------------- Vturb */

function vturbForAd(adId: string, days: string[]): VturbRow {
  const d = sumAd(adId, days);
  const r = seeded(`vturb:${adId}:${days[0] ?? ""}:${days.length}`);
  const views = Math.round(d.landingPageView * (0.92 + r() * 0.06));
  const uniqueViews = Math.round(views * 0.88);
  const playRate = 58 + r() * 18;
  const uniquePlays = Math.round(uniqueViews * (playRate / 100));
  const hook = 62 + r() * 18;
  const r25 = hook * (0.62 + r() * 0.1);
  const r50 = r25 * (0.62 + r() * 0.1);
  const r75 = r50 * (0.7 + r() * 0.1);
  const pitchRetention = r50 * (0.85 + r() * 0.1);
  const conversions = Math.round(d.metaPurchases * (1.05 + r() * 0.15));
  return {
    playerId: DEMO_PLAYER.id,
    views,
    uniqueViews,
    plays: uniquePlays,
    rawPlays: Math.round(uniquePlays * 1.12),
    uniquePlays,
    playRate,
    ctaClicks: Math.round(uniquePlays * (pitchRetention / 100) * 0.42),
    pitchRetention,
    pitchAudience: Math.round(uniquePlays * (pitchRetention / 100)),
    engagementRate: 28 + r() * 14,
    hookRate: hook,
    retention25: r25,
    retention50: r50,
    retention75: r75,
    retention60: r50 * 0.9,
    funnelHookRate: hook,
    funnelRetention25: r25,
    funnelRetention50: r50,
    funnelRetention75: r75,
    avgWatchSeconds: DEMO_PLAYER.durationSeconds * (r50 / 100) * 0.9,
    avgWatchPercent: r50 * 0.9,
    conversions,
    conversionRate: uniquePlays > 0 ? (conversions / uniquePlays) * 100 : null,
    vturbRevenue: Math.round(conversions * DEMO_PRODUCTS.main.price * 100) / 100,
  };
}

export function demoVturbByAd(from: Date, to: Date): { byAd: VturbByAd; errors: string[] } {
  const days = eachDay(from, to);
  const byAd: VturbByAd = new Map();
  for (const ad of DEMO_ADS) {
    const row = vturbForAd(ad.id, days);
    if (row.views > 0) byAd.set(ad.id, row);
  }
  return { byAd, errors: [] };
}

export function demoPlayerStats(from: Date, to: Date): { stats: VturbPlayerStats; error: null } {
  const rows = [...demoVturbByAd(from, to).byAd.values()];
  const sum = (k: keyof VturbRow) => rows.reduce((t, r) => t + (Number(r[k]) || 0), 0);
  const views = Math.round(sum("views") * 1.08); // + orgânico/direto
  const uniqueViews = Math.round(sum("uniqueViews") * 1.08);
  const uniquePlays = Math.round(sum("uniquePlays") * 1.08);
  const pitchAudience = Math.round(sum("pitchAudience") * 1.08);
  const conversions = Math.round(sum("conversions") * 1.1);
  return {
    stats: {
      views,
      uniqueViews,
      plays: uniquePlays,
      uniquePlays,
      playRate: uniqueViews > 0 ? (uniquePlays / uniqueViews) * 100 : null,
      pitchRetention: uniquePlays > 0 ? (pitchAudience / uniquePlays) * 100 : null,
      pitchAudience,
      engagementRate: 34.2,
      buttonClicks: Math.round(sum("ctaClicks") * 1.08),
      conversions,
      conversionRate: uniquePlays > 0 ? (conversions / uniquePlays) * 100 : null,
      revenue: Math.round(conversions * DEMO_PRODUCTS.main.price * 100) / 100,
    },
    error: null,
  };
}

export function demoRetentionCurve(
  from: Date,
  to: Date,
): { points: VturbRetentionPoint[]; funnel: VturbFunnelCounts; error: null } {
  const { stats } = demoPlayerStats(from, to);
  const dur = DEMO_PLAYER.durationSeconds;
  const points: VturbRetentionPoint[] = [];
  for (let s = 0; s <= dur; s += 10) {
    // Queda forte nos primeiros 30s, depois decaimento suave, degrau no pitch.
    const early = 100 * Math.exp(-s / 38) * 0.32 + 68 * Math.exp(-s / 520);
    const pitchDrop = s > DEMO_PLAYER.pitchSeconds ? 0.82 : 1;
    points.push({ seconds: s, retentionPercent: Math.max(0, Math.min(100, early * pitchDrop)) });
  }
  const at = (sec: number) => {
    const p = points.reduce((best, cur) => (Math.abs(cur.seconds - sec) < Math.abs(best.seconds - sec) ? cur : best));
    return Math.round((stats.uniquePlays * p.retentionPercent) / 100);
  };
  return {
    points,
    funnel: {
      countAt3s: Math.round(stats.uniquePlays * 0.86),
      countAt25: at(dur * 0.25),
      countAt50: at(dur * 0.5),
      countAt75: at(dur * 0.75),
      avgWatchSeconds: dur * 0.31,
    },
    error: null,
  };
}

export function demoTrafficOrigin(from: Date, to: Date): { rows: VturbOriginRow[]; error: null } {
  const { stats } = demoPlayerStats(from, to);
  const split: [string, number][] = [
    ["FB", 0.78],
    ["IG", 0.12],
    ["direto", 0.07],
    ["google", 0.03],
  ];
  return {
    rows: split.map(([source, share]) => {
      const views = Math.round(stats.views * share);
      const uniqueViews = Math.round(stats.uniqueViews * share);
      const uniquePlays = Math.round(stats.uniquePlays * share);
      const conversions = Math.round(stats.conversions * share);
      return {
        source,
        views,
        uniqueViews,
        plays: uniquePlays,
        uniquePlays,
        playRate: uniqueViews > 0 ? (uniquePlays / uniqueViews) * 100 : null,
        conversions,
        conversionRate: uniquePlays > 0 ? (conversions / uniquePlays) * 100 : null,
        revenue: Math.round(conversions * DEMO_PRODUCTS.main.price * 100) / 100,
      };
    }),
    error: null,
  };
}
