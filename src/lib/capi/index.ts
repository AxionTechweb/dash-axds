import "server-only";

import { randomUUID } from "node:crypto";

import { decryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { isDemoArea } from "@/lib/demo";
import { META_API_VERSION } from "@/lib/meta/config";

import { buildUserData, type MetaUserData, type UserDataInput } from "./user-data";

/**
 * API de Conversões da Meta (server-side), portada do track-natads e ligada
 * ao rastreio que o painel já tem (track.js → /api/event, webhook → purchases).
 *
 * Tudo aqui é opcional por área: sem configuração, ou com a chave DESLIGADA,
 * nenhuma função envia nada — o rastreio continua gravando no painel igual.
 * Nenhuma função lança: quem chama (evento, webhook) nunca pode falhar por
 * causa da Meta. Os envios rodam em `after()`, depois da resposta.
 */

const GRAPH_TIMEOUT_MS = 8_000;
const MAX_ATTEMPTS = 5;
/** A Meta recusa event_time com mais de 7 dias. */
const MAX_EVENT_AGE_S = 7 * 24 * 60 * 60 - 3600;

/** Eventos do track.js que viram evento padrão da Meta. Os demais ficam só no painel. */
export const WEB_EVENT_MAP: Record<string, string> = {
  page_view: "PageView",
  initiate_checkout: "InitiateCheckout",
  view_content: "ViewContent",
  lead: "Lead",
  add_to_cart: "AddToCart",
  add_payment_info: "AddPaymentInfo",
  complete_registration: "CompleteRegistration",
  contact: "Contact",
  subscribe: "Subscribe",
};

export type CapiSettings = {
  enabled: boolean;
  pixelId: string | null;
  hasToken: boolean;
  testEventCode: string | null;
  mirrorBrowser: boolean;
};

type ActiveConfig = { pixelId: string; token: string; testEventCode: string | null };

type MetaEvent = {
  event_name: string;
  event_time: number;
  event_id: string;
  action_source: "website";
  event_source_url?: string;
  user_data: MetaUserData;
  custom_data?: Record<string, unknown>;
};

type SendResult = { ok: boolean; fbtraceId: string | null; error: string | null };

const nowSeconds = () => Math.floor(Date.now() / 1000);
const nowIso = () => new Date().toISOString();

type SettingsRow = {
  enabled: number;
  pixel_id: string | null;
  access_token: string | null;
  test_event_code: string | null;
  mirror_browser: number;
};

async function readRow(areaId: string): Promise<SettingsRow | null> {
  try {
    const db = await getDb();
    return (await db
      .prepare(
        "SELECT enabled, pixel_id, access_token, test_event_code, mirror_browser FROM meta_capi_settings WHERE area_id = ?",
      )
      .bind(areaId)
      .first()) as SettingsRow | null;
  } catch {
    // Migration ainda não aplicada: sem CAPI.
    return null;
  }
}

/** Configuração para a tela (sem o token: só se existe). */
export async function getCapiSettings(areaId: string): Promise<CapiSettings> {
  const row = await readRow(areaId);
  return {
    enabled: Boolean(row?.enabled),
    pixelId: row?.pixel_id ?? null,
    hasToken: Boolean(row?.access_token),
    testEventCode: row?.test_event_code ?? null,
    mirrorBrowser: Boolean(row?.mirror_browser),
  };
}

/** Pixel a espelhar no navegador (só com a chave ligada e o espelho marcado). */
export async function getMirrorPixel(areaId: string): Promise<string | null> {
  const row = await readRow(areaId);
  return row?.enabled && row.mirror_browser && row.pixel_id && row.access_token ? row.pixel_id : null;
}

/** Config pronta para enviar — null se desligado, incompleto ou área demo. */
async function activeConfig(areaId: string): Promise<ActiveConfig | null> {
  const row = await readRow(areaId);
  if (!row?.enabled || !row.pixel_id || !row.access_token) return null;
  // Área de demonstração tem dados fictícios: nunca vão para a Meta.
  if (await isDemoArea(areaId)) return null;
  try {
    const token = await decryptSecret(row.access_token);
    return { pixelId: row.pixel_id, token, testEventCode: row.test_event_code };
  } catch (err) {
    console.error(`[capi] token ilegível na área ${areaId}:`, err);
    return null;
  }
}

async function post(config: ActiveConfig, events: MetaEvent[]): Promise<SendResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GRAPH_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(config.pixelId)}/events`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          data: events,
          access_token: config.token,
          ...(config.testEventCode ? { test_event_code: config.testEventCode } : {}),
        }),
        signal: controller.signal,
      },
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body: any = await res.json().catch(() => null);
    if (res.ok && body && !body.error) {
      return { ok: true, fbtraceId: body.fbtrace_id ?? null, error: null };
    }
    return {
      ok: false,
      fbtraceId: body?.error?.fbtrace_id ?? null,
      error: body?.error?.error_user_msg || body?.error?.message || `HTTP ${res.status}`,
    };
  } catch (err) {
    const e = err as { name?: string; message?: string };
    return {
      ok: false,
      fbtraceId: null,
      error: e?.name === "AbortError" ? `a Meta não respondeu em ${GRAPH_TIMEOUT_MS / 1000}s` : (e?.message ?? "erro de rede"),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reserva a linha do envio. A unicidade (área, evento, event_id) barra o
 * reenvio: devolve null se esse evento já foi registrado.
 */
async function reserve(row: {
  areaId: string;
  eventName: string;
  eventId: string;
  userId: string | null;
  transactionId: string | null;
  pixelId: string;
  payload: MetaEvent;
  referrer?: string | null;
}): Promise<string | null> {
  const db = await getDb();
  const inserted = (await db
    .prepare(
      `INSERT INTO capi_events (area_id, event_name, event_id, user_id, transaction_id, pixel_id, status, attempts, payload, referrer)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)
       ON CONFLICT (area_id, event_name, event_id) DO NOTHING
       RETURNING id`,
    )
    .bind(
      row.areaId, row.eventName, row.eventId, row.userId, row.transactionId, row.pixelId,
      JSON.stringify(row.payload), row.referrer ?? null,
    )
    .first()) as { id: string } | null;
  return inserted?.id ?? null;
}

async function finish(id: string, result: SendResult, attempts: number, payload?: MetaEvent) {
  const db = await getDb();
  await db
    .prepare(
      `UPDATE capi_events SET status = ?, attempts = ?, error = ?, fbtrace_id = ?, sent_at = ?,
         payload = coalesce(?, payload)
       WHERE id = ?`,
    )
    .bind(
      result.ok ? "sent" : "failed", attempts, result.error, result.fbtraceId,
      result.ok ? nowIso() : null, payload ? JSON.stringify(payload) : null, id,
    )
    .run();
}

async function sendOne(
  areaId: string,
  config: ActiveConfig,
  event: MetaEvent,
  refs: { userId: string | null; transactionId: string | null; referrer?: string | null },
): Promise<void> {
  const id = await reserve({
    areaId,
    eventName: event.event_name,
    eventId: event.event_id,
    userId: refs.userId,
    transactionId: refs.transactionId,
    referrer: refs.referrer ?? null,
    pixelId: config.pixelId,
    payload: event,
  });
  if (!id) return; // já enviado antes (reentrega)
  const result = await post(config, [event]);
  await finish(id, result, 1);
  if (!result.ok) console.warn(`[capi] ${event.event_name} ${event.event_id} falhou: ${result.error}`);
}

// ---------------------------------------------------------------------------
// Eventos da página (track.js → /api/event)
// ---------------------------------------------------------------------------

export type WebEventInput = {
  areaId: string;
  eventName: string;
  eventId: string | null;
  userId: string;
  pageUrl: string | null;
  /** Página de onde a pessoa veio (só fica no registro do painel; não vai para a Meta). */
  referrer?: string | null;
  ip: string | null;
  userAgent: string | null;
  fbp: string | null;
  fbc: string | null;
  region: string | null;
  country: string | null;
};

export async function sendWebEvent(input: WebEventInput): Promise<void> {
  try {
    const metaName = WEB_EVENT_MAP[input.eventName];
    if (!metaName) return;
    const config = await activeConfig(input.areaId);
    if (!config) return;

    // Contato que a própria página informou (formulário → tracker.lead →
    // /api/identify, que grava ANTES de este evento ser enviado). Vai em hash.
    const db = await getDb();
    const visitor = (await db
      .prepare(`SELECT email, telefone, nome FROM visitors WHERE area_id = ? AND user_id = ?`)
      .bind(input.areaId, input.userId)
      .first()) as { email: string | null; telefone: string | null; nome: string | null } | null;

    const event: MetaEvent = {
      event_name: metaName,
      event_time: nowSeconds(),
      event_id: input.eventId || randomUUID(),
      action_source: "website",
      ...(input.pageUrl ? { event_source_url: input.pageUrl } : {}),
      user_data: buildUserData({
        externalId: input.userId,
        email: visitor?.email ?? null,
        phone: visitor?.telefone ?? null,
        fullName: visitor?.nome ?? null,
        ip: input.ip,
        userAgent: input.userAgent,
        fbp: input.fbp,
        fbc: input.fbc,
        state: input.region,
        country: input.country,
      }),
    };
    await sendOne(input.areaId, config, event, { userId: input.userId, transactionId: null, referrer: input.referrer ?? null });
  } catch (err) {
    console.warn("[capi] sendWebEvent:", err);
  }
}

// ---------------------------------------------------------------------------
// Purchase (webhook do checkout, venda aprovada)
// ---------------------------------------------------------------------------

type PurchaseRow = {
  transaction_id: string;
  user_id: string | null;
  email: string | null;
  telefone: string | null;
  produto: string | null;
  valor: number | null;
  moeda: string | null;
  status: string;
  geo_region: string | null;
  geo_country: string | null;
  created_at: string;
};

/**
 * Um Purchase por transação aprovada: comprador do webhook + navegação do
 * visitante ligado à venda (IP, navegador, fbp/fbc, página). event_id =
 * `purchase:<transação>` — webhook reentregue não sai duas vezes.
 */
export async function sendPurchase(
  areaId: string,
  transactionId: string,
  buyerName: string | null,
): Promise<void> {
  try {
    const config = await activeConfig(areaId);
    if (!config) return;

    const db = await getDb();
    const sale = (await db
      .prepare(
        `SELECT transaction_id, user_id, email, telefone, produto, valor, moeda, status,
                geo_region, geo_country, created_at
         FROM purchases WHERE area_id = ? AND transaction_id = ?`,
      )
      .bind(areaId, transactionId)
      .first()) as PurchaseRow | null;
    if (!sale || sale.status !== "approved") return;

    type Visitor = { ip: string | null; user_agent: string | null; nome: string | null; geo_region: string | null; geo_country: string | null };
    type LastEvent = { fbp: string | null; fbc: string | null; page_url: string | null; ip: string | null };
    let visitor: Visitor | null = null;
    let last: LastEvent | null = null;
    if (sale.user_id) {
      [visitor, last] = (await Promise.all([
        db
          .prepare("SELECT ip, user_agent, nome, geo_region, geo_country FROM visitors WHERE area_id = ? AND user_id = ?")
          .bind(areaId, sale.user_id)
          .first(),
        db
          .prepare(
            `SELECT fbp, fbc, page_url, ip FROM events_log
             WHERE area_id = ? AND user_id = ? AND (fbp IS NOT NULL OR fbc IS NOT NULL OR page_url IS NOT NULL)
             ORDER BY created_at DESC LIMIT 1`,
          )
          .bind(areaId, sale.user_id)
          .first(),
      ])) as [Visitor | null, LastEvent | null];
    }

    const input: UserDataInput = {
      email: sale.email,
      phone: sale.telefone,
      fullName: buyerName ?? visitor?.nome ?? null,
      // Geolocalização da visita primeiro; o endereço do webhook nem sempre está certo.
      state: visitor?.geo_region ?? sale.geo_region,
      country: visitor?.geo_country ?? sale.geo_country ?? "br",
      externalId: sale.user_id,
      ip: visitor?.ip ?? last?.ip ?? null,
      userAgent: visitor?.user_agent ?? null,
      fbp: last?.fbp ?? null,
      fbc: last?.fbc ?? null,
    };

    const soldAt = Math.floor(new Date(sale.created_at).getTime() / 1000);
    const now = nowSeconds();
    const value = Math.round(Number(sale.valor ?? 0) * 100) / 100;
    const event: MetaEvent = {
      event_name: "Purchase",
      event_time: Number.isFinite(soldAt) && now - soldAt < MAX_EVENT_AGE_S ? Math.min(soldAt, now) : now,
      event_id: `purchase:${transactionId}`,
      action_source: "website",
      ...(last?.page_url ? { event_source_url: last.page_url } : {}),
      user_data: buildUserData(input),
      custom_data: {
        currency: (sale.moeda || "BRL").toUpperCase(),
        value,
        order_id: transactionId,
        content_type: "product",
        ...(sale.produto
          ? { content_name: sale.produto, content_ids: [sale.produto], contents: [{ id: sale.produto, quantity: 1, item_price: value }] }
          : {}),
      },
    };
    await sendOne(areaId, config, event, { userId: sale.user_id, transactionId });
  } catch (err) {
    console.warn(`[capi] sendPurchase ${transactionId}:`, err);
  }
}

// ---------------------------------------------------------------------------
// Reenvio, leitura e limpeza
// ---------------------------------------------------------------------------

/**
 * Reenvia falhas (e reservas presas há mais de 10 min) dos últimos 7 dias,
 * até 5 tentativas. Com areaId, só aquela área.
 */
export async function retryFailedCapi(areaId?: string): Promise<{ retried: number; sent: number }> {
  const db = await getDb();
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const stale = new Date(Date.now() - 10 * 60_000).toISOString();
  const { results } = await db
    .prepare(
      `SELECT id, area_id, payload, attempts FROM capi_events
       WHERE (status = 'failed' OR (status = 'pending' AND created_at < ?))
         AND attempts < ? AND created_at >= ? ${areaId ? "AND area_id = ?" : ""}
       ORDER BY created_at ASC LIMIT 100`,
    )
    .bind(...(areaId ? [stale, MAX_ATTEMPTS, since, areaId] : [stale, MAX_ATTEMPTS, since]))
    .all();

  const rows = (results ?? []) as { id: string; area_id: string; payload: string | null; attempts: number }[];
  const configs = new Map<string, ActiveConfig | null>();
  let sent = 0;
  for (const row of rows) {
    if (!configs.has(row.area_id)) configs.set(row.area_id, await activeConfig(row.area_id));
    const config = configs.get(row.area_id);
    if (!config || !row.payload) continue;

    let event: MetaEvent;
    try {
      event = JSON.parse(row.payload) as MetaEvent;
    } catch {
      continue;
    }
    if (nowSeconds() - event.event_time > MAX_EVENT_AGE_S) event.event_time = nowSeconds();
    const result = await post(config, [event]);
    if (result.ok) sent += 1;
    await finish(row.id, result, (row.attempts ?? 0) + 1, event);
  }
  return { retried: rows.length, sent };
}

export type CapiEventRow = {
  id: string;
  event_name: string;
  event_id: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
  error: string | null;
  transaction_id: string | null;
  created_at: string;
  /** Página do evento (event_source_url do payload). */
  page_url: string | null;
  /** Origem do visitante (last touch, tabela visitors). */
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  referrer: string | null;
  /** Página de onde veio NESTE evento (null em eventos antigos ou sem referrer). */
  event_referrer: string | null;
};

export type CapiSummary = Record<string, { sent: number; failed: number; pending: number }>;

/** Últimos envios da área e contagem das últimas 24h por evento. */
export async function listCapiEvents(areaId: string, limit = 25): Promise<{ summary: CapiSummary; events: CapiEventRow[] }> {
  try {
    const db = await getDb();
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const [recent, counts] = await Promise.all([
      db
        .prepare(
          `SELECT c.id, c.event_name, c.event_id, c.status, c.attempts, c.error, c.transaction_id,
                  c.created_at,
                  CASE WHEN json_valid(c.payload) THEN json_extract(c.payload, '$.event_source_url') END AS page_url,
                  v.utm_source, v.utm_medium, v.utm_campaign, v.utm_content, v.referrer,
                  c.referrer AS event_referrer
           FROM capi_events c
           LEFT JOIN visitors v ON v.area_id = c.area_id AND v.user_id = c.user_id
           WHERE c.area_id = ? ORDER BY c.created_at DESC LIMIT ?`,
        )
        .bind(areaId, limit)
        .all(),
      db
        .prepare(
          `SELECT event_name, status, count(*) AS n FROM capi_events
           WHERE area_id = ? AND created_at >= ? GROUP BY event_name, status`,
        )
        .bind(areaId, since)
        .all(),
    ]);
    const summary: CapiSummary = {};
    for (const r of (counts.results ?? []) as { event_name: string; status: string; n: number }[]) {
      const s = (summary[r.event_name] ??= { sent: 0, failed: 0, pending: 0 });
      if (r.status === "sent" || r.status === "failed" || r.status === "pending") s[r.status] += Number(r.n);
    }
    return { summary, events: (recent.results ?? []) as CapiEventRow[] };
  } catch {
    return { summary: {}, events: [] };
  }
}

export type CapiEventDetail = {
  eventId: string;
  pixelId: string | null;
  attempts: number;
  sentAt: string | null;
  fbtraceId: string | null;
  error: string | null;
  /** O evento exatamente como foi gravado e enviado em data[] (sem o token). */
  payload: unknown;
};

/** Um envio, para conferir o payload na tela. Sempre filtrado pela área. */
export async function getCapiEventDetail(areaId: string, id: string): Promise<CapiEventDetail | null> {
  const db = await getDb();
  const row = (await db
    .prepare(
      `SELECT event_id, pixel_id, attempts, sent_at, fbtrace_id, error, payload
         FROM capi_events WHERE area_id = ? AND id = ?`,
    )
    .bind(areaId, id)
    .first()) as {
    event_id: string;
    pixel_id: string | null;
    attempts: number;
    sent_at: string | null;
    fbtrace_id: string | null;
    error: string | null;
    payload: string | null;
  } | null;
  if (!row) return null;
  let payload: unknown = null;
  try {
    payload = row.payload ? JSON.parse(row.payload) : null;
  } catch {
    payload = row.payload;
  }
  return {
    eventId: row.event_id,
    pixelId: row.pixel_id,
    attempts: Number(row.attempts),
    sentAt: row.sent_at,
    fbtraceId: row.fbtrace_id,
    error: row.error,
    payload,
  };
}

/** Retenção: o registro dos envios fica 10 dias. */
export async function cleanupCapiEvents(): Promise<void> {
  const db = await getDb();
  const cutoff = new Date(Date.now() - 10 * 86_400_000).toISOString();
  await db.prepare("DELETE FROM capi_events WHERE created_at < ?").bind(cutoff).run();
}
