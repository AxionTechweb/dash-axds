import "server-only";

import { getDb } from "@/lib/db/client";

import {
  aggregateByAd,
  aggregateHeatmap,
  type AdEngagementRow,
  type HeatDevice,
  type HeatmapData,
} from "./calc";

/**
 * Mapa de Calor: coleta (rota pública /api/heat), leitura (página
 * /mapa-de-calor) e liga/desliga por área. Ver migration 0011_heatmap.
 */

export const HEAT_RETENTION_DAYS = 30;
/** Teto de exibições lidas por consulta (cada uma conta no limite de leitura do D1). */
const MAX_ROWS = 5000;

export async function isHeatmapEnabled(areaId: string): Promise<boolean> {
  try {
    const db = await getDb();
    const row = (await db
      .prepare("SELECT enabled FROM heatmap_settings WHERE area_id = ?")
      .bind(areaId)
      .first()) as { enabled: number } | null;
    return Boolean(row?.enabled);
  } catch {
    return false; // migration 0011 ainda não aplicada = desligado
  }
}

export async function setHeatmapEnabled(areaId: string, enabled: boolean): Promise<void> {
  const db = await getDb();
  await db
    .prepare(
      `INSERT INTO heatmap_settings (area_id, enabled) VALUES (?, ?)
       ON CONFLICT (area_id) DO UPDATE SET enabled = excluded.enabled,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    )
    .bind(areaId, enabled ? 1 : 0)
    .run();
}

export type HeatViewInput = {
  id: string;
  areaId: string;
  userId: string | null;
  url: string;
  device: HeatDevice;
  width: number;
  docHeight: number;
  depth: number;
  durationS: number;
  clicks: [number, number][];
  attention: number[];
  adId: string | null;
  checkout: boolean;
  /** [nº do botão na página, texto, destino, % da página?] — migration 0017 */
  checkoutClicks: [number, string, string, number?][];
};

/** Upsert por exibição: um resumo mais longo substitui o anterior; um mais curto é ignorado. */
export async function recordHeatView(v: HeatViewInput): Promise<void> {
  const db = await getDb();
  await db
    .prepare(
      `INSERT INTO heat_views (id, area_id, user_id, url, device, width, doc_height, depth, duration_s, clicks, attention, ad_id, checkout, checkout_clicks)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         width = excluded.width, doc_height = excluded.doc_height,
         depth = max(heat_views.depth, excluded.depth),
         duration_s = excluded.duration_s, clicks = excluded.clicks, attention = excluded.attention,
         checkout = max(heat_views.checkout, excluded.checkout),
         checkout_clicks = excluded.checkout_clicks,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE heat_views.area_id = excluded.area_id AND excluded.duration_s >= heat_views.duration_s`,
    )
    .bind(
      v.id,
      v.areaId,
      v.userId,
      v.url,
      v.device,
      v.width,
      v.docHeight,
      v.depth,
      v.durationS,
      JSON.stringify(v.clicks),
      JSON.stringify(v.attention),
      v.adId,
      v.checkout ? 1 : 0,
      JSON.stringify(v.checkoutClicks),
    )
    .run();
}

export type HeatPage = { url: string; views: number; mobile: number; desktop: number };

export async function listHeatPages(areaId: string, from: Date, to: Date): Promise<HeatPage[]> {
  const db = await getDb();
  const { results } = await db
    .prepare(
      `SELECT url, count(*) AS views,
              sum(CASE WHEN device = 'mobile' THEN 1 ELSE 0 END) AS mobile,
              sum(CASE WHEN device = 'desktop' THEN 1 ELSE 0 END) AS desktop
         FROM heat_views
        WHERE area_id = ? AND created_at >= ? AND created_at <= ?
        GROUP BY url ORDER BY views DESC LIMIT 50`,
    )
    .bind(areaId, from.toISOString(), to.toISOString())
    .all();
  return ((results ?? []) as HeatPage[]).map((r) => ({
    url: r.url,
    views: Number(r.views),
    mobile: Number(r.mobile),
    desktop: Number(r.desktop),
  }));
}

export async function getHeatmap(
  areaId: string,
  opts: { url: string; device: HeatDevice; from: Date; to: Date; adId?: string | null },
): Promise<HeatmapData> {
  const db = await getDb();
  const where = ["area_id = ?", "url = ?", "device = ?", "created_at >= ?", "created_at <= ?"];
  const binds: unknown[] = [areaId, opts.url, opts.device, opts.from.toISOString(), opts.to.toISOString()];
  if (opts.adId) {
    where.push("ad_id = ?");
    binds.push(opts.adId);
  }
  const { results } = await db
    .prepare(
      `SELECT doc_height, depth, clicks, attention, checkout_clicks FROM heat_views
        WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT ${MAX_ROWS}`,
    )
    .bind(...binds)
    .all();
  return aggregateHeatmap((results ?? []) as Parameters<typeof aggregateHeatmap>[0]);
}

export async function getAdEngagement(
  areaId: string,
  opts: { url?: string | null; from: Date; to: Date },
): Promise<AdEngagementRow[]> {
  const db = await getDb();
  const where = ["area_id = ?", "ad_id IS NOT NULL", "created_at >= ?", "created_at <= ?"];
  const binds: unknown[] = [areaId, opts.from.toISOString(), opts.to.toISOString()];
  if (opts.url) {
    where.push("url = ?");
    binds.push(opts.url);
  }
  const { results } = await db
    .prepare(
      `SELECT ad_id, depth, clicks, duration_s, checkout FROM heat_views
        WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT ${MAX_ROWS}`,
    )
    .bind(...binds)
    .all();
  return aggregateByAd((results ?? []) as Parameters<typeof aggregateByAd>[0]);
}

/** Retenção: chamada pelo cron de limpeza (diário). */
export async function cleanupHeatViews(): Promise<number> {
  const db = await getDb();
  const cutoff = new Date(Date.now() - HEAT_RETENTION_DAYS * 86_400_000).toISOString();
  try {
    const out = (await db.prepare("DELETE FROM heat_views WHERE created_at < ?").bind(cutoff).run()) as {
      meta?: { changes?: number };
    };
    return out.meta?.changes ?? 0;
  } catch {
    return 0; // tabela ainda não existe
  }
}
