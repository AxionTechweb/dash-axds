import "server-only";

import { getDb } from "@/lib/db/client";

import { DEMO_TABLES, DEMO_WINDOW_DAYS, demoRowsBetween, insertSql, ymdUTC } from "./generate";

/**
 * Mantém as áreas de demonstração com dados até o dia atual (cron diário,
 * /api/cron/demo, 06:10 de Brasília). Cada rodada grava o que "aconteceu" desde a última
 * linha gravada e apaga o que passou da janela de DEMO_WINDOW_DAYS dias.
 *
 * Os ids são fixos por dia (src/lib/demo/generate.ts), então rodar duas vezes
 * não duplica nada. Depois de uma parada longa, alcança no máximo
 * CATCH_UP_DAYS por rodada (as seguintes completam).
 */
const DAY_MS = 86_400_000;
const CATCH_UP_DAYS = 7;

type Result = { areaId: string; inserted: number; removed: number; upTo: string };

export async function refreshDemoAreas(nowMs = Date.now()): Promise<Result[]> {
  const db = await getDb();
  const areas = (await db.prepare("SELECT area_id FROM demo_areas").all()) as { results?: { area_id: string }[] };
  const results: Result[] = [];
  for (const { area_id: areaId } of areas.results ?? []) {
    results.push(await refreshArea(areaId, nowMs));
  }
  return results;
}

async function refreshArea(areaId: string, nowMs: number): Promise<Result> {
  const db = await getDb();
  const cutoff = nowMs - DEMO_WINDOW_DAYS * DAY_MS;

  // Até onde já foi gravado: a última visita/venda fictícia da área.
  const last = (await db
    .prepare(
      `SELECT max(m) AS m FROM (
         SELECT max(created_at) AS m FROM purchases WHERE area_id = ?1
         UNION ALL SELECT max(created_at) FROM visitors WHERE area_id = ?1
       )`,
    )
    .bind(areaId)
    .first()) as { m: string | null } | null;
  const since = Math.max(last?.m ? Date.parse(last.m) : cutoff, cutoff);
  const upTo = Math.min(nowMs, since + CATCH_UP_DAYS * DAY_MS);

  const rows = demoRowsBetween(areaId, since, upTo);
  const stmts = DEMO_TABLES.flatMap(([key, table]) => insertSql(table, rows[key]));

  let inserted = 0;
  for (let i = 0; i < stmts.length; i += 50) {
    const out = (await db.batch(stmts.slice(i, i + 50).map((s) => db.prepare(s)))) as {
      meta?: { changes?: number };
    }[];
    inserted += out.reduce((t, r) => t + (r.meta?.changes ?? 0), 0);
  }

  // Janela: o que ficou mais velho que DEMO_WINDOW_DAYS sai.
  const cutoffIso = new Date(cutoff).toISOString();
  const cutoffDay = ymdUTC(cutoff);
  const del = (await db.batch([
    db.prepare("DELETE FROM events_log WHERE area_id = ? AND created_at < ?").bind(areaId, cutoffIso),
    db.prepare("DELETE FROM purchases WHERE area_id = ? AND created_at < ?").bind(areaId, cutoffIso),
    db
      .prepare(
        `DELETE FROM visitors WHERE area_id = ?1 AND created_at < ?2
           AND NOT EXISTS (SELECT 1 FROM events_log e WHERE e.area_id = ?1 AND e.user_id = visitors.user_id)`,
      )
      .bind(areaId, cutoffIso),
    db.prepare("DELETE FROM ga4_landing_pages WHERE area_id = ? AND day < ?").bind(areaId, cutoffDay),
    db.prepare("DELETE FROM ga4_session_sources WHERE area_id = ? AND day < ?").bind(areaId, cutoffDay),
    db.prepare("DELETE FROM ga4_source_mediums WHERE area_id = ? AND day < ?").bind(areaId, cutoffDay),
  ])) as { meta?: { changes?: number } }[];
  const removed = del.reduce((t, r) => t + (r.meta?.changes ?? 0), 0);

  return { areaId, inserted, removed, upTo: new Date(upTo).toISOString() };
}
