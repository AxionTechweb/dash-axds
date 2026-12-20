import { after } from "next/server";
import { z } from "zod";

import { botReason } from "@/lib/bots";

import { sendWebEvent } from "@/lib/capi";

import {
  clippedText,
  guardCapture,
  handlePreflight,
  json,
  metaCookie,
  norm,
  tokenFrom,
} from "@/lib/capture";
import { isValidVisitorId } from "@/lib/ids";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/event — registra um evento (page_view, initiate_checkout, ...).
 *
 * Público (chamado pelo snippet). Apenas GRAVA em events_log, enriquecendo com
 * os dados do visitante quando o payload não trouxer. Se a área ligou a API de
 * Conversões da Meta (Integrações), o evento TAMBÉM sai para a Meta — depois
 * da resposta, sem atrasar a página. Desligada, nada sai daqui.
 */

export const dynamic = "force-dynamic";

const EventSchema = z.object({
  a: z.string().max(128).optional(),
  userId: z.string().max(64),
  // Nome do evento: minúsculas, números e underscore.
  eventName: z.string().regex(/^[a-z0-9_]{1,40}$/, "evento inválido"),
  utm_source: clippedText(255),
  utm_medium: clippedText(255),
  utm_campaign: clippedText(255),
  utm_term: clippedText(255),
  utm_content: clippedText(255),
  // URL da página onde o evento aconteceu, e os cookies próprios da Meta
  // (_fbp/_fbc) — mandados por captura via GTM que não usa o track.js.
  page_url: clippedText(2048),
  // Página de onde a pessoa veio (document.referrer no momento do evento).
  referrer: clippedText(2048),
  fbp: metaCookie(),
  fbc: metaCookie(),
  // Id do evento gerado na página: o mesmo no pixel do navegador e na CAPI,
  // para a Meta deduplicar.
  event_id: z.string().regex(/^[A-Za-z0-9_.:-]{8,64}$/).optional().nullable(),
});

export async function OPTIONS(request: Request) {
  return handlePreflight(request);
}

export async function POST(request: Request) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const parsed = EventSchema.safeParse(raw);
  if (!parsed.success) {
    return json({ error: "invalid_payload" }, 400);
  }
  const body = parsed.data;

  if (!isValidVisitorId(body.userId)) {
    return json({ error: "invalid_user_id" }, 400);
  }

  const token = tokenFrom(request, body);
  // Limite mais folgado que o identify: uma sessão gera vários eventos.
  const guard = await guardCapture(request, token, "event", 300, 60);
  if (!guard.ok) return guard.response;

  const { area, ctx, headers } = guard;

  // Robô (revisão da Meta, centro de dados): não grava e não manda para a CAPI.
  if (botReason(guard.ctx)) return json({ ok: true, ignored: "bot" }, 200, headers);

  const admin = createAdminClient();
  const { error } = await admin.rpc("log_event", {
    p_area_id: area.id,
    p_user_id: body.userId,
    p_event_name: body.eventName,
    p_utm_source: norm(body.utm_source),
    p_utm_medium: norm(body.utm_medium),
    p_utm_campaign: norm(body.utm_campaign),
    p_utm_term: norm(body.utm_term),
    p_utm_content: norm(body.utm_content),
    p_ip: ctx.ip,
    p_geo_country: ctx.geoCountry,
    p_geo_region: ctx.geoRegion,
    p_geo_city: ctx.geoCity,
    p_page_url: norm(body.page_url),
    p_referrer: norm(body.referrer),
    p_fbp: norm(body.fbp),
    p_fbc: norm(body.fbc),
  });

  if (error) {
    console.error("[event] falha ao gravar evento:", error);
    return json({ error: "storage_error" }, 500, headers);
  }

  after(() =>
    sendWebEvent({
      areaId: area.id,
      eventName: body.eventName,
      eventId: norm(body.event_id),
      userId: body.userId,
      pageUrl: norm(body.page_url),
      referrer: norm(body.referrer),
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      fbp: norm(body.fbp),
      fbc: norm(body.fbc),
      region: ctx.geoRegion,
      country: ctx.geoCountry,
    }),
  );

  return json({ ok: true }, 200, headers);
}
