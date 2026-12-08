import "server-only";

import { getDb } from "@/lib/db/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWhatsappIntegration, sendWhatsappMessageTo } from "@/lib/whatsapp/client";

import { customAnswers, parseFieldData, phoneKey } from "./lead-fields";
import {
  composeLeadMessage,
  parseFragments,
  whatsappNumber,
  type LeadFragments,
} from "./lead-message";

/**
 * Mensagem automática de WhatsApp (Evolution) para cada lead NOVO de
 * formulário da Meta. Chamado pelo webhook "leadgen" (na hora) e pelo cron de
 * hora em hora (rede de segurança) — os dois passam por aqui, e a trava
 * `lead_auto_messages` (1 linha por lead) garante uma mensagem só.
 *
 * Regras de segurança:
 *   - nasce DESLIGADA; só leads criados depois de ligar (enabled_at);
 *   - nunca lead com mais de 24 h (um backfill não vira disparo em massa);
 *   - respeita a lista de bloqueio (wa_optouts);
 *   - sem WhatsApp conectado na área, não registra nada (tenta na próxima).
 */

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_PER_RUN = 20;

export type LeadMessageSettings = {
  enabled: boolean;
  enabledAt: string | null;
  template: string;
  fragments: LeadFragments;
};

export async function getLeadMessageSettings(areaId: string): Promise<LeadMessageSettings> {
  const db = await getDb();
  const row = (await db
    .prepare(`SELECT enabled, enabled_at, template, fragments FROM lead_message_settings WHERE area_id = ?`)
    .bind(areaId)
    .first()) as { enabled: number; enabled_at: string | null; template: string | null; fragments: string } | null;
  return {
    enabled: Boolean(row?.enabled),
    enabledAt: row?.enabled_at ?? null,
    template: row?.template ?? "",
    fragments: parseFragments(row?.fragments ?? "{}"),
  };
}

type PendingLead = {
  id: string;
  nome: string | null;
  telefone: string | null;
  campaign_name: string | null;
  adset_name: string | null;
  ad_name: string | null;
  lead_created_at: string;
  field_data: string | null;
};

export async function sendPendingLeadMessages(
  areaId: string,
): Promise<{ sent: number; failed: number; skipped: number }> {
  const result = { sent: 0, failed: 0, skipped: 0 };
  const settings = await getLeadMessageSettings(areaId);
  if (!settings.enabled || !settings.enabledAt || !settings.template.trim()) return result;

  const db = await getDb();
  const minAge = new Date(Date.now() - MAX_AGE_MS).toISOString();
  const since = settings.enabledAt > minAge ? settings.enabledAt : minAge;
  const { results } = await db
    .prepare(
      `SELECT l.id, l.nome, l.telefone, l.campaign_name, l.adset_name, l.ad_name,
              l.lead_created_at, l.field_data
       FROM meta_leads l
       LEFT JOIN lead_auto_messages m ON m.lead_id = l.id
       WHERE l.area_id = ? AND m.lead_id IS NULL AND l.lead_created_at >= ?
       ORDER BY l.lead_created_at
       LIMIT ${MAX_PER_RUN}`,
    )
    .bind(areaId, since)
    .all();
  const leads = (results ?? []) as PendingLead[];
  if (leads.length === 0) return result;

  const integration = await getWhatsappIntegration(areaId);
  if (!integration) {
    console.error(`[lead-autosend] área ${areaId} sem WhatsApp (Evolution) conectado — nada enviado`);
    return result;
  }

  const { results: optoutRows } = await db
    .prepare(`SELECT telefone FROM wa_optouts WHERE area_id = ?`)
    .bind(areaId)
    .all();
  const blocked = new Set(
    ((optoutRows ?? []) as { telefone: string }[])
      .map((o) => phoneKey(o.telefone))
      .filter((v): v is string => Boolean(v)),
  );

  for (const lead of leads) {
    // Trava: quem inserir primeiro manda; o outro caminho (cron/webhook) pula.
    const claimed = await db
      .prepare(
        `INSERT INTO lead_auto_messages (lead_id, area_id, status) VALUES (?, ?, 'sending')
         ON CONFLICT (lead_id) DO NOTHING RETURNING lead_id`,
      )
      .bind(lead.id, areaId)
      .first();
    if (!claimed) continue;

    const finish = (status: "sent" | "failed" | "skipped", reason: string | null, number: string | null, message: string | null) =>
      db
        .prepare(
          `UPDATE lead_auto_messages SET status = ?, reason = ?, telefone = ?, message = ?,
             sent_at = CASE WHEN ? = 'sent' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') END
           WHERE lead_id = ?`,
        )
        .bind(status, reason, number, message, status, lead.id)
        .run();

    const number = whatsappNumber(lead.telefone);
    if (!number) {
      await finish("skipped", "lead sem telefone válido", null, null);
      result.skipped++;
      continue;
    }
    if (blocked.has(phoneKey(number) ?? "")) {
      await finish("skipped", "número na lista de bloqueio", number, null);
      result.skipped++;
      continue;
    }

    const message = composeLeadMessage(settings.template, settings.fragments, {
      ...lead,
      field_data: parseFieldData(safeJson(lead.field_data)),
    });
    if (!message) {
      await finish("skipped", "mensagem vazia", number, null);
      result.skipped++;
      continue;
    }

    const sent = await sendWhatsappMessageTo(integration, number, message);
    await finish(sent.ok ? "sent" : "failed", sent.error, number, message);
    if (sent.ok) result.sent++;
    else result.failed++;

    await audit(areaId, lead.id, sent.ok ? "lead.auto_message_sent" : "lead.auto_message_failed", {
      error: sent.error,
    });
  }

  return result;
}

function safeJson(raw: string | null): unknown {
  try {
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

async function audit(areaId: string, leadId: string, action: string, details: Record<string, unknown>) {
  try {
    await createAdminClient().from("audit_log").insert({
      area_id: areaId,
      actor_email: null,
      action,
      target_type: "meta_lead",
      target_id: leadId,
      details,
    });
  } catch {
    // auditoria não derruba o envio
  }
}

// ---------------------------------------------------------------------------
// Para a tela de configuração
// ---------------------------------------------------------------------------

/** Perguntas e respostas que já apareceram nos leads da área (para as frases). */
export type LeadQuestion = { question: string; answers: { value: string; count: number }[] };

export async function getLeadQuestionCatalog(areaId: string): Promise<LeadQuestion[]> {
  const db = await getDb();
  const { results } = await db
    .prepare(`SELECT field_data FROM meta_leads WHERE area_id = ? ORDER BY lead_created_at DESC LIMIT 500`)
    .bind(areaId)
    .all();
  const catalog = new Map<string, Map<string, number>>();
  for (const row of (results ?? []) as { field_data: string | null }[]) {
    for (const field of customAnswers(parseFieldData(safeJson(row.field_data)))) {
      const answers = catalog.get(field.name) ?? new Map<string, number>();
      for (const value of field.values) answers.set(value, (answers.get(value) ?? 0) + 1);
      catalog.set(field.name, answers);
    }
  }
  return [...catalog.entries()].map(([question, answers]) => ({
    question,
    answers: [...answers.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([value, count]) => ({ value, count })),
  }));
}

export type LeadMessageLogRow = {
  leadId: string;
  nome: string | null;
  status: "sending" | "sent" | "failed" | "skipped";
  reason: string | null;
  createdAt: string;
};

export async function listLeadMessageLog(areaId: string): Promise<LeadMessageLogRow[]> {
  const db = await getDb();
  const { results } = await db
    .prepare(
      `SELECT m.lead_id, l.nome, m.status, m.reason, m.created_at
       FROM lead_auto_messages m LEFT JOIN meta_leads l ON l.id = m.lead_id
       WHERE m.area_id = ? ORDER BY m.created_at DESC LIMIT 15`,
    )
    .bind(areaId)
    .all();
  return ((results ?? []) as { lead_id: string; nome: string | null; status: LeadMessageLogRow["status"]; reason: string | null; created_at: string }[]).map(
    (r) => ({ leadId: r.lead_id, nome: r.nome, status: r.status, reason: r.reason, createdAt: r.created_at }),
  );
}

/** Lead mais recente, para a prévia da mensagem no painel. */
export async function getLatestLeadForPreview(areaId: string) {
  const db = await getDb();
  const row = (await db
    .prepare(
      `SELECT nome, campaign_name, adset_name, ad_name, lead_created_at, field_data
       FROM meta_leads WHERE area_id = ? ORDER BY lead_created_at DESC LIMIT 1`,
    )
    .bind(areaId)
    .first()) as Omit<PendingLead, "id" | "telefone"> | null;
  if (!row) return null;
  return { ...row, field_data: parseFieldData(safeJson(row.field_data)) };
}
