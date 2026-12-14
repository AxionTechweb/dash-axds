import "server-only";

import { getDb } from "@/lib/db/client";

import { EMPTY_FUNNEL, addPageStat, normalizeUrl, parseFunnelData, type FunnelData, type FunnelStats } from "./model";

/** Funis da oferta (migration 0012). Toda leitura/escrita filtra pela área. */

export type FunnelSummary = { id: string; name: string; updatedAt: string };
export type Funnel = FunnelSummary & { data: FunnelData };

export const MAX_FUNNELS_PER_AREA = 50;

export async function listFunnels(areaId: string): Promise<FunnelSummary[]> {
  try {
    const db = await getDb();
    const { results } = await db
      .prepare("SELECT id, name, updated_at FROM offer_funnels WHERE area_id = ? ORDER BY updated_at DESC LIMIT ?")
      .bind(areaId, MAX_FUNNELS_PER_AREA)
      .all();
    return ((results ?? []) as { id: string; name: string; updated_at: string }[]).map((r) => ({
      id: r.id,
      name: r.name,
      updatedAt: r.updated_at,
    }));
  } catch {
    return []; // migration 0012 ainda não aplicada
  }
}

export async function getFunnel(areaId: string, id: string): Promise<Funnel | null> {
  const db = await getDb();
  const row = (await db
    .prepare("SELECT id, name, data, updated_at FROM offer_funnels WHERE area_id = ? AND id = ?")
    .bind(areaId, id)
    .first()) as { id: string; name: string; data: string; updated_at: string } | null;
  return row ? { id: row.id, name: row.name, updatedAt: row.updated_at, data: parseFunnelData(row.data) } : null;
}

export async function createFunnel(areaId: string, name: string, data: FunnelData = EMPTY_FUNNEL): Promise<string | null> {
  const db = await getDb();
  const count = (await db.prepare("SELECT count(*) AS n FROM offer_funnels WHERE area_id = ?").bind(areaId).first()) as {
    n: number;
  } | null;
  if (Number(count?.n ?? 0) >= MAX_FUNNELS_PER_AREA) return null;
  const row = (await db
    .prepare("INSERT INTO offer_funnels (area_id, name, data) VALUES (?, ?, ?) RETURNING id")
    .bind(areaId, name, JSON.stringify(data))
    .first()) as { id: string } | null;
  return row?.id ?? null;
}

export async function saveFunnel(areaId: string, id: string, name: string, data: FunnelData): Promise<boolean> {
  const db = await getDb();
  const out = (await db
    .prepare(
      `UPDATE offer_funnels SET name = ?, data = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE area_id = ? AND id = ?`,
    )
    .bind(name, JSON.stringify(data), areaId, id)
    .run()) as { meta?: { changes?: number } };
  return (out.meta?.changes ?? 0) > 0;
}

export async function deleteFunnel(areaId: string, id: string): Promise<boolean> {
  const db = await getDb();
  const out = (await db.prepare("DELETE FROM offer_funnels WHERE area_id = ? AND id = ?").bind(areaId, id).run()) as {
    meta?: { changes?: number };
  };
  return (out.meta?.changes ?? 0) > 0;
}

/**
 * Números para os blocos: vendas aprovadas por produto no período, visitantes
 * únicos por página no período, e a lista de produtos conhecidos (último ano)
 * para o seletor do bloco.
 */
export async function getFunnelStats(
  areaId: string,
  from: Date,
  to: Date,
): Promise<{ stats: FunnelStats; productNames: string[]; pageUrls: string[] }> {
  const db = await getDb();
  const f = from.toISOString();
  const t = to.toISOString();
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString();
  const [sales, names, pages] = await Promise.all([
    db
      .prepare(
        `SELECT produto, count(*) AS sales, coalesce(sum(valor), 0) AS revenue FROM purchases
          WHERE area_id = ? AND status = 'approved' AND produto IS NOT NULL AND created_at >= ? AND created_at <= ?
          GROUP BY produto`,
      )
      .bind(areaId, f, t)
      .all(),
    db
      .prepare(
        `SELECT produto, count(*) AS n FROM purchases
          WHERE area_id = ? AND produto IS NOT NULL AND created_at >= ?
          GROUP BY produto ORDER BY n DESC LIMIT 200`,
      )
      .bind(areaId, yearAgo)
      .all(),
    db
      .prepare(
        `SELECT CASE WHEN instr(page_url, '?') > 0 THEN substr(page_url, 1, instr(page_url, '?') - 1) ELSE page_url END AS url,
                count(DISTINCT CASE WHEN event_name = 'page_view' THEN user_id END) AS visitors,
                sum(CASE WHEN event_name = 'page_view' THEN 1 ELSE 0 END) AS pageviews,
                count(DISTINCT CASE WHEN event_name = 'initiate_checkout' THEN user_id END) AS ic,
                count(DISTINCT CASE WHEN event_name = 'whatsapp_click' THEN user_id END) AS wa
           FROM events_log
          WHERE area_id = ? AND event_name IN ('page_view', 'initiate_checkout', 'whatsapp_click')
            AND page_url IS NOT NULL AND created_at >= ? AND created_at <= ?
          GROUP BY url ORDER BY visitors DESC LIMIT 300`,
      )
      .bind(areaId, f, t)
      .all(),
  ]);

  const products: FunnelStats["products"] = {};
  for (const r of (sales.results ?? []) as { produto: string; sales: number; revenue: number }[]) {
    products[r.produto] = { sales: Number(r.sales), revenue: Number(r.revenue) };
  }
  // A mesma página com e sem barra/www/âncora soma (aproximação: um visitante
  // que abriu as duas variantes conta duas vezes, raro na prática).
  const pageMap: FunnelStats["pages"] = {};
  for (const r of (pages.results ?? []) as { url: string; visitors: number; pageviews: number; ic: number; wa: number }[]) {
    const key = normalizeUrl(r.url.split("#")[0]);
    if (!key) continue;
    pageMap[key] = addPageStat(pageMap[key], {
      visitors: Number(r.visitors) || 0,
      pageviews: Number(r.pageviews) || 0,
      ic: Number(r.ic) || 0,
      wa: Number(r.wa) || 0,
    });
  }
  return {
    stats: { products, pages: pageMap },
    productNames: ((names.results ?? []) as { produto: string }[]).map((r) => r.produto),
    pageUrls: Object.keys(pageMap).sort((a, b) => pageMap[b].visitors - pageMap[a].visitors).slice(0, 100),
  };
}
