import "server-only";

import { createHash } from "node:crypto";

import { CHECKOUT_PLATFORMS, getPlatform } from "@/lib/checkout/platforms";
import { normalizeHeader, parseCsv, toCsv, type CsvValue } from "@/lib/csv";
import { getDb } from "@/lib/db/client";
import { customAnswers, type LeadField } from "@/lib/meta/lead-fields";
import { getMetaLeads } from "@/lib/meta/leads";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizePaymentMethod, parseMoney } from "@/lib/webhooks/parse";

/**
 * Exportar/importar CSV da aba Vendas (Compras e Leads).
 *
 * O arquivo exportado é o mesmo modelo que a importação aceita (dá para
 * exportar, editar no Excel e importar de volta). A importação SÓ ACRESCENTA:
 * transação/lead que já existe é pulado — nunca sobrescreve o que veio do
 * webhook. Nada importado dispara CAPI, WhatsApp, e-mail ou push.
 */

export const MAX_IMPORT_ROWS = 5000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

const BRT = "America/Sao_Paulo";

/** "DD/MM/AAAA HH:MM:SS" no horário de Brasília (o que a importação lê de volta). */
function brtDateTime(iso: string): string {
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: BRT,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("day")}/${get("month")}/${get("year")} ${get("hour").replace("24", "00")}:${get("minute")}:${get("second")}`;
}

/**
 * Data do CSV → ISO UTC. Aceita ISO com fuso, "AAAA-MM-DD[ HH:MM[:SS]]" e
 * "DD/MM/AAAA[ HH:MM[:SS]]" — sem fuso explícito, é horário de Brasília.
 */
export function parseCsvDate(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(v)) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  let y: string, mo: string, d: string, h: string | undefined, mi: string | undefined, s: string | undefined;
  if (m) {
    [, y, mo, d, h, mi, s] = m;
  } else {
    m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (!m) return null;
    [, d, mo, y, h, mi, s] = m;
  }
  const iso = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}T${(h ?? "0").padStart(2, "0")}:${mi ?? "00"}:${s ?? "00"}.000-03:00`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  // Rejeita 31/02 etc. (o Date "transborda" para o mês seguinte).
  if (brtDateTime(date.toISOString()).slice(0, 10) !== `${d.padStart(2, "0")}/${mo.padStart(2, "0")}/${y}`) return null;
  return date.toISOString();
}

/* ================================================================ COMPRAS */

const STATUS_LABEL: Record<string, string> = {
  approved: "Aprovada",
  pending: "Pendente",
  waiting_payment: "Aguardando pagamento",
  abandoned: "Abandono de checkout",
  refunded: "Reembolsada",
  chargeback: "Chargeback",
  canceled: "Cancelada",
};

const STATUS_FROM_TEXT: Record<string, string> = {
  approved: "approved", aprovada: "approved", aprovado: "approved", pago: "approved", paga: "approved", paid: "approved",
  pending: "pending", pendente: "pending",
  waiting_payment: "waiting_payment", aguardando_pagamento: "waiting_payment",
  abandoned: "abandoned", abandono_de_checkout: "abandoned", abandono: "abandoned",
  refunded: "refunded", reembolsada: "refunded", reembolsado: "refunded",
  chargeback: "chargeback",
  canceled: "canceled", cancelled: "canceled", cancelada: "canceled", cancelado: "canceled",
};

const PURCHASE_HEADERS = [
  "Data", "Transação", "Plataforma", "Status", "Produto", "Valor", "Moeda", "Taxa da plataforma",
  "Forma de pagamento", "E-mail", "Telefone", "ID do anúncio",
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "Match",
];

/** Cabeçalho normalizado → campo. Aceita o modelo exportado e nomes comuns. */
const PURCHASE_ALIASES: Record<string, string> = {
  data: "date", data_da_venda: "date", created_at: "date", date: "date",
  transacao: "transaction", transaction_id: "transaction", codigo_da_venda: "transaction", pedido: "transaction", id_da_transacao: "transaction",
  plataforma: "platform", platform: "platform",
  status: "status",
  produto: "product", produtos: "product", product: "product",
  valor: "value", value: "value", preco: "value", valor_da_venda: "value",
  moeda: "currency", currency: "currency",
  taxa_da_plataforma: "fee", taxa_plataforma: "fee", taxa: "fee",
  forma_de_pagamento: "payment", metodo_de_pagamento: "payment", payment_method: "payment", pagamento: "payment",
  e_mail: "email", email: "email",
  telefone: "phone", phone: "phone", celular: "phone", whatsapp: "phone",
  id_do_anuncio: "ad_id", ad_id: "ad_id",
  utm_source: "utm_source", utm_medium: "utm_medium", utm_campaign: "utm_campaign", utm_term: "utm_term", utm_content: "utm_content",
};

export type PurchaseExportFilters = { from: Date; to: Date; status?: string; plataforma?: string; q?: string };

export async function exportPurchasesCsv(areaId: string, f: PurchaseExportFilters): Promise<{ csv: string; count: number }> {
  const db = await getDb();
  const where = ["area_id = ?", "created_at >= ?", "created_at <= ?"];
  const binds: unknown[] = [areaId, f.from.toISOString(), f.to.toISOString()];
  if (f.status) {
    where.push("status = ?");
    binds.push(f.status);
  }
  if (f.plataforma) {
    where.push("plataforma = ?");
    binds.push(f.plataforma);
  }
  if (f.q) {
    where.push("lower(produto) LIKE ?");
    binds.push(`%${f.q.toLowerCase()}%`);
  }
  const { results } = await db
    .prepare(
      `SELECT created_at, transaction_id, plataforma, status, produto, valor, moeda, taxa_plataforma, payment_method,
              email, telefone, ad_id, utm_source, utm_medium, utm_campaign, utm_term, utm_content, match
         FROM purchases WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT 20000`,
    )
    .bind(...binds)
    .all();
  const rows = (results ?? []) as Record<string, string | number | null>[];
  const body: CsvValue[][] = rows.map((r) => [
    brtDateTime(String(r.created_at)),
    r.transaction_id,
    r.plataforma,
    STATUS_LABEL[String(r.status)] ?? r.status,
    r.produto,
    r.valor === null ? null : Number(r.valor),
    r.moeda,
    r.taxa_plataforma === null ? null : Number(r.taxa_plataforma),
    r.payment_method,
    r.email,
    r.telefone,
    r.ad_id,
    r.utm_source,
    r.utm_medium,
    r.utm_campaign,
    r.utm_term,
    r.utm_content,
    r.match,
  ]);
  return { csv: toCsv([PURCHASE_HEADERS, ...body]), count: rows.length };
}

export function purchaseTemplateCsv(): string {
  return toCsv([
    PURCHASE_HEADERS,
    ["08/12/2026 16:43:13", "PEDIDO-123", "pagtrust", "Aprovada", "Produto exemplo", 297, "BRL", 16.47, "PIX", "cliente@exemplo.com", "5511999990000", "", "", "", "", "", "", ""],
  ]);
}

export type ImportResult = { inserted: number; skipped: number; errors: string[] };

/** Mapeia cabeçalhos → índices; devolve também as colunas não reconhecidas. */
function mapHeaders(header: string[], aliases: Record<string, string>) {
  const index: Record<string, number> = {};
  const unknown: { name: string; i: number }[] = [];
  header.forEach((h, i) => {
    const key = aliases[normalizeHeader(h)];
    if (key && index[key] === undefined) index[key] = i;
    else if (!key && h.trim()) unknown.push({ name: h.trim(), i });
  });
  return { index, unknown };
}

const platformFromText = (v: string): string | null => {
  const t = v.trim().toLowerCase();
  if (!t) return null;
  return getPlatform(t)?.id ?? CHECKOUT_PLATFORMS.find((p) => p.label.toLowerCase() === t)?.id ?? null;
};

export async function importPurchasesCsv(areaId: string, text: string): Promise<ImportResult> {
  const rows = parseCsv(text);
  if (rows.length < 2) return { inserted: 0, skipped: 0, errors: ["O arquivo não tem linhas de dados."] };
  if (rows.length - 1 > MAX_IMPORT_ROWS) {
    return { inserted: 0, skipped: 0, errors: [`Máximo de ${MAX_IMPORT_ROWS} linhas por arquivo.`] };
  }
  const { index } = mapHeaders(rows[0], PURCHASE_ALIASES);
  const missing = ["date", "transaction", "platform", "status", "value"].filter((k) => index[k] === undefined);
  if (missing.length) {
    const names: Record<string, string> = { date: "Data", transaction: "Transação", platform: "Plataforma", status: "Status", value: "Valor" };
    return { inserted: 0, skipped: 0, errors: [`Colunas obrigatórias ausentes: ${missing.map((k) => names[k]).join(", ")}.`] };
  }

  const errors: string[] = [];
  type Rec = { values: unknown[]; tx: string };
  const recs: Rec[] = [];
  const seen = new Set<string>();
  const get = (r: string[], k: string) => (index[k] === undefined ? "" : (r[index[k]] ?? "").trim());

  rows.slice(1).forEach((r, n) => {
    const line = n + 2;
    const tx = get(r, "transaction");
    const created = parseCsvDate(get(r, "date"));
    const platform = platformFromText(get(r, "platform"));
    const status = STATUS_FROM_TEXT[normalizeHeader(get(r, "status"))];
    const value = parseMoney(get(r, "value"));
    const feeRaw = get(r, "fee");
    const fee = feeRaw ? parseMoney(feeRaw) : null;
    const adRaw = get(r, "ad_id");

    const problems: string[] = [];
    if (!tx || tx.length > 120) problems.push("transação vazia ou longa demais");
    if (!created) problems.push(`data inválida "${get(r, "date")}"`);
    if (!platform) problems.push(`plataforma desconhecida "${get(r, "platform")}"`);
    if (!status) problems.push(`status desconhecido "${get(r, "status")}"`);
    if (value === null || value < 0 || value > 10_000_000) problems.push(`valor inválido "${get(r, "value")}"`);
    if (adRaw && !/^\d{5,25}$/.test(adRaw)) problems.push("ID do anúncio precisa ser só números");
    if (tx && seen.has(tx)) problems.push("transação repetida no arquivo");
    if (problems.length) {
      errors.push(`Linha ${line}: ${problems.join("; ")}.`);
      return;
    }
    seen.add(tx);
    const clip = (v: string, n: number) => (v ? v.slice(0, n) : null);
    recs.push({
      tx,
      values: [
        areaId,
        tx,
        clip(get(r, "email").toLowerCase(), 320),
        clip(get(r, "phone"), 32),
        clip(get(r, "product"), 255),
        value,
        clip(get(r, "currency").toUpperCase(), 8) ?? "BRL",
        status,
        platform,
        clip(normalizePaymentMethod(get(r, "payment") || null) ?? "", 40),
        clip(get(r, "utm_source"), 255),
        clip(get(r, "utm_medium"), 255),
        clip(get(r, "utm_campaign"), 255),
        clip(get(r, "utm_term"), 255),
        clip(get(r, "utm_content"), 512),
        adRaw || null,
        fee,
        JSON.stringify({ fonte: "importação CSV", linha: line }),
        created,
        created,
      ],
    });
  });

  const db = await getDb();
  const sql = `INSERT INTO purchases (area_id, transaction_id, email, telefone, produto, valor, moeda, status, plataforma,
                 payment_method, utm_source, utm_medium, utm_campaign, utm_term, utm_content, ad_id, taxa_plataforma,
                 raw_webhook, created_at, updated_at, match)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'none')
               ON CONFLICT (transaction_id) DO NOTHING`;
  let inserted = 0;
  for (let i = 0; i < recs.length; i += 50) {
    const chunk = recs.slice(i, i + 50);
    const out = (await db.batch(chunk.map((rec) => db.prepare(sql).bind(...rec.values)))) as {
      meta?: { changes?: number };
    }[];
    inserted += out.reduce((s, o) => s + (o.meta?.changes ?? 0), 0);
  }
  return { inserted, skipped: recs.length - inserted, errors };
}

/* ================================================================== LEADS */

const LEAD_HEADERS = [
  "Data", "ID do lead", "Nome", "E-mail", "Telefone", "Campanha", "Conjunto", "Anúncio", "ID do anúncio",
  "ID do formulário", "Respostas", "Comprou", "Produto comprado", "Valor da compra",
];

const LEAD_ALIASES: Record<string, string> = {
  data: "date", data_do_lead: "date", created_time: "date", date: "date",
  id_do_lead: "id", leadgen_id: "id", id: "id",
  nome: "name", nome_completo: "name", name: "name", full_name: "name",
  e_mail: "email", email: "email",
  telefone: "phone", phone: "phone", phone_number: "phone", celular: "phone", whatsapp: "phone",
  campanha: "campaign", campaign_name: "campaign",
  conjunto: "adset", adset_name: "adset",
  anuncio: "ad", ad_name: "ad",
  id_do_anuncio: "ad_id", ad_id: "ad_id",
  id_do_formulario: "form_id", form_id: "form_id",
  respostas: "answers",
  comprou: "ignore", produto_comprado: "ignore", valor_da_compra: "ignore",
};

export async function exportLeadsCsv(
  areaId: string,
  f: { from: Date; to: Date; q?: string; converted?: "yes" | "no" },
): Promise<{ csv: string; count: number }> {
  const rows = await getMetaLeads(areaId, f.from, f.to, { q: f.q, converted: f.converted, limit: 20000 });
  const body: CsvValue[][] = rows.map((r) => [
    brtDateTime(r.lead_created_at),
    r.id,
    r.nome,
    r.email,
    r.telefone,
    r.campaign_name,
    r.adset_name,
    r.ad_name,
    r.ad_id,
    r.form_id,
    customAnswers(r.field_data)
      .map((a) => `${a.name}: ${a.values.join(", ")}`)
      .join(" | "),
    r.purchase ? "Sim" : "Não",
    r.purchase?.produto ?? null,
    r.purchase?.valor ?? null,
  ]);
  return { csv: toCsv([LEAD_HEADERS, ...body]), count: rows.length };
}

export function leadTemplateCsv(): string {
  return toCsv([
    LEAD_HEADERS,
    ["08/12/2026 13:10:00", "", "Maria Silva", "maria@exemplo.com", "5511999990000", "Campanha X", "Conjunto Y", "Anúncio Z", "", "", "investimento_mensal: até R$ 20 mil | objetivo: escalar", "", "", ""],
  ]);
}

/** "pergunta: resposta | pergunta2: resposta2" → field_data. */
function answersToFields(text: string): LeadField[] {
  return text
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const i = part.indexOf(":");
      return i > 0
        ? { name: part.slice(0, i).trim(), values: [part.slice(i + 1).trim()] }
        : { name: "resposta", values: [part] };
    });
}

export async function importLeadsCsv(areaId: string, text: string): Promise<ImportResult> {
  const rows = parseCsv(text);
  if (rows.length < 2) return { inserted: 0, skipped: 0, errors: ["O arquivo não tem linhas de dados."] };
  if (rows.length - 1 > MAX_IMPORT_ROWS) {
    return { inserted: 0, skipped: 0, errors: [`Máximo de ${MAX_IMPORT_ROWS} linhas por arquivo.`] };
  }
  const { index, unknown } = mapHeaders(rows[0], LEAD_ALIASES);
  if (index.date === undefined || (index.email === undefined && index.phone === undefined)) {
    return { inserted: 0, skipped: 0, errors: ["Colunas obrigatórias: Data e E-mail ou Telefone."] };
  }

  const get = (r: string[], k: string) => (index[k] === undefined ? "" : (r[index[k]] ?? "").trim());
  const errors: string[] = [];
  const recs: { id: string; values: unknown[]; phone: string | null }[] = [];
  const seen = new Set<string>();

  rows.slice(1).forEach((r, n) => {
    const line = n + 2;
    const created = parseCsvDate(get(r, "date"));
    const email = get(r, "email").toLowerCase() || null;
    const phone = get(r, "phone") || null;
    const adId = get(r, "ad_id");
    const problems: string[] = [];
    if (!created) problems.push(`data inválida "${get(r, "date")}"`);
    if (!email && !phone) problems.push("sem e-mail e sem telefone");
    if (adId && !/^\d{5,25}$/.test(adId)) problems.push("ID do anúncio precisa ser só números");
    if (problems.length) {
      errors.push(`Linha ${line}: ${problems.join("; ")}.`);
      return;
    }
    // Sem id da Meta: id estável derivado do contato + data (reimportar não duplica).
    const id =
      get(r, "id").slice(0, 64) ||
      "csv-" + createHash("sha256").update(`${areaId}|${email ?? ""}|${phone ?? ""}|${created}`).digest("hex").slice(0, 24);
    if (seen.has(id)) {
      errors.push(`Linha ${line}: lead repetido no arquivo.`);
      return;
    }
    seen.add(id);

    const name = get(r, "name") || null;
    const fields: LeadField[] = [
      ...(name ? [{ name: "full_name", values: [name] }] : []),
      ...(email ? [{ name: "email", values: [email] }] : []),
      ...(phone ? [{ name: "phone_number", values: [phone] }] : []),
      ...answersToFields(get(r, "answers")),
      ...unknown
        .map((u) => ({ name: u.name, values: [(r[u.i] ?? "").trim()] }))
        .filter((u) => u.values[0]),
    ];
    recs.push({
      id,
      phone,
      values: [
        id,
        areaId,
        adId || null,
        get(r, "ad").slice(0, 255) || null,
        get(r, "adset").slice(0, 255) || null,
        get(r, "campaign").slice(0, 255) || null,
        get(r, "form_id").slice(0, 64) || null,
        name?.slice(0, 255) ?? null,
        email?.slice(0, 320) ?? null,
        phone?.slice(0, 32) ?? null,
        JSON.stringify(fields),
        created,
      ],
    });
  });

  const db = await getDb();
  const insertLead = `INSERT INTO meta_leads (id, area_id, ad_id, ad_name, adset_name, campaign_name, form_id, nome, email, telefone, field_data, lead_created_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`;
  // Lead importado NUNCA recebe a mensagem automática de WhatsApp: a trava fica
  // registrada como "skipped" antes que a tarefa de hora em hora o veja.
  const lockMessage = `INSERT INTO lead_auto_messages (lead_id, area_id, status, reason, telefone)
                       VALUES (?, ?, 'skipped', 'importado via CSV', ?) ON CONFLICT (lead_id) DO NOTHING`;
  let inserted = 0;
  for (let i = 0; i < recs.length; i += 40) {
    const chunk = recs.slice(i, i + 40);
    const { results: existing } = await db
      .prepare(`SELECT id FROM meta_leads WHERE id IN (${chunk.map(() => "?").join(",")})`)
      .bind(...chunk.map((c) => c.id))
      .all();
    const already = new Set(((existing ?? []) as { id: string }[]).map((e) => e.id));
    const fresh = chunk.filter((c) => !already.has(c.id));
    if (fresh.length === 0) continue;
    const stmts = fresh.flatMap((c) => [
      db.prepare(lockMessage).bind(c.id, areaId, c.phone),
      db.prepare(insertLead).bind(...c.values),
    ]);
    const out = (await db.batch(stmts)) as { meta?: { changes?: number } }[];
    inserted += out.filter((_, k) => k % 2 === 1).reduce((s, o) => s + (o.meta?.changes ?? 0), 0);
  }
  return { inserted, skipped: recs.length - inserted, errors };
}

/* ================================================================ AUDITORIA */

/** Exportar/importar dados com contato em claro fica registrado (LGPD). */
export async function auditSalesCsv(
  areaId: string,
  actorEmail: string | null,
  action: "sales.csv_export" | "sales.csv_import",
  details: Record<string, unknown>,
): Promise<void> {
  try {
    await createAdminClient().from("audit_log").insert({
      area_id: areaId,
      actor_email: actorEmail,
      action,
      target_type: "area",
      target_id: areaId,
      details,
    });
  } catch {
    // Auditoria nunca derruba a exportação/importação.
  }
}
