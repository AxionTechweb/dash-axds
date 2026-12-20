import "server-only";

import { demoMetaEntities, isDemoArea } from "@/lib/demo";
import { rateLimit } from "@/lib/rate-limit";

import {
  cacheSecondsFor,
  getAdAccounts,
  normalizeAccountId,
  sumActions,
  sumFormLeads,
  toYmd,
  type AdAccount,
} from "./client";
import { META_GRAPH_BASE, META_RATE_LIMIT } from "./config";

/**
 * Hierarquia campanha → conjunto → anúncio, vinda da Ads API.
 * O cruzamento com os dados próprios é SEMPRE por ID exato (nunca por nome).
 */

export type MetaLevel = "campaign" | "adset" | "ad";

export type MetaEntity = {
  id: string;
  name: string;
  level: MetaLevel;
  /** Status configurado (ACTIVE/PAUSED) — é o que a edição inline altera. */
  status: string;
  effectiveStatus: string;
  /** Orçamento na unidade da moeda (a Meta trabalha em centavos). */
  budgetAmount: number | null;
  budgetType: "daily" | "lifetime" | null;
  /** Conta interna (meta_ad_accounts.id) e rótulo, para filtro e escrita. */
  accountId: string;
  accountLabel: string;
  /** Moeda da conta (ex.: "BRL", "USD") — spend/revenue vêm crus, sem conversão. */
  accountCurrency: string | null;
  /** Nome da campanha de origem (só relevante no nível "ad" — mesma campanha em todas as linhas do insight). */
  campaignName: string | null;
  /**
   * IDs do pai na hierarquia — vêm de graça no insight bruto (sempre
   * buscado em level=ad, ver fetchAdInsights) independente do `level`
   * pedido. Em level="campaign" `campaignId` é o próprio id; em
   * level="adset"/"ad" é o id da campanha-mãe — é o que permite filtrar
   * "conjuntos/anúncios desta campanha" na tela de drill-down.
   */
  campaignId: string | null;
  adsetId: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  metaPurchases: number;
  metaRevenue: number;
  /** Iniciar checkout / page view reportados pelo pixel da própria Meta. */
  metaInitiateCheckout: number;
  metaLandingPageView: number;
  /** Leads de formulário instantâneo (Lead Ads) reportados pela Meta. */
  metaFormLeads: number;
  /** ad_ids que compõem a linha — base da atribuição Last Click. */
  adIds: string[];
  /** Miniatura do criativo — só vem preenchida em level="ad" (ver fetchEntities). */
  thumbnailUrl: string | null;
  /**
   * Opcionais (lidos pelos Relatórios): ausentes = dado indisponível (ex.:
   * área de demonstração), nunca zero.
   *   linkClicks    → `inline_link_clicks` (cliques no link, não "todos os cliques")
   *   conversations → conversas por mensagem iniciadas (funil de WhatsApp)
   *   creativeId    → id do criativo (agrupa a mesma peça em vários anúncios)
   *   adsetName     → nome do conjunto (vem do insight em nível de anúncio)
   */
  linkClicks?: number;
  conversations?: number;
  /**
   * Alcance (pessoas únicas) da Meta NO NÍVEL da linha — não é somável entre
   * anúncios (a mesma pessoa vê vários), por isso vem de uma chamada no nível
   * pedido. Ausente = indisponível. Frequência = impressões ÷ alcance.
   */
  reach?: number;
  creativeId?: string | null;
  adsetName?: string | null;
};

export type CampaignsResult = {
  rows: MetaEntity[];
  configured: boolean;
  errors: string[];
};

const LEVEL_EDGE: Record<MetaLevel, string> = {
  campaign: "campaigns",
  adset: "adsets",
  ad: "ads",
};

const LEVEL_ID_FIELD: Record<MetaLevel, string> = {
  campaign: "campaign_id",
  adset: "adset_id",
  ad: "ad_id",
};

/** A Meta devolve orçamento em centavos (string). */
function centsToAmount(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed / 100 : null;
}

/** Teto de páginas seguidas (500 itens cada) — protege o tempo da função. */
const MAX_PAGES = 20;

/**
 * GET na Graph API seguindo `paging.next` até o fim. Antes parava na 1ª página
 * (500 itens): conta grande perdia conjuntos/anúncios e as métricas deles.
 */
async function metaFetch(
  url: string,
  cacheSeconds: number,
): Promise<{ data: unknown[]; error: string | null }> {
  const all: unknown[] = [];
  let next: string | null = url;

  try {
    for (let page = 0; next && page < MAX_PAGES; page++) {
      const response: Response = await fetch(next, { next: { revalidate: cacheSeconds } });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        const error = body?.error?.message ?? `HTTP ${response.status}`;
        // Falha numa página seguinte: devolve o que já veio, com o aviso.
        return { data: all, error };
      }

      const payload = (await response.json()) as {
        data?: unknown[];
        paging?: { next?: string };
      };
      all.push(...(payload.data ?? []));
      next = payload.paging?.next ?? null;
    }
    return { data: all, error: null };
  } catch (err) {
    return {
      data: all,
      error: err instanceof Error ? err.message : "falha na requisição",
    };
  }
}

/**
 * Insights no nível de ANÚNCIO — uma chamada só resolve as métricas e a
 * hierarquia (ad → adset → campaign), que depois é agregada para cima.
 */
async function fetchAdInsights(
  account: AdAccount,
  from: Date,
  to: Date,
  cacheSeconds: number,
) {
  const params = new URLSearchParams({
    level: "ad",
    fields:
      "ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,spend,impressions,clicks,inline_link_clicks,actions,action_values",
    time_range: JSON.stringify({ since: toYmd(from), until: toYmd(to) }),
    limit: "500",
    access_token: account.ads_token!,
  });

  return metaFetch(
    `${META_GRAPH_BASE}/${normalizeAccountId(account.ad_account_id)}/insights?${params}`,
    cacheSeconds,
  );
}

/** Alcance no nível pedido (campanha/conjunto/anúncio) — único, não se soma. */
async function fetchReach(
  account: AdAccount,
  level: MetaLevel,
  from: Date,
  to: Date,
  cacheSeconds: number,
) {
  const params = new URLSearchParams({
    level,
    fields: `${LEVEL_ID_FIELD[level]},reach`,
    time_range: JSON.stringify({ since: toYmd(from), until: toYmd(to) }),
    limit: "500",
    access_token: account.ads_token!,
  });

  return metaFetch(
    `${META_GRAPH_BASE}/${normalizeAccountId(account.ad_account_id)}/insights?${params}`,
    cacheSeconds,
  );
}

/** Metadados (nome, status, orçamento) do nível pedido. */
async function fetchEntities(
  account: AdAccount,
  level: MetaLevel,
  cacheSeconds: number,
) {
  // No nível "ad", pede a miniatura do criativo via expansão de campo —
  // vem na MESMA chamada (sem round-trip extra), usada no card de /criativos.
  // campaign_id/adset_id vêm junto: sem eles, conjunto ou anúncio SEM gasto no
  // período (ex.: recém-criado) ficava sem campanha-mãe e sumia do drill-down.
  const fields =
    level === "ad"
      ? "id,name,status,effective_status,campaign_id,adset_id,creative{id,thumbnail_url}"
      : level === "adset"
        ? "id,name,status,effective_status,campaign_id,daily_budget,lifetime_budget"
        : "id,name,status,effective_status,daily_budget,lifetime_budget";

  const params = new URLSearchParams({
    fields,
    limit: "500",
    access_token: account.ads_token!,
  });

  return metaFetch(
    `${META_GRAPH_BASE}/${normalizeAccountId(account.ad_account_id)}/${LEVEL_EDGE[level]}?${params}`,
    cacheSeconds,
  );
}

export async function getMetaEntities(
  areaId: string,
  level: MetaLevel,
  from: Date,
  to: Date,
  accountFilter?: string,
): Promise<CampaignsResult> {
  const all = await getAdAccounts(areaId);
  const accounts = accountFilter
    ? all.filter((a) => a.id === accountFilter)
    : all;

  if (accounts.length === 0) {
    return { rows: [], configured: all.length > 0, errors: [] };
  }

  // Área de demonstração: campanhas/conjuntos/anúncios fictícios, sem chamar a Meta.
  if (await isDemoArea(areaId)) {
    return demoMetaEntities(level, from, to, accounts[0].id);
  }

  const cacheSeconds = cacheSecondsFor(to);
  const errors: string[] = [];

  // Contas são independentes entre si (rate limit do Meta é POR conta,
  // `meta:${account.id}`, nunca compartilhado) — antes eram buscadas uma de
  // cada vez, somando a latência de todas; agora rodam em paralelo.
  const perAccountRows = await Promise.all(
    accounts.map(async (account): Promise<MetaEntity[]> => {
      if (!account.ads_token) {
        errors.push(`${account.label}: token não configurado`);
        return [];
      }

      // Três chamadas por conta (insights + metadados + alcance) — respeitando o limite.
      const allowed = await rateLimit(
        `meta:${account.id}`,
        META_RATE_LIMIT.max,
        META_RATE_LIMIT.windowSeconds,
      );
      if (!allowed) {
        errors.push(`${account.label}: rate limit interno atingido`);
        return [];
      }

      const [insights, entities, reachRes] = await Promise.all([
        fetchAdInsights(account, from, to, cacheSeconds),
        fetchEntities(account, level, cacheSeconds),
        fetchReach(account, level, from, to, cacheSeconds),
      ]);

      if (insights.error) errors.push(`${account.label}: ${insights.error}`);
      if (entities.error) errors.push(`${account.label}: ${entities.error}`);

      // Falha no alcance não vira aviso: só deixa a frequência como "—".
      const reachById = new Map<string, number>();
      if (!reachRes.error) {
        const idKey = LEVEL_ID_FIELD[level];
        for (const raw of reachRes.data) {
          const r = raw as Record<string, unknown>;
          const rid = r[idKey];
          const value = Number(r.reach);
          if (typeof rid === "string" && Number.isFinite(value)) reachById.set(rid, value);
        }
      }

      const accountRows: MetaEntity[] = [];

      // Agrega os insights de anúncio para o nível pedido.
      const idField = LEVEL_ID_FIELD[level];
      const aggregated = new Map<
        string,
        Omit<
          MetaEntity,
          | "id"
          | "name"
          | "level"
          | "status"
          | "effectiveStatus"
          | "budgetAmount"
          | "budgetType"
          | "accountId"
          | "accountLabel"
          | "accountCurrency"
          | "thumbnailUrl"
        >
      >();

      for (const raw of insights.data) {
        const row = raw as Record<string, unknown>;
        const id = row[idField];
        if (typeof id !== "string") continue;

        const entry = aggregated.get(id) ?? {
          campaignName: null,
          campaignId: null,
          adsetId: null,
          adsetName: null,
          spend: 0,
          impressions: 0,
          clicks: 0,
          linkClicks: 0,
          conversations: 0,
          metaPurchases: 0,
          metaRevenue: 0,
          metaInitiateCheckout: 0,
          metaLandingPageView: 0,
          metaFormLeads: 0,
          adIds: [] as string[],
        };

        entry.spend += Number(row.spend) || 0;
        entry.impressions += Number(row.impressions) || 0;
        entry.clicks += Number(row.clicks) || 0;
        entry.linkClicks = (entry.linkClicks ?? 0) + (Number(row.inline_link_clicks) || 0);
        entry.conversations =
          (entry.conversations ?? 0) +
          sumActions(row.actions, "onsite_conversion.messaging_conversation_started_7d");
        entry.metaPurchases += sumActions(row.actions, "purchase");
        entry.metaRevenue += sumActions(row.action_values, "purchase");
        entry.metaInitiateCheckout += sumActions(
          row.actions,
          "initiate_checkout",
        );
        entry.metaLandingPageView += sumActions(
          row.actions,
          "landing_page_view",
        );
        entry.metaFormLeads += sumFormLeads(row.actions);
        if (!entry.campaignName && typeof row.campaign_name === "string") {
          entry.campaignName = row.campaign_name;
        }
        if (!entry.campaignId && typeof row.campaign_id === "string") {
          entry.campaignId = row.campaign_id;
        }
        if (!entry.adsetId && typeof row.adset_id === "string") {
          entry.adsetId = row.adset_id;
        }
        if (!entry.adsetName && typeof row.adset_name === "string") {
          entry.adsetName = row.adset_name;
        }

        const adId = row.ad_id;
        if (typeof adId === "string" && !entry.adIds.includes(adId)) {
          entry.adIds.push(adId);
        }

        aggregated.set(id, entry);
      }

      for (const raw of entities.data) {
        const entity = raw as Record<string, unknown>;
        const id = entity.id;
        if (typeof id !== "string") continue;

        const parentCampaign =
          typeof entity.campaign_id === "string" ? entity.campaign_id : null;
        const parentAdset = typeof entity.adset_id === "string" ? entity.adset_id : null;

        const metrics = aggregated.get(id) ?? {
          campaignName: null,
          campaignId: level === "campaign" ? id : parentCampaign,
          adsetId: level === "adset" ? id : parentAdset,
          adsetName: null,
          spend: 0,
          impressions: 0,
          clicks: 0,
          linkClicks: 0,
          conversations: 0,
          metaPurchases: 0,
          metaRevenue: 0,
          metaInitiateCheckout: 0,
          metaLandingPageView: 0,
          metaFormLeads: 0,
          adIds: level === "ad" ? [id] : [],
        };

        const daily = centsToAmount(entity.daily_budget);
        const lifetime = centsToAmount(entity.lifetime_budget);
        const creative = entity.creative as
          | { id?: string; thumbnail_url?: string }
          | null
          | undefined;
        const thumbnailUrl =
          typeof creative?.thumbnail_url === "string" ? creative.thumbnail_url : null;

        accountRows.push({
          id,
          name: typeof entity.name === "string" ? entity.name : id,
          level,
          status: typeof entity.status === "string" ? entity.status : "UNKNOWN",
          effectiveStatus:
            typeof entity.effective_status === "string"
              ? entity.effective_status
              : "",
          budgetAmount: daily ?? lifetime,
          budgetType: daily ? "daily" : lifetime ? "lifetime" : null,
          accountId: account.id,
          accountLabel: account.label,
          accountCurrency: account.currency,
          thumbnailUrl,
          creativeId: typeof creative?.id === "string" ? creative.id : null,
          ...metrics,
          reach: reachRes.error ? undefined : (reachById.get(id) ?? 0),
          adIds: level === "ad" ? [id] : metrics.adIds,
        });
      }

      return accountRows;
    }),
  );

  const rows = perAccountRows.flat();

  return { rows, configured: true, errors };
}

/** Contas da área para o filtro do topo (sem expor tokens). */
export async function getAccountOptions(
  areaId: string,
): Promise<{ id: string; label: string }[]> {
  const accounts = await getAdAccounts(areaId);
  return accounts.map((a) => ({ id: a.id, label: a.label }));
}
