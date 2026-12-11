import "server-only";

import { getDb } from "@/lib/db/client";

import { buildVisitorsReport, type DailyRow, type SaleRow, type VisitorRow, type VisitorsReport } from "./calc";

/**
 * Página Visitantes: lê events_log (page_view / initiate_checkout do track.js),
 * visitors (referrer e UTMs de fallback) e purchases aprovadas. Só leitura.
 */

/** Teto de visitantes lidos por consulta (protege o limite de leitura do D1). */
const MAX_VISITORS = 50_000;

export async function getVisitorsReport(areaId: string, from: Date, to: Date): Promise<VisitorsReport> {
  const db = await getDb();
  const f = from.toISOString();
  const t = to.toISOString();
  const prevFrom = new Date(from.getTime() - (to.getTime() - from.getTime())).toISOString();

  const [users, daily, sales, prev] = await Promise.all([
    db
      .prepare(
        `WITH pv AS (
           SELECT user_id, page_url, utm_source, utm_medium, utm_campaign, created_at,
                  row_number() OVER (PARTITION BY user_id ORDER BY created_at) AS rn,
                  count(*) OVER (PARTITION BY user_id) AS pageviews
             FROM events_log
            WHERE area_id = ? AND event_name = 'page_view' AND created_at >= ? AND created_at <= ?
         ),
         ck AS (
           SELECT DISTINCT user_id FROM events_log
            WHERE area_id = ? AND event_name = 'initiate_checkout' AND created_at >= ? AND created_at <= ?
         )
         SELECT pv.user_id, pv.page_url,
                coalesce(pv.utm_source, v.utm_source) AS utm_source,
                coalesce(pv.utm_medium, v.utm_medium) AS utm_medium,
                coalesce(pv.utm_campaign, v.utm_campaign) AS utm_campaign,
                v.referrer, pv.created_at AS first_at, pv.pageviews,
                CASE WHEN ck.user_id IS NULL THEN 0 ELSE 1 END AS checkout
           FROM pv
           LEFT JOIN ck ON ck.user_id = pv.user_id
           LEFT JOIN visitors v ON v.area_id = ? AND v.user_id = pv.user_id
          WHERE pv.rn = 1
          LIMIT ${MAX_VISITORS}`,
      )
      .bind(areaId, f, t, areaId, f, t, areaId)
      .all(),
    db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS d,
                count(DISTINCT CASE WHEN event_name = 'page_view' THEN user_id END) AS visitors,
                sum(CASE WHEN event_name = 'page_view' THEN 1 ELSE 0 END) AS pageviews,
                count(DISTINCT CASE WHEN event_name = 'initiate_checkout' THEN user_id END) AS checkouts
           FROM events_log
          WHERE area_id = ? AND event_name IN ('page_view', 'initiate_checkout')
            AND created_at >= ? AND created_at <= ?
          GROUP BY d`,
      )
      .bind(areaId, f, t)
      .all(),
    db
      .prepare(
        `SELECT user_id, substr(created_at, 1, 10) AS d, valor FROM purchases
          WHERE area_id = ? AND status = 'approved' AND created_at >= ? AND created_at <= ?
          LIMIT ${MAX_VISITORS}`,
      )
      .bind(areaId, f, t)
      .all(),
    db
      .prepare(
        `SELECT count(DISTINCT user_id) AS n FROM events_log
          WHERE area_id = ? AND event_name = 'page_view' AND created_at >= ? AND created_at < ?`,
      )
      .bind(areaId, prevFrom, f)
      .first(),
  ]);

  return buildVisitorsReport({
    users: ((users.results ?? []) as VisitorRow[]).map((u) => ({
      ...u,
      pageviews: Number(u.pageviews),
      checkout: Number(u.checkout),
    })),
    daily: (daily.results ?? []) as DailyRow[],
    sales: (sales.results ?? []) as SaleRow[],
    prevVisitors: Number((prev as { n?: number } | null)?.n ?? 0),
    from,
    to,
  });
}
