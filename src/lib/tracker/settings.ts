import "server-only";

import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";

/**
 * Configuração do Tracker (migration 0020), linha única da instância.
 * A chave da OpenAI fica cifrada e só é decifrada aqui, no servidor.
 */

export type TrackerPublic = {
  enabled: boolean;
  configured: boolean;
  model: string | null;
  avatar: string | null;
  /** últimos 4 caracteres da chave, para a tela de Integrações */
  keyHint: string | null;
};

type Row = { enabled: number; api_key: string | null; model: string | null; avatar: string | null };

async function readRow(): Promise<Row | null> {
  try {
    const db = await getDb();
    return (await db
      .prepare("SELECT enabled, api_key, model, avatar FROM tracker_settings WHERE id = 1")
      .first()) as Row | null;
  } catch {
    return null; // migration 0020 ainda não aplicada
  }
}

export async function getTrackerPublic(): Promise<TrackerPublic> {
  const row = await readRow();
  let keyHint: string | null = null;
  if (row?.api_key) {
    try {
      keyHint = (await decryptSecret(row.api_key)).slice(-4);
    } catch {
      keyHint = null;
    }
  }
  return {
    enabled: Boolean(row?.enabled),
    configured: Boolean(row?.api_key && row?.model),
    model: row?.model ?? null,
    avatar: row?.avatar ?? null,
    keyHint,
  };
}

/** Chave + modelo para chamar a API. null = desligado ou incompleto. */
export async function getTrackerCredentials(): Promise<{ apiKey: string; model: string } | null> {
  const row = await readRow();
  if (!row?.enabled || !row.api_key || !row.model) return null;
  try {
    return { apiKey: await decryptSecret(row.api_key), model: row.model };
  } catch (err) {
    console.error("[tracker] falha ao decifrar a chave:", err instanceof Error ? err.message : err);
    return null;
  }
}

/** Chave guardada, decifrada, mesmo com o Tracker desligado (Integrações). */
export async function getTrackerStoredKey(): Promise<string | null> {
  const row = await readRow();
  if (!row?.api_key) return null;
  try {
    return await decryptSecret(row.api_key);
  } catch {
    return null;
  }
}

/** Salva. `apiKey` vazio mantém a chave atual; `avatar` undefined mantém o atual, null remove. */
export async function saveTrackerSettings(input: {
  enabled: boolean;
  apiKey: string | null;
  model: string;
  avatar?: string | null;
}): Promise<void> {
  const db = await getDb();
  const current = await readRow();
  const apiKey = input.apiKey ? await encryptSecret(input.apiKey) : (current?.api_key ?? null);
  const avatar = input.avatar === undefined ? (current?.avatar ?? null) : input.avatar;
  await db
    .prepare(
      `INSERT INTO tracker_settings (id, enabled, api_key, model, avatar) VALUES (1, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET enabled = excluded.enabled, api_key = excluded.api_key,
         model = excluded.model, avatar = excluded.avatar,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    )
    .bind(input.enabled ? 1 : 0, apiKey, input.model, avatar)
    .run();
}
