import "server-only";

import { getDb } from "@/lib/db/client";
import { getAdAccounts, getAreaInsights } from "@/lib/meta/client";
import { brtDay } from "@/lib/reports/calc";
import { daysBetween, previousRange } from "@/lib/reports/data";

import { placeOf, stateCode } from "./places";

/**
 * Visão Geral: faturamento, investimento, ROAS e custo por compra do período,
 * comparados ao período anterior de mesma duração, mais a série diária e onde
 * ficam os compradores. Dias em Brasília (resolveReportPeriod).
 *
 * Vendas = `purchases` aprovadas; investimento = gasto da Meta por dia. Uma
 * chamada à Meta cobre a janela inteira (anterior + gráfico + atual).
 */

export type DayPoint = { date: string; revenue: number; sales: number; spend: number | null };
export type Totals = { revenue: number; sales: number; spend: number | null };

export type OverviewData = {
  current: Totals;
  previous: Totals;
  /** Dias do período atual (BRT). */
  periodDays: string[];
  /** Gráfico: pelo menos 14 dias, terminando no fim do período. */
  chart: DayPoint[];
  /** Vendas por estado (UF) no período, maior primeiro. */
  states: { uf: string; sales: number }[];
  /** Vendas fora do Brasil, por país (ISO alpha-2), maior primeiro. */
  abroad: { country: string; sales: number }[];
  /** Locais para o globo: [lat, lon, vendas]. */
  points: [number, number, number][];
  noLocation: number;
  meta: { accounts: number; configured: boolean; errors: string[] };
};

type Row = { created_at: string; valor: number | null; geo_country: string | null; geo_region: string | null };

const CHART_MIN_DAYS = 14;

export async function loadOverview(areaId: string, from: Date, to: Date): Promise<OverviewData> {
  const prev = previousRange(from, to);
  const periodDays = daysBetween(from, to);
  const chartSpan = Math.max(CHART_MIN_DAYS, periodDays.length);
  const chartFrom = new Date(to.getTime() - chartSpan * 86_400_000 + 1);
  const start = new Date(Math.min(prev.from.getTime(), chartFrom.getTime()));

  const db = await getDb();
  const [salesRes, meta, accounts] = await Promise.all([
    db
      .prepare(
        `SELECT created_at, valor, geo_country, geo_region
           FROM purchases
          WHERE area_id = ? AND status = 'approved' AND created_at >= ? AND created_at <= ?
          LIMIT 100000`,
      )
      .bind(areaId, start.toISOString(), to.toISOString())
      .all(),
    getAreaInsights(areaId, start, to),
    getAdAccounts(areaId).catch(() => []),
  ]);
  const rows = (salesRes.results ?? []) as Row[];

  const hasMeta = meta.configured && meta.errors.length === 0;
  const spendOf = (days: string[]): number | null =>
    hasMeta ? days.reduce((s, d) => s + (meta.dailySpend[d] ?? 0), 0) : null;

  const byDay = new Map<string, { revenue: number; sales: number }>();
  const curFrom = from.toISOString();
  const prevFrom = prev.from.toISOString();
  const prevTo = prev.to.toISOString();
  const current: Totals = { revenue: 0, sales: 0, spend: null };
  const previous: Totals = { revenue: 0, sales: 0, spend: null };
  const stateMap = new Map<string, number>();
  const abroadMap = new Map<string, number>();
  const pointMap = new Map<string, [number, number, number]>();
  let noLocation = 0;

  for (const r of rows) {
    const value = Number(r.valor) || 0;
    const day = brtDay(r.created_at);
    const d = byDay.get(day) ?? { revenue: 0, sales: 0 };
    d.revenue += value;
    d.sales += 1;
    byDay.set(day, d);

    if (r.created_at >= prevFrom && r.created_at <= prevTo) {
      previous.revenue += value;
      previous.sales += 1;
    }
    if (r.created_at < curFrom) continue;
    current.revenue += value;
    current.sales += 1;

    const place = placeOf(r.geo_country, r.geo_region);
    if (!place) {
      noLocation += 1;
      continue;
    }
    const p = pointMap.get(place.key) ?? [place.at[0], place.at[1], 0];
    p[2] += 1;
    pointMap.set(place.key, p);
    const uf = stateCode(r.geo_region);
    const cc = (r.geo_country ?? "").trim().toUpperCase();
    if ((cc === "BR" || cc === "") && uf) stateMap.set(uf, (stateMap.get(uf) ?? 0) + 1);
    else if (cc && cc !== "BR") abroadMap.set(cc, (abroadMap.get(cc) ?? 0) + 1);
  }

  current.spend = spendOf(periodDays);
  previous.spend = spendOf(daysBetween(prev.from, prev.to));

  const sortDesc = <K extends string>(m: Map<string, number>, k: K) =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id, sales]) => ({ [k]: id, sales }) as Record<K, string> & { sales: number });

  return {
    current,
    previous,
    periodDays,
    chart: daysBetween(chartFrom, to).map((date) => ({
      date,
      revenue: byDay.get(date)?.revenue ?? 0,
      sales: byDay.get(date)?.sales ?? 0,
      spend: hasMeta ? (meta.dailySpend[date] ?? 0) : null,
    })),
    states: sortDesc(stateMap, "uf"),
    abroad: sortDesc(abroadMap, "country"),
    points: [...pointMap.values()],
    noLocation,
    meta: { accounts: accounts.length, configured: meta.configured, errors: meta.errors },
  };
}
