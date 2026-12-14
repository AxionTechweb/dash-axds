import "server-only";

import { getDb } from "@/lib/db/client";

/**
 * `?session_id=<user_id>` na barra de endereço (track.js), por área.
 * Coluna `settings.show_session_id` (migration 0013), lida/gravada em SQL
 * direto: fica fora do schema gerado da camada de dados.
 */
export async function isSessionUrlEnabled(areaId: string): Promise<boolean> {
  try {
    const db = await getDb();
    const row = (await db
      .prepare("SELECT show_session_id FROM settings WHERE area_id = ?")
      .bind(areaId)
      .first()) as { show_session_id: number } | null;
    return Boolean(row?.show_session_id);
  } catch {
    return false; // migration 0013 ainda não aplicada = desligado
  }
}

export async function setSessionUrlEnabled(areaId: string, enabled: boolean): Promise<void> {
  const db = await getDb();
  await db
    .prepare("UPDATE settings SET show_session_id = ? WHERE area_id = ?")
    .bind(enabled ? 1 : 0, areaId)
    .run();
}
