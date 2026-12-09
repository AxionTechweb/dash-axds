import "server-only";

import { getDb } from "@/lib/db/client";
import { isDemoArea } from "@/lib/demo";
import { rateLimit } from "@/lib/rate-limit";

import { getAdAccounts, normalizeAccountId, sumFormLeads, toYmd, type AdAccount } from "./client";
import { META_GRAPH_BASE, META_RATE_LIMIT } from "./config";
import { sendPendingLeadMessages } from "./lead-autosend";
import { leadEmail, leadName, leadPhone, parseFieldData, phoneKey } from "./lead-fields";

/**
 * Leads de formulário instantâneo (Lead Ads) da Meta → tabela meta_leads.
 *
 * Fluxo por conta de anúncio:
 *   1. insights level=ad desde o último ponto copiado → anúncios com lead de
 *      formulário no período (o mesmo número da coluna "Leads Formulário");
 *   2. GET /{ad_id}/leads filtrando time_created, só desses anúncios;
 *   3. grava com ON CONFLICT DO NOTHING (o id é o leadgen_id).
 *
 * Só LÊ da Meta (permissão leads_retrieval). O ponto copiado (synced_until) só
 * avança quando todos os anúncios do período foram lidos — se o rate limit
 * interno cortar no meio, a próxima rodada repete a janela sem perder lead.
 */

/** Primeira cópia de uma conta: quantos dias para trás buscar. */
const BACKFILL_DAYS = 30;
/** Margem de sobreposição entre rodadas (lead com atraso na Meta). */
const OVERLAP_MS = 2 * 60 * 60 * 1000;
const MAX_PAGES = 20;
const TIMEOUT_MS = 20_000;

type GraphPage = { data?: unknown[]; paging?: { next?: string }; error?: { message?: string } };

async function graphGetAll(url: string): Promise<{ data: unknown[]; error: string | null }> {
  const all: unknown[] = [];
  let next: string | null = url;
  try {
    for (let page = 0; next && page < MAX_PAGES; page++) {
      const response: Response = await fetch(next, {
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = (await response.json().catch(() => null)) as GraphPage | null;
      if (!response.ok || !body) {
        return { data: all, error: body?.error?.message ?? `HTTP ${response.status}` };
      }
      all.push(...(body.data ?? []));
      next = body.paging?.next ?? null;
    }
    return { data: all, error: null };
  } catch (err) {
    return { data: all, error: err instanceof Error ? err.message : "falha na requisição" };
  }
}

async function graphGetOne(
  url: string,
): Promise<{ data: Record<string, unknown> | null; error: string | null }> {
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = (await response.json().catch(() => null)) as
      | (Record<string, unknown> & { error?: { message?: string } })
      | null;
    if (!response.ok || !body) {
      return { data: null, error: body?.error?.message ?? `HTTP ${response.status}` };
    }
    return { data: body, error: null };
  } catch (err) {
    return { data: null, error: err instanceof Error ? err.message : "falha na requisição" };
  }
}

type AdWithLeads = {
  adId: string;
  adName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  campaignId: string | null;
  campaignName: string | null;
};

/** Anúncios que tiveram lead de formulário entre `since` e hoje. */
async function adsWithFormLeads(
  account: AdAccount,
  since: Date,
): Promise<{ ads: AdWithLeads[]; error: string | null }> {
  const params = new URLSearchParams({
    level: "ad",
    fields: "ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,actions",
    time_range: JSON.stringify({ since: toYmd(since), until: toYmd(new Date()) }),
    limit: "500",
    access_token: account.ads_token!,
  });
  const { data, error } = await graphGetAll(
    `${META_GRAPH_BASE}/${normalizeAccountId(account.ad_account_id)}/insights?${params}`,
  );

  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const ads = new Map<string, AdWithLeads>();
  for (const raw of data) {
    const row = raw as Record<string, unknown>;
    const adId = str(row.ad_id);
    if (!adId || ads.has(adId) || sumFormLeads(row.actions) <= 0) continue;
    ads.set(adId, {
      adId,
      adName: str(row.ad_name),
      adsetId: str(row.adset_id),
      adsetName: str(row.adset_name),
      campaignId: str(row.campaign_id),
      campaignName: str(row.campaign_name),
    });
  }
  return { ads: [...ads.values()], error };
}

function permissionHint(message: string): string {
  return /leads_retrieval|permission|permiss/i.test(message)
    ? `${message} — o token precisa da permissão leads_retrieval e de acesso à Página do formulário.`
    : message;
}

type SyncResult = { accountId: string; label: string; inserted: number; error: string | null };

/**
 * Grava um lead vindo da Graph API. Idempotente pelo leadgen_id: devolve true
 * só quando o lead é novo. Usado pelo cron e pelo webhook em tempo real.
 */
async function insertLead(
  areaId: string,
  accountId: string,
  raw: unknown,
  ad: AdWithLeads,
): Promise<boolean> {
  const lead = raw as Record<string, unknown>;
  const id = typeof lead.id === "string" ? lead.id : null;
  const created = typeof lead.created_time === "string" ? new Date(lead.created_time) : null;
  if (!id || !created || Number.isNaN(created.getTime())) return false;

  const db = await getDb();
  const fields = parseFieldData(lead.field_data);
  const inserted = (await db
    .prepare(
      `INSERT INTO meta_leads (id, area_id, account_id, ad_id, ad_name, adset_id, adset_name,
         campaign_id, campaign_name, form_id, nome, email, telefone, field_data, lead_created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
    )
    .bind(
      id,
      areaId,
      accountId,
      typeof lead.ad_id === "string" ? lead.ad_id : ad.adId,
      ad.adName,
      ad.adsetId,
      ad.adsetName,
      ad.campaignId,
      ad.campaignName,
      typeof lead.form_id === "string" ? lead.form_id : null,
      leadName(fields),
      leadEmail(fields),
      leadPhone(fields),
      JSON.stringify(fields),
      created.toISOString(),
    )
    .first()) as { id: string } | null;
  return Boolean(inserted);
}

async function syncAccount(areaId: string, account: AdAccount): Promise<SyncResult> {
  const db = await getDb();
  const result: SyncResult = { accountId: account.id, label: account.label, inserted: 0, error: null };
  const runStartedAt = new Date();

  const state = (await db
    .prepare(`SELECT synced_until FROM meta_lead_sync WHERE account_id = ?`)
    .bind(account.id)
    .first()) as { synced_until: string | null } | null;

  const since = state?.synced_until
    ? new Date(new Date(state.synced_until).getTime() - OVERLAP_MS)
    : new Date(runStartedAt.getTime() - BACKFILL_DAYS * 86_400_000);

  let complete = true;

  if (!account.ads_token) {
    result.error = "token não configurado";
    complete = false;
  } else if (!(await rateLimit(`meta:${account.id}`, META_RATE_LIMIT.max, META_RATE_LIMIT.windowSeconds))) {
    result.error = "limite interno de chamadas à Meta atingido — tenta de novo na próxima rodada";
    complete = false;
  } else {
    const { ads, error } = await adsWithFormLeads(account, since);
    if (error) {
      result.error = permissionHint(error);
      complete = false;
    }

    const filtering = JSON.stringify([
      { field: "time_created", operator: "GREATER_THAN", value: Math.floor(since.getTime() / 1000) },
    ]);

    for (const ad of ads) {
      const allowed = await rateLimit(
        `meta:${account.id}`,
        META_RATE_LIMIT.max,
        META_RATE_LIMIT.windowSeconds,
      );
      if (!allowed) {
        result.error = "limite interno de chamadas à Meta atingido — o restante sai na próxima rodada";
        complete = false;
        break;
      }

      const params = new URLSearchParams({
        fields: "id,created_time,ad_id,form_id,field_data",
        filtering,
        limit: "500",
        access_token: account.ads_token,
      });
      const leads = await graphGetAll(`${META_GRAPH_BASE}/${ad.adId}/leads?${params}`);
      if (leads.error) {
        result.error = permissionHint(leads.error);
        complete = false;
        // Sem permissão o erro se repete em todo anúncio: não insiste.
        if (/leads_retrieval|permission|permiss/i.test(leads.error)) break;
        continue;
      }

      for (const raw of leads.data) {
        if (await insertLead(areaId, account.id, raw, ad)) result.inserted++;
      }
    }
  }

  await db
    .prepare(
      `INSERT INTO meta_lead_sync (account_id, area_id, synced_until, last_run_at, last_error, leads_last_run)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (account_id) DO UPDATE SET
         synced_until = coalesce(excluded.synced_until, meta_lead_sync.synced_until),
         last_run_at = excluded.last_run_at,
         last_error = excluded.last_error,
         leads_last_run = excluded.leads_last_run`,
    )
    .bind(
      account.id,
      areaId,
      complete ? runStartedAt.toISOString() : null,
      new Date().toISOString(),
      result.error,
      result.inserted,
    )
    .run();

  return result;
}

/** Copia os leads novos de todas as contas da área. */
export async function syncMetaLeads(areaId: string): Promise<SyncResult[]> {
  if (await isDemoArea(areaId)) return [];
  const accounts = await getAdAccounts(areaId);
  const results: SyncResult[] = [];
  // Uma conta por vez: o tempo da rodada fica previsível e o limite é por conta.
  for (const account of accounts) {
    try {
      results.push(await syncAccount(areaId, account));
    } catch (err) {
      results.push({
        accountId: account.id,
        label: account.label,
        inserted: 0,
        error: err instanceof Error ? err.message : "falha inesperada",
      });
    }
  }
  // Rede de segurança do webhook: lead que chegou só pelo cron também recebe a
  // mensagem automática (se estiver ligada). Nunca derruba a cópia.
  try {
    await sendPendingLeadMessages(areaId);
  } catch (err) {
    console.error("[meta-leads] falha na mensagem automática:", err);
  }
  return results;
}

/**
 * Webhook "leadgen": busca UM lead pelo id e grava. Tenta o token de cada conta
 * da área até um deles enxergar o lead (o token precisa de leads_retrieval e de
 * acesso à Página do formulário).
 */
export async function ingestLeadById(
  areaId: string,
  leadgenId: string,
): Promise<{ inserted: boolean; error: string | null }> {
  if (!/^\d{5,25}$/.test(leadgenId)) return { inserted: false, error: "leadgen_id inválido" };
  const accounts = (await getAdAccounts(areaId)).filter((a) => a.ads_token);
  if (accounts.length === 0) return { inserted: false, error: "nenhuma conta da Meta com token" };

  let lastError = "nenhum token enxergou o lead";
  for (const account of accounts) {
    if (!(await rateLimit(`meta:${account.id}`, META_RATE_LIMIT.max, META_RATE_LIMIT.windowSeconds))) {
      lastError = "limite interno de chamadas à Meta atingido — o cron de hora em hora pega o lead";
      continue;
    }
    const token = account.ads_token!;
    const leadUrl = `${META_GRAPH_BASE}/${leadgenId}?${new URLSearchParams({
      fields: "id,created_time,ad_id,form_id,field_data",
      access_token: token,
    })}`;
    const lead = await graphGetOne(leadUrl);
    if (lead.error || !lead.data) {
      lastError = permissionHint(lead.error ?? "lead não encontrado");
      continue;
    }

    const adId = typeof lead.data.ad_id === "string" ? lead.data.ad_id : null;
    const ad: AdWithLeads = {
      adId: adId ?? "",
      adName: null,
      adsetId: null,
      adsetName: null,
      campaignId: null,
      campaignName: null,
    };
    if (adId) {
      const info = await graphGetOne(
        `${META_GRAPH_BASE}/${adId}?${new URLSearchParams({
          fields: "name,adset{id,name},campaign{id,name}",
          access_token: token,
        })}`,
      );
      const str = (v: unknown) => (typeof v === "string" ? v : null);
      const adset = (info.data?.adset ?? null) as Record<string, unknown> | null;
      const campaign = (info.data?.campaign ?? null) as Record<string, unknown> | null;
      ad.adName = str(info.data?.name);
      ad.adsetId = str(adset?.id);
      ad.adsetName = str(adset?.name);
      ad.campaignId = str(campaign?.id);
      ad.campaignName = str(campaign?.name);
    }

    return { inserted: await insertLead(areaId, account.id, lead.data, ad), error: null };
  }
  return { inserted: false, error: lastError };
}

/** Usado pela tarefa agendada: todas as áreas. */
export async function syncMetaLeadsAllAreas(): Promise<SyncResult[]> {
  const db = await getDb();
  const { results } = await db.prepare(`SELECT id FROM areas`).all();
  const out: SyncResult[] = [];
  for (const area of (results ?? []) as { id: string }[]) {
    out.push(...(await syncMetaLeads(area.id)));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Leitura para a aba Leads de /vendas
// ---------------------------------------------------------------------------

export type LeadRow = {
  id: string;
  lead_created_at: string;
  nome: string | null;
  email: string | null;
  telefone: string | null;
  ad_id: string | null;
  ad_name: string | null;
  adset_name: string | null;
  campaign_name: string | null;
  form_id: string | null;
  field_data: { name: string; values: string[] }[];
  /** Compra aprovada do mesmo e-mail/telefone, feita depois do lead. */
  purchase: { produto: string | null; valor: number | null; moeda: string | null; created_at: string } | null;
};

export type LeadSyncStatus = {
  label: string;
  lastRunAt: string | null;
  lastError: string | null;
  syncedUntil: string | null;
};

type PurchaseHit = {
  email: string | null;
  telefone: string | null;
  produto: string | null;
  valor: number | null;
  moeda: string | null;
  created_at: string;
};

/** O D1 aceita até 100 parâmetros por consulta — os IN() vão em blocos. */
function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export async function getMetaLeads(
  areaId: string,
  from: Date,
  to: Date,
  opts: { q?: string; converted?: "yes" | "no"; limit?: number } = {},
): Promise<LeadRow[]> {
  const db = await getDb();
  const { results } = await db
    .prepare(
      `SELECT id, lead_created_at, nome, email, telefone, ad_id, ad_name, adset_name,
              campaign_name, form_id, field_data
       FROM meta_leads
       WHERE area_id = ? AND lead_created_at >= ? AND lead_created_at <= ?
       ORDER BY lead_created_at DESC
       LIMIT ?`,
    )
    .bind(areaId, from.toISOString(), to.toISOString(), opts.limit ?? 1000)
    .all();

  type Raw = Omit<LeadRow, "field_data" | "purchase"> & { field_data: string | null };
  let rows = (results ?? []) as Raw[];

  if (opts.q) {
    const needle = opts.q.toLowerCase();
    rows = rows.filter((r) =>
      [r.campaign_name, r.adset_name, r.ad_name].some((v) => v?.toLowerCase().includes(needle)),
    );
  }

  // Compras aprovadas dos mesmos contatos (e-mail exato ou últimos 8 dígitos do telefone).
  const emails = [...new Set(rows.map((r) => r.email?.toLowerCase()).filter((v): v is string => Boolean(v)))];
  const phones = [...new Set(rows.map((r) => phoneKey(r.telefone)).filter((v): v is string => Boolean(v)))];
  const purchases: PurchaseHit[] = [];
  const select = `SELECT email, telefone, produto, valor, moeda, created_at FROM purchases
                  WHERE area_id = ? AND status = 'approved'`;
  const digits = `substr(replace(replace(replace(replace(replace(coalesce(telefone,''),' ',''),'-',''),'(',''),')',''),'+',''), -8)`;

  for (const block of chunks(emails, 90)) {
    const { results: hit } = await db
      .prepare(`${select} AND lower(email) IN (${block.map(() => "?").join(",")})`)
      .bind(areaId, ...block)
      .all();
    purchases.push(...((hit ?? []) as PurchaseHit[]));
  }
  for (const block of chunks(phones, 90)) {
    const { results: hit } = await db
      .prepare(`${select} AND ${digits} IN (${block.map(() => "?").join(",")})`)
      .bind(areaId, ...block)
      .all();
    purchases.push(...((hit ?? []) as PurchaseHit[]));
  }

  const byEmail = new Map<string, PurchaseHit[]>();
  const byPhone = new Map<string, PurchaseHit[]>();
  for (const p of purchases) {
    const e = p.email?.toLowerCase();
    if (e) byEmail.set(e, [...(byEmail.get(e) ?? []), p]);
    const k = phoneKey(p.telefone);
    if (k) byPhone.set(k, [...(byPhone.get(k) ?? []), p]);
  }

  const out: LeadRow[] = rows.map((r) => {
    const candidates = [
      ...(r.email ? (byEmail.get(r.email.toLowerCase()) ?? []) : []),
      ...(phoneKey(r.telefone) ? (byPhone.get(phoneKey(r.telefone)!) ?? []) : []),
    ]
      .filter((p) => p.created_at >= r.lead_created_at)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    const hit = candidates[0] ?? null;

    let fieldData: LeadRow["field_data"] = [];
    try {
      fieldData = r.field_data ? (JSON.parse(r.field_data) as LeadRow["field_data"]) : [];
    } catch {
      fieldData = [];
    }

    return {
      ...r,
      field_data: fieldData,
      purchase: hit
        ? { produto: hit.produto, valor: hit.valor, moeda: hit.moeda, created_at: hit.created_at }
        : null,
    };
  });

  if (opts.converted === "yes") return out.filter((r) => r.purchase);
  if (opts.converted === "no") return out.filter((r) => !r.purchase);
  return out;
}

export async function getLeadSyncStatus(areaId: string): Promise<LeadSyncStatus[]> {
  const [accounts, db] = await Promise.all([getAdAccounts(areaId), getDb()]);
  if (accounts.length === 0) return [];
  const { results } = await db
    .prepare(`SELECT account_id, synced_until, last_run_at, last_error FROM meta_lead_sync WHERE area_id = ?`)
    .bind(areaId)
    .all();
  const byAccount = new Map(
    ((results ?? []) as { account_id: string; synced_until: string | null; last_run_at: string | null; last_error: string | null }[]).map(
      (r) => [r.account_id, r],
    ),
  );
  return accounts.map((a) => {
    const s = byAccount.get(a.id);
    return {
      label: a.label,
      lastRunAt: s?.last_run_at ?? null,
      lastError: s?.last_error ?? null,
      syncedUntil: s?.synced_until ?? null,
    };
  });
}
