import "server-only";

import { getDb } from "@/lib/db/client";
import { sendEmail } from "@/lib/email/send";
import { createAdminClient } from "@/lib/supabase/admin";

import { accessKey, accessSignal, productMatches } from "./product-access-model";
import { activate, type SubRow } from "./service";

/**
 * Acesso ao painel por venda de checkout (ex.: PagTrust "Plano Free Hands").
 * Chamado pelo webhook de compra DEPOIS de gravar a venda. Regras em
 * billing_access_rules (Admin › Cobrança); a ativação é a mesma do Asaas.
 */

export type AccessRule = {
  id: string;
  area_id: string;
  plataforma: string;
  produto: string;
  boas_vindas: string | null;
  ativo: number;
  created_at: string;
};

export async function listAccessRules(): Promise<AccessRule[]> {
  const db = await getDb();
  const r = await db.prepare("SELECT * FROM billing_access_rules ORDER BY created_at").all();
  return (r.results ?? []) as AccessRule[];
}

export type SaleForAccess = {
  areaId: string;
  plataforma: string;
  status: string;
  rawStatus: string | null;
  rawEvent: string | null;
  produto: string | null;
  email: string | null;
  nome: string | null;
  telefone: string | null;
  valor: number | null;
  metodo: string | null;
  transactionId: string | null;
};

const nowIso = () => new Date().toISOString();

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function audit(areaId: string | null, action: string, targetId: string | null, details: Record<string, unknown>) {
  try {
    await createAdminClient().from("audit_log").insert({
      area_id: areaId,
      actor_email: null,
      action,
      target_type: "subscription",
      target_id: targetId,
      details,
    });
  } catch {
    /* auditoria não derruba o webhook */
  }
}

export async function applySaleAccess(sale: SaleForAccess): Promise<void> {
  const email = sale.email?.trim().toLowerCase();
  if (!email || !sale.produto) return;
  const signal = accessSignal(sale.status, sale.rawStatus, sale.rawEvent);
  if (signal === "ignore") return;

  const db = await getDb();
  const rules = ((
    await db
      .prepare("SELECT * FROM billing_access_rules WHERE area_id = ? AND plataforma = ? AND ativo = 1")
      .bind(sale.areaId, sale.plataforma)
      .all()
  ).results ?? []) as AccessRule[];

  for (const rule of rules.filter((r) => productMatches(sale.produto, r.produto))) {
    try {
      await applyRule(rule, sale, email, signal);
    } catch (e) {
      console.error("[billing/product-access] falha:", e);
      await audit(sale.areaId, "billing.access_error", null, {
        regra: rule.id,
        email,
        erro: e instanceof Error ? e.message.slice(0, 300) : String(e),
      });
    }
  }
}

async function applyRule(rule: AccessRule, sale: SaleForAccess, email: string, signal: "paid" | "cancel" | "late") {
  const db = await getDb();
  const key = accessKey(sale.plataforma, rule.id, email);
  const select = () =>
    db
      .prepare(
        "SELECT id, nome, empresa, email, plano_nome, status, area_id, user_id FROM billing_subscriptions WHERE asaas_subscription_id = ?",
      )
      .bind(key)
      .first() as Promise<SubRow | null>;

  let sub = await select();

  if (signal === "paid") {
    let nova = false;
    if (!sub) {
      const forma = /cart|card|credit/i.test(sale.metodo ?? "") ? "cartao" : "pix_boleto";
      const r = await db
        .prepare(
          `INSERT INTO billing_subscriptions
             (plano_nome, valor, ambiente, nome, email, cpf_cnpj, telefone, forma, asaas_customer_id,
              asaas_subscription_id, status, last_payment_at, origem, rule_id)
           VALUES (?, ?, 'producao', ?, ?, '', ?, ?, '', ?, 'active', ?, ?, ?)
           ON CONFLICT (asaas_subscription_id) DO NOTHING RETURNING id`,
        )
        .bind(
          sale.produto,
          sale.valor ?? 0,
          (sale.nome || email.split("@")[0]).slice(0, 120),
          email,
          sale.telefone,
          forma,
          key,
          nowIso(),
          sale.plataforma,
          rule.id,
        )
        .first();
      nova = Boolean(r);
      sub = await select();
      if (!sub) return;
    } else {
      await db
        .prepare(
          `UPDATE billing_subscriptions SET status = 'active', overdue_since = NULL, last_payment_at = ?,
             valor = coalesce(?, valor), updated_at = ? WHERE id = ?`,
        )
        .bind(nowIso(), sale.valor, nowIso(), sub.id)
        .run();
    }
    if (!sub.area_id || !sub.user_id) await activate(sub);
    // Reenvio da mesma venda (APPROVED → COMPLETE) não vira outra linha de auditoria.
    if (nova || sub.status !== "active") await audit(sale.areaId, nova ? "billing.access_grant" : "billing.access_renew", sub.id, {
      plataforma: sale.plataforma,
      produto: sale.produto,
      email,
      transacao: sale.transactionId,
    });
    if (nova && rule.boas_vindas?.trim()) {
      const texto = rule.boas_vindas.trim();
      await sendEmail({
        to: email,
        subject: `Seu acesso: ${sale.produto}`,
        html: `<p>${escapeHtml(texto).replace(/\n/g, "<br>")}</p>`,
        text: texto,
      }).catch((e) => console.error("[billing/product-access] boas-vindas:", e));
    }
    return;
  }

  if (!sub) return;

  if (signal === "cancel") {
    await db
      .prepare("UPDATE billing_subscriptions SET status = 'canceled', updated_at = ? WHERE id = ?")
      .bind(nowIso(), sub.id)
      .run();
    await audit(sale.areaId, "billing.access_cancel", sub.id, { email, transacao: sale.transactionId, status: sale.status });
    return;
  }

  // late: só marca quem está ativo; a tolerância conta de overdue_since.
  await db
    .prepare(
      `UPDATE billing_subscriptions SET status = 'overdue', overdue_since = coalesce(overdue_since, ?), updated_at = ?
        WHERE id = ? AND status = 'active'`,
    )
    .bind(nowIso(), nowIso(), sub.id)
    .run();
}
