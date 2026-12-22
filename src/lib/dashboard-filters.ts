import "server-only";

import { CHECKOUT_PLATFORMS } from "@/lib/checkout/platforms";
import { getDb } from "@/lib/db/client";
import { getMetaEntities } from "@/lib/meta/campaigns";
import { getAdAccounts } from "@/lib/meta/client";
import { resolveDashboardPeriod } from "@/lib/period";

export type Option = { value: string; label: string };
export type FilterOptions = {
  accounts: Option[];
  sources: Option[];
  platforms: Option[];
  products: Option[];
  campaigns: Option[];
  methods: Option[];
};

const OPTION_LIMIT = 200;

/** Valores que já apareceram nas vendas da área (últimos 365 dias). */
async function distinct(areaId: string, column: string): Promise<string[]> {
  const db = await getDb();
  const since = new Date(Date.now() - 365 * 86_400_000).toISOString();
  const { results } = await db
    .prepare(
      `SELECT ${column} AS v, COUNT(*) AS n FROM purchases
        WHERE area_id = ? AND created_at >= ? AND ${column} IS NOT NULL AND TRIM(${column}) <> ''
        GROUP BY ${column} ORDER BY n DESC LIMIT ${OPTION_LIMIT}`,
    )
    .bind(areaId, since)
    .all();
  return ((results ?? []) as { v: string }[]).map((r) => String(r.v));
}

export async function getFilterOptions(areaId: string): Promise<FilterOptions> {
  const safe = (p: Promise<string[]>) => p.catch(() => [] as string[]);
  const [accounts, sources, platforms, products, campaigns, methods] = await Promise.all([
    getAdAccounts(areaId).catch(() => []),
    safe(distinct(areaId, "utm_source")),
    safe(distinct(areaId, "plataforma")),
    safe(distinct(areaId, "produto")),
    safe(distinct(areaId, "utm_campaign")),
    safe(distinct(areaId, "payment_method")),
  ]);
  const plain = (vs: string[]) => vs.map((v) => ({ value: v, label: v }));
  const platformLabel = new Map(CHECKOUT_PLATFORMS.map((p) => [p.id, p.label]));
  return {
    accounts: accounts.map((a) => ({ value: a.id, label: a.label || a.ad_account_id })),
    sources: plain(sources),
    platforms: platforms.map((v) => ({ value: v, label: platformLabel.get(v as never) ?? v })),
    products: plain(products),
    campaigns: plain(campaigns),
    methods: plain(methods),
  };
}

/**
 * ad_ids dos anúncios da conta escolhida com entrega no período (a Meta só
 * lista anúncio com dado no intervalo). Venda de anúncio que não rodou no
 * período fica de fora do filtro por conta.
 */
export async function accountAdIds(areaId: string, accountId: string, from: Date, to: Date): Promise<Set<string>> {
  try {
    const res = await getMetaEntities(areaId, "ad", from, to, accountId);
    return new Set(res.rows.map((e) => e.id));
  } catch {
    return new Set();
  }
}

/** Data da primeira venda da área (para o período "Máximo"). */
export async function firstSaleAt(areaId: string): Promise<Date | null> {
  try {
    const db = await getDb();
    const row = (await db
      .prepare("SELECT MIN(created_at) AS first FROM purchases WHERE area_id = ?")
      .bind(areaId)
      .first()) as { first: string | null } | null;
    const d = row?.first ? new Date(row.first) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  } catch {
    return null;
  }
}

/**
 * Período das telas com "Período de visualização" (Dashboard, Campanhas,
 * Vendas e a exportação de Vendas): busca a primeira venda só para "Máximo".
 */
export async function resolvePagePeriod(
  areaId: string | null,
  params: { period?: string | string[]; from?: string | string[]; to?: string | string[] },
) {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const p = { period: one(params.period), from: one(params.from), to: one(params.to) };
  return resolveDashboardPeriod(p, areaId && p.period === "max" ? await firstSaleAt(areaId) : null);
}
