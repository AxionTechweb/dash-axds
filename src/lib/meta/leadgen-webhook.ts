import "server-only";

import { decryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";

import { getAdAccounts } from "./client";
import { META_GRAPH_BASE } from "./config";

/**
 * Webhook "leadgen" da Meta: avisa na hora que um lead de formulário chega.
 *
 * - Handshake (GET): a Meta manda hub.verify_token; devolvemos hub.challenge.
 * - Eventos (POST): assinados com X-Hub-Signature-256 = HMAC-SHA256 do corpo
 *   com o App Secret do app da Meta (cifrado no banco, por área).
 * - Assinatura de dois níveis: o APP assina o objeto "page" (campo leadgen)
 *   apontando para a nossa URL, e cada PÁGINA instala o app
 *   (POST /{page-id}/subscribed_apps?subscribed_fields=leadgen).
 * - O app precisa estar publicado (Live) para a Meta entregar os eventos.
 */

export type LeadgenWebhookView = {
  appId: string | null;
  hasSecret: boolean;
  verifyToken: string | null;
  lastEventAt: string | null;
  lastError: string | null;
};

export async function getLeadgenWebhook(areaId: string): Promise<LeadgenWebhookView> {
  const db = await getDb();
  const row = (await db
    .prepare(
      `SELECT app_id, app_secret, verify_token, last_event_at, last_error
       FROM meta_leadgen_webhook WHERE area_id = ?`,
    )
    .bind(areaId)
    .first()) as {
    app_id: string | null;
    app_secret: string | null;
    verify_token: string | null;
    last_event_at: string | null;
    last_error: string | null;
  } | null;
  return {
    appId: row?.app_id ?? null,
    hasSecret: Boolean(row?.app_secret),
    verifyToken: row?.verify_token ?? null,
    lastEventAt: row?.last_event_at ?? null,
    lastError: row?.last_error ?? null,
  };
}

/** Área + segredos do webhook a partir do token público da URL (?a=). */
export async function resolveLeadgenArea(
  publicToken: string,
): Promise<{ areaId: string; verifyToken: string | null; appSecret: string | null } | null> {
  const db = await getDb();
  const row = (await db
    .prepare(
      `SELECT a.id AS area_id, w.verify_token, w.app_secret
       FROM areas a LEFT JOIN meta_leadgen_webhook w ON w.area_id = a.id
       WHERE a.public_token = ?`,
    )
    .bind(publicToken)
    .first()) as { area_id: string; verify_token: string | null; app_secret: string | null } | null;
  if (!row) return null;
  let appSecret: string | null = null;
  if (row.app_secret) {
    try {
      appSecret = await decryptSecret(row.app_secret);
    } catch (err) {
      console.error("[leadgen] falha ao decifrar app_secret:", err);
    }
  }
  return { areaId: row.area_id, verifyToken: row.verify_token, appSecret };
}

export async function recordLeadgenEvent(areaId: string, error: string | null): Promise<void> {
  const db = await getDb();
  await db
    .prepare(
      `UPDATE meta_leadgen_webhook
       SET last_event_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), last_error = ?
       WHERE area_id = ?`,
    )
    .bind(error, areaId)
    .run();
}

type GraphResult = { ok: boolean; body: Record<string, unknown> | null; error: string | null };

async function graph(path: string, init?: RequestInit): Promise<GraphResult> {
  try {
    const res = await fetch(`${META_GRAPH_BASE}/${path}`, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const err = (body?.error as { message?: string } | undefined)?.message;
    return { ok: res.ok && !err, body, error: res.ok && !err ? null : (err ?? `HTTP ${res.status}`) };
  } catch (e) {
    return { ok: false, body: null, error: e instanceof Error ? e.message : "falha na requisição" };
  }
}

/** Assina o objeto "page" (campo leadgen) do app apontando para a nossa URL. */
export async function subscribeApp(
  appId: string,
  appSecret: string,
  callbackUrl: string,
  verifyToken: string,
): Promise<{ ok: boolean; error: string | null }> {
  const body = new URLSearchParams({
    object: "page",
    callback_url: callbackUrl,
    fields: "leadgen",
    include_values: "true",
    verify_token: verifyToken,
    access_token: `${appId}|${appSecret}`,
  });
  const res = await graph(`${encodeURIComponent(appId)}/subscriptions`, { method: "POST", body });
  return { ok: res.ok, error: res.error };
}

/**
 * Instala o app em cada Página que os tokens das contas de anúncio enxergam
 * (precisa de pages_show_list + pages_manage_metadata no token).
 */
export async function subscribePages(
  areaId: string,
): Promise<{ pages: { name: string; ok: boolean; error: string | null }[]; error: string | null }> {
  const accounts = (await getAdAccounts(areaId)).filter((a) => a.ads_token);
  if (accounts.length === 0) return { pages: [], error: "nenhuma conta da Meta com token" };

  const seen = new Set<string>();
  const pages: { name: string; ok: boolean; error: string | null }[] = [];
  let lastError: string | null = null;

  for (const account of accounts) {
    const list = await graph(
      `me/accounts?${new URLSearchParams({ fields: "id,name,access_token", limit: "100", access_token: account.ads_token! })}`,
    );
    if (!list.ok) {
      lastError = list.error;
      continue;
    }
    for (const raw of (list.body?.data as unknown[]) ?? []) {
      const page = raw as { id?: string; name?: string; access_token?: string };
      if (!page.id || seen.has(page.id)) continue;
      seen.add(page.id);
      if (!page.access_token) {
        pages.push({ name: page.name ?? page.id, ok: false, error: "sem token da Página" });
        continue;
      }
      const sub = await graph(`${page.id}/subscribed_apps`, {
        method: "POST",
        body: new URLSearchParams({ subscribed_fields: "leadgen", access_token: page.access_token }),
      });
      pages.push({ name: page.name ?? page.id, ok: sub.ok, error: sub.error });
    }
  }

  if (pages.length === 0 && !lastError) lastError = "o token não enxerga nenhuma Página";
  return { pages, error: pages.length === 0 ? lastError : null };
}
