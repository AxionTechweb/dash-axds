import "server-only";

import { decryptSecret } from "@/lib/crypto";
import { demoAreaInsights, isDemoArea } from "@/lib/demo";
import { getUsdToBrlRate } from "@/lib/exchange-rate";
import { rateLimit } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  META_CACHE,
  META_GRAPH_BASE,
  META_RATE_LIMIT,
} from "./config";

/**
 * Cliente da Meta Ads — SOMENTE LEITURA de insights nesta fase.
 * Este sistema NUNCA envia eventos de conversão (sem Conversions API).
 */

export type MetaInsights = {
  spend: number;
  impressions: number;
  clicks: number;
  /** Conversões que a Meta reporta (modo "Vendas na Meta"). */
  metaPurchases: number;
  metaRevenue: number;
  /**
   * Iniciar checkout e page view reportados pelo PIXEL/CAPI da própria Meta
   * — funciona sem o snippet de captura próprio deste painel (que é
   * opcional). Zero aqui significa que o pixel não está reportando essas
   * ações, não necessariamente que não aconteceram.
   */
  initiateCheckout: number;
  landingPageView: number;
  /** Opcionais (Relatórios): ausente = indisponível (ex.: área demo). */
  linkClicks?: number;
  conversations?: number;
  formLeads?: number;
};

export const EMPTY_INSIGHTS: MetaInsights = {
  spend: 0,
  impressions: 0,
  clicks: 0,
  metaPurchases: 0,
  initiateCheckout: 0,
  landingPageView: 0,
  metaRevenue: 0,
};

export type MetaResult = {
  insights: MetaInsights;
  /** Gasto por dia (YYYY-MM-DD → spend), já convertido pra BRL. */
  dailySpend: Record<string, number>;
  /** Há pelo menos uma conta de anúncio configurada na área? */
  configured: boolean;
  /** Mensagens de erro por conta (exibidas discretamente no painel). */
  errors: string[];
  /** Preenchido quando ao menos uma conta em USD foi convertida pra BRL. */
  fx: { rate: number; usdSpend: number; updatedAt: string } | null;
};

export type AdAccount = {
  id: string;
  label: string;
  ad_account_id: string;
  ads_token: string | null;
  /** Moeda da conta na Meta (ex.: "BRL", "USD") — sem conversão, só rótulo. */
  currency: string | null;
  /** Silencia o alerta de WhatsApp de "conta desativada" pra esta conta. */
  alerts_muted: boolean;
};

export function toYmd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Normaliza "123" ou "act_123" para "act_123". */
export function normalizeAccountId(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith("act_") ? trimmed : `act_${trimmed}`;
}

/** Períodos que tocam os últimos dias mudam (atribuição retroativa da Meta). */
export function cacheSecondsFor(until: Date): number {
  const daysAgo = (Date.now() - until.getTime()) / 86_400_000;
  return daysAgo > META_CACHE.recentWindowDays
    ? META_CACHE.historicalSeconds
    : META_CACHE.recentSeconds;
}

/** Soma um tipo de action do payload de insights. */
export function sumActions(list: unknown, type: string): number {
  if (!Array.isArray(list)) return 0;
  return list.reduce<number>((total, item) => {
    if (
      item &&
      typeof item === "object" &&
      (item as { action_type?: string }).action_type === type
    ) {
      const value = Number((item as { value?: unknown }).value);
      return total + (Number.isFinite(value) ? value : 0);
    }
    return total;
  }, 0);
}

/**
 * Leads de formulário instantâneo (Lead Ads). A Meta reporta o mesmo número
 * como `onsite_conversion.lead_grouped` e, em algumas contas/versões, como
 * `leadgen_grouped` — usa o primeiro e só cai no segundo se ele faltar (somar
 * os dois contaria em dobro). Não usa `lead`, que mistura com o lead do pixel.
 */
export function sumFormLeads(list: unknown): number {
  return (
    sumActions(list, "onsite_conversion.lead_grouped") ||
    sumActions(list, "leadgen_grouped")
  );
}

/** Contas de anúncio da área, com o ads_token já decifrado. SOMENTE no servidor. */
export async function getAdAccounts(areaId: string): Promise<AdAccount[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("meta_ad_accounts")
    .select("id, label, ad_account_id, ads_token, currency, alerts_muted")
    .eq("area_id", areaId);

  if (error || !data) return [];

  const accounts = await Promise.all(
    data.map(async (row) => {
      const cipher = row.ads_token as string | null;
      let token: string | null = null;
      if (cipher) {
        try {
          token = await decryptSecret(cipher);
        } catch (err) {
          console.error("[meta] falha ao decifrar ads_token:", err);
        }
      }
      return { ...row, ads_token: token } as AdAccount;
    }),
  );

  return accounts;
}

/**
 * Insights agregados da área no período (todas as contas, ou uma específica).
 * Nunca lança: em caso de falha devolve zeros + a mensagem de erro, para o
 * painel continuar funcionando com os dados próprios.
 */
/**
 * `account_status` ATUAL de uma conta (1 = ativa) — usado pelo alerta de
 * conta de anúncio desativada, nunca pelo carregamento normal do painel.
 */
export async function getAccountStatus(
  token: string,
  adAccountId: string,
): Promise<{ status: number | null; name: string | null; error: string | null }> {
  try {
    const url =
      `${META_GRAPH_BASE}/${normalizeAccountId(adAccountId)}` +
      `?fields=name,account_status&access_token=${encodeURIComponent(token)}`;
    const response = await fetch(url, { cache: "no-store" });

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      return {
        status: null,
        name: null,
        error: body?.error?.message ?? `HTTP ${response.status}`,
      };
    }

    const data = (await response.json()) as { name?: string; account_status?: number };
    return {
      status: typeof data.account_status === "number" ? data.account_status : null,
      name: data.name ?? null,
      error: null,
    };
  } catch (err) {
    return {
      status: null,
      name: null,
      error: err instanceof Error ? err.message : "falha na requisição",
    };
  }
}

export type AdReviewStatus = {
  id: string;
  name: string;
  effectiveStatus: string;
  /** Motivo(s) de reprovação já achatados num texto — null quando não reprovado ou sem detalhe. */
  reason: string | null;
};

/**
 * `ad_review_feedback` (validado contra anúncios reprovados reais): objeto
 * com uma chave por grupo de revisão (ex.: "global"), cada uma mapeando
 * categoria → texto do motivo. Achata tudo numa lista, sem assumir que só
 * existe "global" — nem quantas categorias vêm dentro de cada grupo.
 */
function extractRejectionReason(feedback: unknown): string | null {
  if (!feedback || typeof feedback !== "object") return null;

  const reasons: string[] = [];
  for (const group of Object.values(feedback as Record<string, unknown>)) {
    if (!group || typeof group !== "object") continue;
    for (const text of Object.values(group as Record<string, unknown>)) {
      if (typeof text === "string" && text.trim()) reasons.push(text.trim());
    }
  }

  return reasons.length > 0 ? [...new Set(reasons)].join(" | ") : null;
}

/**
 * `effective_status`/`ad_review_feedback` de TODOS os anúncios da conta —
 * usado pelo alerta de criativo reprovado. Limite de 500 sem paginação
 * (mesma convenção já usada em `fetchAdInsights`/`fetchEntities`,
 * meta/campaigns.ts — contas com mais de 500 anúncios ativos podem perder
 * cobertura, limitação pré-existente no projeto, não introduzida aqui).
 */
export async function getAdReviewStatuses(
  token: string,
  adAccountId: string,
): Promise<{ data: AdReviewStatus[]; error: string | null }> {
  try {
    const url =
      `${META_GRAPH_BASE}/${normalizeAccountId(adAccountId)}/ads` +
      `?fields=id,name,effective_status,ad_review_feedback&limit=500&access_token=${encodeURIComponent(token)}`;
    const response = await fetch(url, { cache: "no-store" });

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      return { data: [], error: body?.error?.message ?? `HTTP ${response.status}` };
    }

    const payload = (await response.json()) as { data?: unknown[] };
    const data = (payload.data ?? []).map((raw) => {
      const row = raw as Record<string, unknown>;
      return {
        id: String(row.id ?? ""),
        name: typeof row.name === "string" ? row.name : String(row.id ?? ""),
        effectiveStatus: typeof row.effective_status === "string" ? row.effective_status : "",
        reason: extractRejectionReason(row.ad_review_feedback),
      };
    });

    return { data, error: null };
  } catch (err) {
    return {
      data: [],
      error: err instanceof Error ? err.message : "falha na requisição",
    };
  }
}

export async function getAreaInsights(
  areaId: string,
  from: Date,
  to: Date,
  accountFilter?: string,
): Promise<MetaResult> {
  const all = await getAdAccounts(areaId);
  const accounts = accountFilter
    ? all.filter((a) => a.id === accountFilter)
    : all;

  // Área de demonstração: números fictícios, sem chamar a Meta.
  if (accounts.length > 0 && (await isDemoArea(areaId))) {
    return demoAreaInsights(from, to);
  }

  if (accounts.length === 0) {
    return {
      insights: EMPTY_INSIGHTS,
      dailySpend: {},
      configured: all.length > 0,
      errors: [],
      fx: null,
    };
  }

  // Contas reais: os opcionais começam em 0 (zero medido ≠ indisponível).
  const totals: MetaInsights = {
    ...EMPTY_INSIGHTS,
    linkClicks: 0,
    conversations: 0,
    formLeads: 0,
  };
  const dailySpend: Record<string, number> = {};
  const errors: string[] = [];

  // Conta de anúncio em dólar: converte gasto/receita pra BRL antes de somar
  // (cada conta com a sua própria moeda — nunca aplica a taxa em cima do
  // total já misturado). `venda` do câmbio: o que custa comprar dólar
  // pagando em real, o lado certo pra converter uma DESPESA em dólar.
  const hasUsdAccount = accounts.some((a) => a.currency?.toUpperCase() === "USD");
  const rate = hasUsdAccount ? await getUsdToBrlRate() : null;
  let usdSpendRaw = 0;

  if (hasUsdAccount && !rate) {
    errors.push(
      "Câmbio USD→BRL indisponível — gasto/receita de conta(s) em dólar pode estar incorreto nesta carga.",
    );
  }

  // Contas são independentes entre si (mesmo motivo já aplicado em
  // src/lib/meta/campaigns.ts) — antes buscava uma de cada vez, somando a
  // latência de todas; agora rodam em paralelo.
  const perAccountResults = await Promise.all(
    accounts.map(async (account) => {
      const accountErrors: string[] = [];

      if (!account.ads_token) {
        accountErrors.push(`${account.label}: token não configurado`);
        return { errors: accountErrors, rows: [] as Record<string, unknown>[], isUsd: false, fx: 1 };
      }

      const allowed = await rateLimit(
        `meta:${account.id}`,
        META_RATE_LIMIT.max,
        META_RATE_LIMIT.windowSeconds,
      );
      if (!allowed) {
        accountErrors.push(`${account.label}: rate limit interno atingido`);
        return { errors: accountErrors, rows: [] as Record<string, unknown>[], isUsd: false, fx: 1 };
      }

      const params = new URLSearchParams({
        fields: "spend,impressions,clicks,inline_link_clicks,actions,action_values",
        time_range: JSON.stringify({ since: toYmd(from), until: toYmd(to) }),
        // Uma linha por dia: a mesma chamada serve para o total e para o gráfico.
        time_increment: "1",
        access_token: account.ads_token,
      });

      const url = `${META_GRAPH_BASE}/${normalizeAccountId(account.ad_account_id)}/insights?${params}`;
      const isUsd = account.currency?.toUpperCase() === "USD";
      const fx = isUsd && rate ? rate.usdToBrl : 1;

      try {
        const response = await fetch(url, {
          next: { revalidate: cacheSecondsFor(to) },
        });

        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          accountErrors.push(
            `${account.label}: ${body?.error?.message ?? `HTTP ${response.status}`}`,
          );
          return { errors: accountErrors, rows: [] as Record<string, unknown>[], isUsd, fx };
        }

        const payload = (await response.json()) as { data?: unknown[] };
        return {
          errors: accountErrors,
          rows: (payload.data ?? []) as Record<string, unknown>[],
          isUsd,
          fx,
        };
      } catch (err) {
        accountErrors.push(
          `${account.label}: ${err instanceof Error ? err.message : "falha na requisição"}`,
        );
        return { errors: accountErrors, rows: [] as Record<string, unknown>[], isUsd, fx };
      }
    }),
  );

  for (const { errors: accountErrors, rows, isUsd, fx } of perAccountResults) {
    errors.push(...accountErrors);

    for (const row of rows) {
      const r = row;
      const rawSpend = Number(r.spend) || 0;
      const rawRevenue = sumActions(r.action_values, "purchase");
      const spend = rawSpend * fx;

      if (isUsd) usdSpendRaw += rawSpend;

      totals.spend += spend;
      totals.impressions += Number(r.impressions) || 0;
      totals.clicks += Number(r.clicks) || 0;
      totals.metaPurchases += sumActions(r.actions, "purchase");
      totals.metaRevenue += rawRevenue * fx;
      totals.initiateCheckout += sumActions(r.actions, "initiate_checkout");
      totals.landingPageView += sumActions(r.actions, "landing_page_view");
      totals.linkClicks = (totals.linkClicks ?? 0) + (Number(r.inline_link_clicks) || 0);
      totals.conversations =
        (totals.conversations ?? 0) +
        sumActions(r.actions, "onsite_conversion.messaging_conversation_started_7d");
      totals.formLeads = (totals.formLeads ?? 0) + sumFormLeads(r.actions);

      // Com time_increment=1 cada linha traz date_start (YYYY-MM-DD).
      const day = typeof r.date_start === "string" ? r.date_start : null;
      if (day) dailySpend[day] = (dailySpend[day] ?? 0) + spend;
    }
  }

  return {
    insights: totals,
    dailySpend,
    configured: true,
    errors,
    fx: hasUsdAccount && rate ? { rate: rate.usdToBrl, usdSpend: usdSpendRaw, updatedAt: rate.updatedAt } : null,
  };
}
