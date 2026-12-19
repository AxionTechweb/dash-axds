import "server-only";

import { getDb } from "@/lib/db/client";

/**
 * Nome do parâmetro com o id do visitante na barra de endereço (track.js),
 * por área: ex. `session_id` ou `sck`. NULL = não mostra. Coluna
 * `settings.session_param` (migration 0014), lida/gravada em SQL direto: fica
 * fora do schema gerado da camada de dados.
 */
export const SESSION_PARAM_RE = /^[A-Za-z0-9_]{1,30}$/;

export async function getSessionParam(areaId: string): Promise<string | null> {
  try {
    const db = await getDb();
    const row = (await db
      .prepare("SELECT session_param FROM settings WHERE area_id = ?")
      .bind(areaId)
      .first()) as { session_param: string | null } | null;
    const value = row?.session_param?.trim() ?? "";
    return SESSION_PARAM_RE.test(value) ? value : null;
  } catch {
    return null; // migration 0014 ainda não aplicada = não mostra
  }
}

/** UTMs na barra de endereço e em todos os links (migration 0019). */
export async function getUtmUrl(areaId: string): Promise<boolean> {
  try {
    const db = await getDb();
    const row = (await db.prepare("SELECT utm_url FROM settings WHERE area_id = ?").bind(areaId).first()) as {
      utm_url: number | null;
    } | null;
    return Boolean(row?.utm_url);
  } catch {
    return false; // migration 0019 ainda não aplicada = desligado
  }
}

export async function setUtmUrl(areaId: string, enabled: boolean): Promise<void> {
  const db = await getDb();
  await db.prepare("UPDATE settings SET utm_url = ? WHERE area_id = ?").bind(enabled ? 1 : 0, areaId).run();
}

export async function setSessionParam(areaId: string, param: string | null): Promise<void> {
  const db = await getDb();
  await db
    .prepare("UPDATE settings SET session_param = ? WHERE area_id = ?")
    .bind(param, areaId)
    .run();
}
