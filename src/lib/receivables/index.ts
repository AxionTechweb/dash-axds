import "server-only";

import { getDb } from "@/lib/db/client";
import { brtDay } from "@/lib/reports/calc";

import {
  MAX_RECEIVABLE_DAYS,
  RECEIVABLE_PLATFORMS,
  addDays,
  buildReceivables,
  type ReceivableSale,
  type ReceivablesSummary,
} from "./calc";

/**
 * Próximos recebimentos da área: vendas APROVADAS das plataformas com prazo
 * configurado, dos últimos dias que ainda podem ser liberados. Só leitura.
 * Não depende do período escolhido no topo: é sempre de hoje em diante.
 */
export async function getReceivables(areaId: string, now = new Date()): Promise<ReceivablesSummary> {
  const today = brtDay(now);
  if (RECEIVABLE_PLATFORMS.length === 0) return buildReceivables([], today);

  // Um dia de folga para trás cobre a virada do dia UTC × Brasília.
  const since = new Date(`${addDays(today, -(MAX_RECEIVABLE_DAYS + 1))}T00:00:00-03:00`).toISOString();
  const marks = RECEIVABLE_PLATFORMS.map(() => "?").join(",");

  const db = await getDb();
  const { results } = await db
    .prepare(
      `SELECT plataforma, payment_method, valor, taxa_plataforma, created_at
         FROM purchases
        WHERE area_id = ? AND status = 'approved' AND plataforma IN (${marks}) AND created_at >= ?
        LIMIT 20000`,
    )
    .bind(areaId, ...RECEIVABLE_PLATFORMS, since)
    .all();

  return buildReceivables((results ?? []) as ReceivableSale[], today);
}
