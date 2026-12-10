import "server-only";

import { createHash } from "node:crypto";

import { getDb } from "@/lib/db/client";
import type { LeadField } from "@/lib/meta/lead-fields";

/**
 * Lead de FORMULÁRIO DO SITE (tracker.lead com `lead`) → aba Leads de /vendas.
 *
 * Vai para a mesma tabela dos leads da Meta (`meta_leads`), com id `site-…`, para
 * aparecer na mesma lista, casar com compra pelo mesmo e-mail/telefone e passar
 * pela mesma mensagem automática de WhatsApp (lead-autosend), com as mesmas
 * travas (1 mensagem por lead, lista de bloqueio, só depois de ligar, < 24 h).
 *
 * Idempotente por visitante + contato: reenviar o formulário com os mesmos dados
 * não cria outro lead nem outra mensagem.
 */

export const SITE_LEAD_PREFIX = "site-";

export type SiteLeadInput = {
  areaId: string;
  userId: string;
  nome: string | null;
  email: string | null;
  telefone: string | null;
  form: string | null;
  pageUrl: string | null;
  answers: Record<string, string | string[]>;
  utmCampaign: string | null;
  utmContent: string | null;
};

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Grava o lead do site. Devolve true se é NOVO (aí vale disparar a mensagem). */
export async function recordSiteLead(input: SiteLeadInput): Promise<boolean> {
  if (!input.email && !input.telefone) return false;

  const id =
    SITE_LEAD_PREFIX +
    createHash("sha256")
      .update(`${input.areaId}|${input.userId}|${input.email ?? ""}|${input.telefone ?? ""}`)
      .digest("hex")
      .slice(0, 24);

  const fields: LeadField[] = [
    ...(input.nome ? [{ name: "full_name", values: [input.nome] }] : []),
    ...(input.email ? [{ name: "email", values: [input.email] }] : []),
    ...(input.telefone ? [{ name: "phone_number", values: [input.telefone] }] : []),
  ];
  for (const [name, raw] of Object.entries(input.answers)) {
    const values = (Array.isArray(raw) ? raw : [raw]).map((v) => v.trim()).filter(Boolean);
    if (values.length) fields.push({ name, values });
  }
  const host = hostOf(input.pageUrl);
  if (host) fields.push({ name: "pagina", values: [input.pageUrl!.slice(0, 500)] });

  // ad_id só quando a utm_content é um id numérico de anúncio (mesma regra dos webhooks).
  const adId = input.utmContent && /^\d{5,25}$/.test(input.utmContent) ? input.utmContent : null;

  const db = await getDb();
  const out = (await db
    .prepare(
      `INSERT INTO meta_leads (id, area_id, ad_id, campaign_name, form_id, nome, email, telefone, field_data, lead_created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT (id) DO NOTHING`,
    )
    .bind(
      id,
      input.areaId,
      adId,
      input.utmCampaign?.slice(0, 255) ?? null,
      `site:${(input.form || host || "formulario").slice(0, 60)}`,
      input.nome?.slice(0, 255) ?? null,
      input.email?.slice(0, 320) ?? null,
      input.telefone?.slice(0, 32) ?? null,
      JSON.stringify(fields),
    )
    .run()) as { meta?: { changes?: number } };
  return (out.meta?.changes ?? 0) > 0;
}
