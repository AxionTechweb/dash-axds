import { after } from "next/server";
import { z } from "zod";

import { botReason } from "@/lib/bots";

import {
  clippedText,
  guardCapture,
  handlePreflight,
  json,
  norm,
  tokenFrom,
} from "@/lib/capture";
import { getMirrorPixel } from "@/lib/capi";
import { isHeatmapEnabled } from "@/lib/heatmap";
import { isValidVisitorId, newVisitorId } from "@/lib/ids";
import { sendPendingLeadMessages } from "@/lib/meta/lead-autosend";
import { enqueueDispatch, processDispatchQueue } from "@/lib/meta-wa/dispatch";
import { rateLimit } from "@/lib/rate-limit";
import { getSessionParam, getUtmUrl } from "@/lib/session-url";
import { recordSiteLead } from "@/lib/site-leads";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/identify — UPSERT do visitante.
 *
 * Público (chamado pelo snippet em outros domínios). Apenas GRAVA no banco:
 * nada é enviado para Meta, GA4 ou qualquer plataforma externa.
 *
 * O IP real, o user-agent e o GEO são derivados no SERVIDOR (headers), nunca
 * confiando no que o cliente mandar.
 */

export const dynamic = "force-dynamic";

const IdentifySchema = z.object({
  a: z.string().max(128).optional(),
  userId: z.string().max(64).optional().nullable(),
  email: z.string().max(320).optional().nullable(),
  telefone: z.string().max(32).optional().nullable(),
  nome: z.string().max(120).optional().nullable(),
  utm_source: clippedText(255),
  utm_medium: clippedText(255),
  utm_campaign: clippedText(255),
  utm_term: clippedText(255),
  utm_content: clippedText(255),
  referrer: clippedText(2048),
  // Envio de FORMULÁRIO do site (tracker.lead): vira lead na aba Leads.
  lead: z
    .object({
      form: z.string().max(60).optional().nullable(),
      page: z.string().max(2048).optional().nullable(),
      answers: z
        .record(z.string().max(60), z.union([z.string().max(500), z.array(z.string().max(200)).max(20)]))
        .refine((r) => Object.keys(r).length <= 20, "respostas demais")
        .optional(),
    })
    .optional()
    .nullable(),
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

  const parsed = IdentifySchema.safeParse(raw);
  if (!parsed.success) {
    return json({ error: "invalid_payload" }, 400);
  }
  const body = parsed.data;

  const token = tokenFrom(request, body);
  const guard = await guardCapture(request, token, "identify", 120, 60);
  if (!guard.ok) return guard.response;

  const { area, ctx, headers } = guard;

  // Robô (revisão da Meta, centro de dados) não vira visitante. Quem mandou
  // contato/formulário passa mesmo assim: um lead real atrás de VPN não se perde.
  const bot = botReason(ctx);
  if (bot && !norm(body.email) && !norm(body.telefone) && !body.lead) {
    return json({ ok: true, ignored: "bot" }, 200, headers);
  }

  // Aceita o id vindo do cliente só se tiver o formato esperado; senão gera.
  const incoming = norm(body.userId);
  const userId =
    incoming && isValidVisitorId(incoming) ? incoming : newVisitorId();

  // E-mail com formato inválido não é gravado: ele é reutilizado em consultas
  // e mensagens depois, então só entra o que parece e-mail de verdade.
  const rawEmail = norm(body.email);
  const email = rawEmail && /^[^\s@,()]+@[^\s@,()]+\.[^\s@,()]+$/.test(rawEmail) ? rawEmail : null;

  const admin = createAdminClient();
  const { error } = await admin.rpc("identify_visitor", {
    p_area_id: area.id,
    p_user_id: userId,
    p_email: email,
    p_telefone: norm(body.telefone),
    p_nome: norm(body.nome),
    p_utm_source: norm(body.utm_source),
    p_utm_medium: norm(body.utm_medium),
    p_utm_campaign: norm(body.utm_campaign),
    p_utm_term: norm(body.utm_term),
    p_utm_content: norm(body.utm_content),
    p_referrer: norm(body.referrer),
    p_ip: ctx.ip,
    p_user_agent: ctx.userAgent,
    p_geo_country: ctx.geoCountry,
    p_geo_region: ctx.geoRegion,
    p_geo_city: ctx.geoCity,
  });

  if (error) {
    console.error("[identify] falha ao gravar visitante:", error);
    return json({ error: "storage_error" }, 500, headers);
  }

  // Follow-up de lead pela API oficial da Meta: só enfileira (regra desligada
  // = no-op). O envio confere de novo, na hora, se a pessoa já comprou.
  const telefone = norm(body.telefone);
  if (telefone) {
    after(async () => {
      const ready = await enqueueDispatch({
        areaId: area.id,
        trigger: "lead",
        sourceRef: userId,
        telefone,
        context: { nome: norm(body.nome), email },
      });
      if (ready) await processDispatchQueue({ areaId: area.id, limit: 20, maxMs: 20_000 });
    });
  }

  // Formulário do site → lead na aba Leads + mensagem automática de WhatsApp
  // (a mesma dos leads da Meta, se estiver ligada). Só de NAVEGADOR (Origin de
  // domínio permitido) e com limite: sem isso, um script poderia usar este
  // endpoint para o WhatsApp da área disparar para números aleatórios.
  if (body.lead && (email || telefone) && request.headers.get("origin")) {
    const ip = ctx.ip ?? "unknown";
    const okIp = await rateLimit(`site_lead:${token}:${ip}`, 5, 3600);
    const okArea = okIp && (await rateLimit(`site_lead_area:${token}`, 60, 3600));
    if (okIp && okArea) {
      const isNew = await recordSiteLead({
        areaId: area.id,
        userId,
        nome: norm(body.nome),
        email,
        telefone,
        form: norm(body.lead.form),
        pageUrl: norm(body.lead.page),
        answers: body.lead.answers ?? {},
        utmCampaign: norm(body.utm_campaign),
        utmContent: norm(body.utm_content),
      }).catch((err) => {
        console.error("[identify] falha ao gravar lead do site:", err);
        return false;
      });
      if (isNew) after(() => sendPendingLeadMessages(area.id).then(() => undefined));
    } else {
      console.warn(`[identify] lead do site acima do limite (área ${area.id})`);
    }
  }

  // Espelho no navegador (opcional): o track.js dispara no pixel com o mesmo
  // event_id da CAPI. Só vem quando a chave da Meta está LIGADA.
  // Mapa de calor: com a coleta ligada na área, o track.js passa a medir a página.
  // Id do visitante na URL: só nas áreas que definiram o parâmetro (Configurações).
  const [pixel, heat, sessionParam, utmUrl] = await Promise.all([
    getMirrorPixel(area.id),
    isHeatmapEnabled(area.id),
    getSessionParam(area.id),
    getUtmUrl(area.id),
  ]);
  return json(
    {
      userId,
      ...(pixel ? { pixel } : {}),
      ...(heat ? { heat: true } : {}),
      ...(sessionParam ? { sessionParam } : {}),
      // UTMs na URL e nos links: o track.js guarda o valor para as próximas páginas.
      utmUrl,
      // Compatibilidade com track.js antigo em cache (só sabia session_id).
      ...(sessionParam === "session_id" ? { sessionUrl: true } : {}),
    },
    200,
    headers,
  );
}
