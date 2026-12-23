import "server-only";

import { encryptSecret, decryptSecret } from "@/lib/crypto";
import { sha256Hex } from "@/lib/db/auth";
import { getDb } from "@/lib/db/client";
import { siteUrl } from "@/lib/email/send";
import { createAdminClient } from "@/lib/supabase/admin";

import { ambienteDaChave, asaas, erroAsaas, WEBHOOK_EVENTS, type AsaasAmbiente } from "./asaas";

/** Dias de atraso tolerados antes de cortar o acesso do cliente. */
export const OVERDUE_GRACE_DAYS = 5;

const nowIso = () => new Date().toISOString();

/* ------------------------------------------------------------ config */

export type BillingConfig = {
  ambiente: AsaasAmbiente | null;
  contaNome: string | null;
  conectado: boolean;
  erro: string | null;
};

type SettingsRow = {
  api_key: string | null;
  ambiente: AsaasAmbiente | null;
  webhook_id: string | null;
  webhook_token_hash: string | null;
  conta_nome: string | null;
  erro: string | null;
};

async function settingsRow(): Promise<SettingsRow | null> {
  const db = await getDb();
  return (await db.prepare("SELECT * FROM billing_settings WHERE id = 1").first()) as SettingsRow | null;
}

export async function getBillingConfig(): Promise<BillingConfig> {
  const s = await settingsRow();
  return {
    ambiente: s?.ambiente ?? null,
    contaNome: s?.conta_nome ?? null,
    conectado: Boolean(s?.api_key && s?.webhook_id),
    erro: s?.erro ?? null,
  };
}

async function apiKey(): Promise<string | null> {
  const s = await settingsRow();
  if (!s?.api_key) return null;
  return decryptSecret(s.api_key);
}

function randomToken(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return "whsec_" + [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/**
 * Liga a conta Asaas: confere a chave, cria o webhook da assinatura (token
 * aleatório, guardamos só o hash) e grava a chave cifrada. Trocar a chave
 * apaga o webhook antigo.
 */
export async function connectAsaas(chave: string, email: string | null): Promise<{ error?: string; ok?: string }> {
  chave = chave.trim();
  const ambiente = ambienteDaChave(chave);
  if (!ambiente) return { error: "Chave inválida: tem que começar com $aact_prod_ (produção) ou $aact_hmlg_ (sandbox)." };

  const conta = await asaas(chave, "/myAccount/commercialInfo/");
  if (!conta.ok) {
    return { error: conta.status === 401 ? "O Asaas recusou a chave (401)." : `Não deu pra conferir a chave: ${erroAsaas(conta, `HTTP ${conta.status}`)}` };
  }
  const contaNome = String(conta.d?.companyName ?? conta.d?.name ?? "") || null;

  // Webhook antigo (da chave anterior, se for a mesma conta) sai antes.
  const antigo = await settingsRow();
  if (antigo?.webhook_id && antigo.api_key) {
    const velha = await decryptSecret(antigo.api_key).catch(() => null);
    if (velha) await asaas(velha, `/webhooks/${encodeURIComponent(antigo.webhook_id)}`, "DELETE");
  }

  const token = randomToken();
  const wh = await asaas(chave, "/webhooks", "POST", {
    name: "Painel Axion (assinaturas)",
    url: `${siteUrl()}/api/billing/asaas`,
    email: email ?? undefined,
    enabled: true,
    interrupted: false,
    apiVersion: 3,
    authToken: token,
    sendType: "SEQUENTIALLY",
    events: WEBHOOK_EVENTS,
  });
  if (!wh.ok || !wh.d?.id) {
    return { error: `A chave funciona, mas o Asaas não deixou criar o webhook: ${erroAsaas(wh, `HTTP ${wh.status}`)}` };
  }

  const db = await getDb();
  await db
    .prepare(
      `INSERT INTO billing_settings (id, api_key, ambiente, webhook_id, webhook_token_hash, conta_nome, erro, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, NULL, ?)
       ON CONFLICT (id) DO UPDATE SET api_key = excluded.api_key, ambiente = excluded.ambiente,
         webhook_id = excluded.webhook_id, webhook_token_hash = excluded.webhook_token_hash,
         conta_nome = excluded.conta_nome, erro = NULL, updated_at = excluded.updated_at`,
    )
    .bind(await encryptSecret(chave), ambiente, String(wh.d.id), await sha256Hex(token), contaNome, nowIso())
    .run();

  return { ok: `Asaas ligado (${ambiente === "sandbox" ? "SANDBOX, teste" : "produção"}${contaNome ? ` · ${contaNome}` : ""}).` };
}

export async function disconnectAsaas(): Promise<void> {
  const s = await settingsRow();
  if (s?.webhook_id && s.api_key) {
    const chave = await decryptSecret(s.api_key).catch(() => null);
    if (chave) await asaas(chave, `/webhooks/${encodeURIComponent(s.webhook_id)}`, "DELETE");
  }
  const db = await getDb();
  await db.prepare("DELETE FROM billing_settings WHERE id = 1").run();
}

/* ------------------------------------------------------------ planos */

export type Plan = {
  id: string;
  slug: string;
  nome: string;
  descricao: string | null;
  valor: number;
  ativo: number;
};

export async function listPlans(onlyActive = false): Promise<Plan[]> {
  const db = await getDb();
  const r = await db
    .prepare(`SELECT id, slug, nome, descricao, valor, ativo FROM billing_plans ${onlyActive ? "WHERE ativo = 1" : ""} ORDER BY valor ASC`)
    .all();
  return (r.results ?? []) as Plan[];
}

export async function planBySlug(slug: string): Promise<Plan | null> {
  const db = await getDb();
  return (await db
    .prepare("SELECT id, slug, nome, descricao, valor, ativo FROM billing_plans WHERE slug = ? AND ativo = 1")
    .bind(slug)
    .first()) as Plan | null;
}

/* ------------------------------------------------------- CPF / CNPJ */

export function validCpfCnpj(raw: string): boolean {
  const d = raw.replace(/\D/g, "");
  if (/^(\d)\1+$/.test(d)) return false;
  const digits = d.split("").map(Number);
  if (d.length === 11) {
    for (const len of [9, 10]) {
      let sum = 0;
      for (let i = 0; i < len; i++) sum += digits[i] * (len + 1 - i);
      const dv = ((sum * 10) % 11) % 10;
      if (dv !== digits[len]) return false;
    }
    return true;
  }
  if (d.length === 14) {
    const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const w2 = [6, ...w1];
    for (const w of [w1, w2]) {
      const sum = w.reduce((acc, wi, i) => acc + wi * digits[i], 0);
      const dv = sum % 11 < 2 ? 0 : 11 - (sum % 11);
      if (dv !== digits[w.length]) return false;
    }
    return true;
  }
  return false;
}

/* ------------------------------------------------------- assinar */

export type Payer = {
  nome: string;
  empresa: string | null;
  email: string;
  cpfCnpj: string;
  telefone: string | null;
  forma: "cartao" | "pix_boleto";
};

const todayBRT = () => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);

/**
 * Cria cliente + assinatura mensal no Asaas e devolve a URL da 1ª fatura
 * (tela de pagamento do Asaas). Cartão: o Asaas guarda o cartão e cobra
 * sozinho nos meses seguintes. Pix/boleto: o Asaas manda a fatura todo mês.
 */
export async function startSubscription(plan: Plan, payer: Payer): Promise<{ url?: string; error?: string }> {
  const chave = await apiKey();
  const cfg = await settingsRow();
  if (!chave || !cfg?.ambiente) return { error: "Pagamentos indisponíveis no momento. Fale com a gente." };

  const cpf = payer.cpfCnpj.replace(/\D/g, "");
  const fone = payer.telefone?.replace(/\D/g, "").slice(-11) || undefined;

  // Mesmo CPF/CNPJ reaproveita o cliente no Asaas.
  let customerId = "";
  const busca = await asaas(chave, `/customers?cpfCnpj=${cpf}&limit=1`);
  const achado = (busca.d?.data as { id?: string }[] | undefined)?.[0]?.id;
  if (achado) customerId = String(achado);
  else {
    const c = await asaas(chave, "/customers", "POST", {
      name: payer.nome.slice(0, 100),
      company: payer.empresa?.slice(0, 100) || undefined,
      cpfCnpj: cpf,
      email: payer.email,
      mobilePhone: fone,
      externalReference: "painel-axion",
    });
    if (!c.ok || !c.d?.id) return { error: erroAsaas(c, "Não deu pra cadastrar seus dados no pagamento. Confira o CPF/CNPJ.") };
    customerId = String(c.d.id);
  }

  const sub = await asaas(chave, "/subscriptions", "POST", {
    customer: customerId,
    billingType: payer.forma === "cartao" ? "CREDIT_CARD" : "UNDEFINED",
    value: Math.round(plan.valor * 100) / 100,
    nextDueDate: todayBRT(),
    cycle: "MONTHLY",
    description: `Assinatura ${plan.nome}`.slice(0, 500),
  });
  if (!sub.ok || !sub.d?.id) return { error: erroAsaas(sub, "O pagamento recusou a assinatura. Tente de novo.") };
  const subscriptionId = String(sub.d.id);

  // 1ª cobrança da assinatura → link da tela de pagamento.
  let invoiceUrl: string | null = null;
  for (let i = 0; i < 3 && !invoiceUrl; i++) {
    const pays = await asaas(chave, `/subscriptions/${encodeURIComponent(subscriptionId)}/payments`);
    invoiceUrl = (pays.d?.data as { invoiceUrl?: string }[] | undefined)?.[0]?.invoiceUrl ?? null;
    if (!invoiceUrl) await new Promise((ok) => setTimeout(ok, 800));
  }

  const db = await getDb();
  await db
    .prepare(
      `INSERT INTO billing_subscriptions
        (plan_id, plano_nome, valor, ambiente, nome, empresa, email, cpf_cnpj, telefone, forma,
         asaas_customer_id, asaas_subscription_id, invoice_url, next_due_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      plan.id, plan.nome, plan.valor, cfg.ambiente, payer.nome, payer.empresa, payer.email, cpf,
      fone ?? null, payer.forma, customerId, subscriptionId, invoiceUrl, String(sub.d.nextDueDate ?? todayBRT()),
    )
    .run();

  if (!invoiceUrl) return { error: "Assinatura criada, mas a fatura ainda não saiu. Confira seu e-mail ou tente em 1 minuto." };
  return { url: invoiceUrl };
}

/* ------------------------------------------------- compra avulsa */

export type Buyer = {
  nome: string;
  email: string;
  cpfCnpj: string;
  telefone: string | null;
  forma: "cartao" | "pix";
};

/**
 * Checkout de produto (compra avulsa): cria/acha o cliente no Asaas e uma
 * cobrança única (cartão ou Pix) e devolve a tela de pagamento do Asaas.
 * A venda entra no painel pelo webhook de Integrações › Checkout (Asaas);
 * `ref` vai no externalReference (utm_content=<ad_id>&sck=<visitante>) pra
 * atribuir ao anúncio.
 */
export async function startPayment(
  plan: Plan,
  buyer: Buyer,
  ref: string | null,
): Promise<{ url?: string; error?: string }> {
  const chave = await apiKey();
  if (!chave) return { error: "Pagamentos indisponíveis no momento. Fale com a gente." };

  const cpf = buyer.cpfCnpj.replace(/\D/g, "");
  const fone = buyer.telefone?.replace(/\D/g, "").slice(-11) || undefined;

  // Mesmo CPF/CNPJ reaproveita o cliente no Asaas.
  let customerId = "";
  const busca = await asaas(chave, `/customers?cpfCnpj=${cpf}&limit=1`);
  const achado = (busca.d?.data as { id?: string }[] | undefined)?.[0]?.id;
  if (achado) customerId = String(achado);
  else {
    const c = await asaas(chave, "/customers", "POST", {
      name: buyer.nome.slice(0, 100),
      cpfCnpj: cpf,
      email: buyer.email,
      mobilePhone: fone,
    });
    if (!c.ok || !c.d?.id) return { error: erroAsaas(c, "Não deu pra cadastrar seus dados no pagamento. Confira o CPF/CNPJ.") };
    customerId = String(c.d.id);
  }

  const pay = await asaas(chave, "/payments", "POST", {
    customer: customerId,
    billingType: buyer.forma === "cartao" ? "CREDIT_CARD" : "PIX",
    value: Math.round(plan.valor * 100) / 100,
    dueDate: todayBRT(),
    description: plan.nome.slice(0, 500),
    externalReference: ref || undefined,
  });
  if (!pay.ok || !pay.d?.invoiceUrl) return { error: erroAsaas(pay, "O pagamento recusou a cobrança. Tente de novo.") };
  return { url: String(pay.d.invoiceUrl) };
}

/* --------------------------------------------------------- webhook */

export type SubRow = {
  id: string;
  nome: string;
  empresa: string | null;
  email: string;
  plano_nome: string;
  status: string;
  area_id: string | null;
  user_id: string | null;
};

export async function verifyWebhookToken(token: string | null): Promise<boolean> {
  if (!token) return false;
  const s = await settingsRow();
  if (!s?.webhook_token_hash) return false;
  const a = await sha256Hex(token);
  const b = s.webhook_token_hash;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Processa um evento do Asaas (uma vez só por id). Devolve o que fez, pra log.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function handleAsaasEvent(body: any): Promise<string> {
  const event = String(body?.event ?? "");
  const eventId = String(body?.id ?? "");
  const subscriptionId = String(body?.payment?.subscription ?? body?.subscription?.id ?? "");
  if (!event) return "sem evento";

  const db = await getDb();
  if (eventId) {
    const visto = await db.prepare("SELECT 1 FROM billing_events WHERE id = ?").bind(eventId).first();
    if (visto) return "repetido";
  }
  // Marca como processado só depois de dar certo: se der erro, o Asaas reenvia
  // e a gente tenta de novo (cada passo abaixo é idempotente).
  const result = await applyEvent(event, subscriptionId, body);
  if (eventId) {
    await db
      .prepare("INSERT INTO billing_events (id, event, asaas_subscription_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
      .bind(eventId, event, subscriptionId || null)
      .run();
  }
  return result;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function applyEvent(event: string, subscriptionId: string, body: any): Promise<string> {
  const db = await getDb();
  if (!subscriptionId) return "não é de assinatura";

  const sub = (await db
    .prepare("SELECT id, nome, empresa, email, plano_nome, status, area_id, user_id FROM billing_subscriptions WHERE asaas_subscription_id = ?")
    .bind(subscriptionId)
    .first()) as SubRow | null;
  if (!sub) return "assinatura desconhecida";

  switch (event) {
    case "PAYMENT_CONFIRMED":
    case "PAYMENT_RECEIVED": {
      await db
        .prepare(
          `UPDATE billing_subscriptions SET status = 'active', overdue_since = NULL, last_payment_at = ?,
             next_due_date = coalesce(?, next_due_date), updated_at = ? WHERE id = ?`,
        )
        .bind(nowIso(), body?.payment?.dueDate ?? null, nowIso(), sub.id)
        .run();
      // Sem usuário = ativação que parou no meio: o reenvio do Asaas termina.
      if (!sub.area_id || !sub.user_id) await activate(sub);
      return "ativa";
    }
    case "PAYMENT_OVERDUE":
      await db
        .prepare(
          `UPDATE billing_subscriptions SET status = 'overdue', overdue_since = coalesce(overdue_since, ?), updated_at = ?
            WHERE id = ? AND status <> 'canceled'`,
        )
        .bind(nowIso(), nowIso(), sub.id)
        .run();
      return "atrasada";
    case "PAYMENT_REFUNDED":
    case "SUBSCRIPTION_DELETED":
    case "SUBSCRIPTION_INACTIVATED":
      await db
        .prepare("UPDATE billing_subscriptions SET status = 'canceled', updated_at = ? WHERE id = ?")
        .bind(nowIso(), sub.id)
        .run();
      return "cancelada";
    default:
      return "ignorado";
  }
}

/**
 * 1º pagamento: cria a área do cliente, o usuário (papel cliente) e manda o
 * convite por e-mail. Idempotente: se outra chamada já criou a área, desfaz a
 * duplicada; se a área já existe mas o usuário não, continua dali.
 */
export async function activate(sub: SubRow): Promise<void> {
  const db = await getDb();
  const admin = createAdminClient();

  let areaId = sub.area_id;
  if (!areaId) {
    const nomeArea = (sub.empresa || sub.nome).slice(0, 60);
    const area = (await db
      .prepare("INSERT INTO areas (nome) VALUES (?) RETURNING id")
      .bind(nomeArea)
      .first()) as { id: string };

    const claimed = await db
      .prepare("UPDATE billing_subscriptions SET area_id = ?, updated_at = ? WHERE id = ? AND area_id IS NULL RETURNING id")
      .bind(area.id, nowIso(), sub.id)
      .first();
    if (!claimed) {
      await db.prepare("DELETE FROM areas WHERE id = ?").bind(area.id).run();
      return;
    }
    areaId = area.id;
  }
  await db.prepare("INSERT INTO settings (area_id) VALUES (?) ON CONFLICT DO NOTHING").bind(areaId).run();

  // Convite: cria o usuário (ou acha o existente) e manda o link por e-mail.
  const { data } = await admin.auth.admin.inviteUserByEmail(sub.email);
  let userId = data.user ? String(data.user.id) : null;
  if (!userId) {
    const row = (await db
      .prepare("SELECT id FROM auth_users WHERE email = ? COLLATE NOCASE")
      .bind(sub.email)
      .first()) as { id: string } | null;
    userId = row?.id ?? null;
  }
  if (userId) {
    // Nunca rebaixa admin; quem não tem papel vira cliente.
    await db
      .prepare("UPDATE auth_users SET role = 'cliente' WHERE id = ? AND (role IS NULL OR role <> 'admin')")
      .bind(userId)
      .run();
    await db
      .prepare("INSERT INTO area_members (user_id, area_id) VALUES (?, ?) ON CONFLICT DO NOTHING")
      .bind(userId, areaId)
      .run();
    await db.prepare("UPDATE billing_subscriptions SET user_id = ? WHERE id = ?").bind(userId, sub.id).run();
  }

  await admin.from("audit_log").insert({
    area_id: areaId,
    actor_email: null,
    action: "billing.activate",
    target_type: "subscription",
    target_id: sub.id,
    details: { plano: sub.plano_nome, email: sub.email, convite: Boolean(userId) },
  });
}

/* ------------------------------------------------- corte de acesso */

/**
 * Áreas bloqueadas pela cobrança: assinatura cancelada, ou atrasada há mais de
 * OVERDUE_GRACE_DAYS dias. Área sem assinatura (criada pela equipe) nunca bloqueia.
 */
export async function blockedAreaIds(areaIds: string[]): Promise<Set<string>> {
  if (areaIds.length === 0) return new Set();
  const db = await getDb();
  const limite = new Date(Date.now() - OVERDUE_GRACE_DAYS * 86_400_000).toISOString();
  const r = await db
    .prepare(
      `SELECT area_id FROM billing_subscriptions
        WHERE area_id IN (${areaIds.map(() => "?").join(",")})
          AND (status = 'canceled' OR (status = 'overdue' AND overdue_since < ?))
          AND area_id NOT IN (
            SELECT area_id FROM billing_subscriptions WHERE status IN ('active', 'pending') AND area_id IS NOT NULL
          )`,
    )
    .bind(...areaIds, limite)
    .all();
  return new Set(((r.results ?? []) as { area_id: string }[]).map((x) => x.area_id));
}

/* ------------------------------------------------------ lista admin */

export type SubscriptionListItem = {
  id: string;
  plano_nome: string;
  valor: number;
  ambiente: string;
  nome: string;
  empresa: string | null;
  email: string;
  forma: string;
  status: string;
  overdue_since: string | null;
  last_payment_at: string | null;
  area_id: string | null;
  origem: string | null;
  created_at: string;
};

export async function listSubscriptions(): Promise<SubscriptionListItem[]> {
  const db = await getDb();
  const r = await db
    .prepare(
      `SELECT id, plano_nome, valor, ambiente, nome, empresa, email, forma, status, overdue_since,
              last_payment_at, area_id, origem, created_at
         FROM billing_subscriptions ORDER BY created_at DESC LIMIT 200`,
    )
    .all();
  return (r.results ?? []) as SubscriptionListItem[];
}
