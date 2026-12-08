import { createHmac } from "node:crypto";

import { after } from "next/server";

import { json } from "@/lib/capture";
import { sendPendingLeadMessages } from "@/lib/meta/lead-autosend";
import { ingestLeadById } from "@/lib/meta/leads";
import { recordLeadgenEvent, resolveLeadgenArea } from "@/lib/meta/leadgen-webhook";
import { rateLimit } from "@/lib/rate-limit";
import { safeEqual } from "@/lib/webhooks/parse";

/**
 * /api/webhook/meta-leads?a=<public_token_da_area>
 *
 * Webhook "leadgen" da Meta (Lead Ads). A rota estática tem precedência sobre
 * /api/webhook/[plataforma], então não colide com os checkouts.
 *
 * GET  — handshake: confere hub.verify_token e devolve hub.challenge.
 * POST — confere X-Hub-Signature-256 (HMAC do corpo com o App Secret), responde
 *        200 na hora e, depois da resposta, busca cada lead na Graph API, grava
 *        em meta_leads e dispara a mensagem automática (se ligada).
 *
 * O token na URL só ROTEIA para a área; quem autentica é a assinatura da Meta.
 * A Meta reentrega por até 36 h — a gravação é idempotente pelo leadgen_id e a
 * mensagem tem trava própria, então reentrega não duplica nada.
 */

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("a") ?? "";
  const area = token ? await resolveLeadgenArea(token) : null;
  const mode = url.searchParams.get("hub.mode");
  const verify = url.searchParams.get("hub.verify_token") ?? "";
  const challenge = url.searchParams.get("hub.challenge") ?? "";

  if (!area?.verifyToken || mode !== "subscribe" || !safeEqual(verify, area.verifyToken)) {
    return new Response("forbidden", { status: 403 });
  }
  return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
}

type LeadgenPayload = {
  object?: string;
  entry?: { changes?: { field?: string; value?: { leadgen_id?: string | number } }[] }[];
};

export async function POST(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("a") ?? "";
  const area = token ? await resolveLeadgenArea(token) : null;
  if (!area) return json({ error: "unknown_area" }, 404);
  if (!area.appSecret) return json({ error: "not_configured" }, 401);

  const ip = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for") ?? "?";
  if (!(await rateLimit(`leadgen:${area.areaId}:${ip}`, 300, 60))) {
    return json({ error: "rate_limited" }, 429);
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-hub-signature-256") ?? "";
  const expected = `sha256=${createHmac("sha256", area.appSecret).update(rawBody, "utf8").digest("hex")}`;
  if (!safeEqual(signature, expected)) {
    console.error("[webhook/meta-leads] assinatura inválida");
    return json({ error: "invalid_signature" }, 401);
  }

  let payload: LeadgenPayload;
  try {
    payload = JSON.parse(rawBody) as LeadgenPayload;
  } catch {
    return json({ ok: true, ignored: "invalid_json" }, 200);
  }

  const leadIds = new Set<string>();
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const id = change.value?.leadgen_id;
      if (change.field === "leadgen" && id != null) leadIds.add(String(id));
    }
  }
  if (leadIds.size === 0) return json({ ok: true, ignored: "no_leadgen" }, 200);

  after(async () => {
    const errors: string[] = [];
    for (const id of leadIds) {
      try {
        const res = await ingestLeadById(area.areaId, id);
        if (res.error) errors.push(res.error);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : "falha ao gravar lead");
      }
    }
    try {
      await sendPendingLeadMessages(area.areaId);
    } catch (err) {
      console.error("[webhook/meta-leads] falha na mensagem automática:", err);
    }
    await recordLeadgenEvent(area.areaId, errors[0] ?? null).catch(() => undefined);
  });

  return json({ ok: true }, 200);
}
