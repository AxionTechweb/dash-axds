import "server-only";

import type { FilterableSale } from "@/lib/dashboard-filters-model";
import { getProductTierMap, tierOf } from "@/lib/product-tiers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Atribuição LAST CLICK a partir dos DADOS PRÓPRIOS, sempre por `ad_id` exato
 * (nunca por nome de campanha).
 *
 * - Vendas/Faturamento: `purchases` aprovadas com ad_id.
 * - Checkouts: eventos `initiate_checkout` cujo utm_content é o ad_id.
 */
export type LastClickRow = {
  sales: number;
  revenue: number;
  checkouts: number;
};

export type LastClickMap = Map<string, LastClickRow>;

function emptyRow(): LastClickRow {
  return { sales: 0, revenue: 0, checkouts: 0 };
}

export async function getLastClickByAd(
  areaId: string,
  from: Date,
  to: Date,
): Promise<LastClickMap> {
  const map: LastClickMap = new Map();

  try {
    const supabase = await createClient();

    const [purchases, events] = await Promise.all([
      supabase
        .from("purchases")
        .select("ad_id, valor")
        .eq("area_id", areaId)
        .eq("status", "approved")
        .not("ad_id", "is", null)
        .gte("created_at", from.toISOString())
        .lte("created_at", to.toISOString())
        .limit(20_000),
      supabase
        .from("events_log")
        .select("utm_content")
        .eq("area_id", areaId)
        .eq("event_name", "initiate_checkout")
        .not("utm_content", "is", null)
        .gte("created_at", from.toISOString())
        .lte("created_at", to.toISOString())
        .limit(50_000),
    ]);

    for (const row of purchases.data ?? []) {
      const adId = row.ad_id as string | null;
      if (!adId) continue;
      const entry = map.get(adId) ?? emptyRow();
      entry.sales += 1;
      entry.revenue += Number(row.valor) || 0;
      map.set(adId, entry);
    }

    for (const row of events.data ?? []) {
      const adId = row.utm_content as string | null;
      // Só conta como checkout de anúncio se o utm_content for um ad_id.
      if (!adId || !/^\d{5,25}$/.test(adId)) continue;
      const entry = map.get(adId) ?? emptyRow();
      entry.checkouts += 1;
      map.set(adId, entry);
    }
  } catch {
    return map;
  }

  return map;
}

export type ProductTier = "vd" | "upsell" | "downsell" | "outro";

export type WeeklySalesRow = {
  sales: number;
  revenue: number;
  byTier: Record<ProductTier, { sales: number; revenue: number }>;
  refundValue: number;
  chargebackValue: number;
  canceledCount: number;
  /** Compradores distintos (email, com telefone como fallback) entre as vendas aprovadas. */
  uniqueBuyers: number;
};

export type WeeklySalesByAd = Map<string, WeeklySalesRow>;

function emptyWeeklySalesRow(): WeeklySalesRow {
  return {
    sales: 0,
    revenue: 0,
    byTier: {
      vd: { sales: 0, revenue: 0 },
      upsell: { sales: 0, revenue: 0 },
      downsell: { sales: 0, revenue: 0 },
      outro: { sales: 0, revenue: 0 },
    },
    refundValue: 0,
    chargebackValue: 0,
    canceledCount: 0,
    uniqueBuyers: 0,
  };
}

/**
 * Vendas aprovadas por `ad_id`, com a receita também quebrada por tier de
 * produto (`product_tiers` — produto sem mapeamento cai em "outro", nunca
 * quebra o cálculo). Usada pelo relatório semanal (src/lib/reports/weekly.ts).
 *
 * Usa o client ADMIN (service_role) em vez do SSR (`createClient`) porque
 * roda a partir do cron semanal — sem sessão de usuário nos cookies, a RLS
 * ("authenticated read") devolveria zero linhas.
 */
export async function getWeeklySalesByAdAndTier(
  areaId: string,
  from: Date,
  to: Date,
): Promise<WeeklySalesByAd> {
  const map: WeeklySalesByAd = new Map();
  const buyersByAd = new Map<string, Set<string>>();

  try {
    const admin = createAdminClient();

    const [purchases, tiers] = await Promise.all([
      admin
        .from("purchases")
        .select("ad_id, valor, produto, status, email, telefone")
        .eq("area_id", areaId)
        .in("status", ["approved", "refunded", "chargeback", "canceled"])
        .not("ad_id", "is", null)
        .gte("created_at", from.toISOString())
        .lte("created_at", to.toISOString())
        .limit(20_000),
      admin.from("product_tiers").select("produto, tier").eq("area_id", areaId),
    ]);

    const tierByProduct = new Map(
      (tiers.data ?? []).map((row) => [row.produto as string, row.tier as ProductTier]),
    );

    for (const row of purchases.data ?? []) {
      const adId = row.ad_id as string | null;
      if (!adId) continue;

      const value = Number(row.valor) || 0;
      const status = row.status as string;
      const entry = map.get(adId) ?? emptyWeeklySalesRow();

      if (status === "approved") {
        const tier = tierByProduct.get((row.produto as string) ?? "") ?? "outro";
        entry.sales += 1;
        entry.revenue += value;
        entry.byTier[tier].sales += 1;
        entry.byTier[tier].revenue += value;

        const buyerKey = (row.email as string | null) ?? (row.telefone as string | null);
        if (buyerKey) {
          const buyers = buyersByAd.get(adId) ?? new Set<string>();
          buyers.add(buyerKey);
          buyersByAd.set(adId, buyers);
        }
      } else if (status === "refunded") {
        entry.refundValue += value;
      } else if (status === "chargeback") {
        entry.chargebackValue += value;
      } else if (status === "canceled") {
        entry.canceledCount += 1;
      }

      map.set(adId, entry);
    }

    for (const [adId, buyers] of buyersByAd) {
      const entry = map.get(adId);
      if (entry) entry.uniqueBuyers = buyers.size;
    }
  } catch {
    return map;
  }

  return map;
}

/** Totais de page_view e checkouts do período (para o funil). */
export async function getFunnelBase(
  areaId: string,
  from: Date,
  to: Date,
): Promise<{ views: number; checkouts: number }> {
  try {
    const supabase = await createClient();

    const [views, checkouts] = await Promise.all([
      supabase
        .from("events_log")
        .select("id", { count: "exact", head: true })
        .eq("area_id", areaId)
        .eq("event_name", "page_view")
        .gte("created_at", from.toISOString())
        .lte("created_at", to.toISOString()),
      supabase
        .from("events_log")
        .select("id", { count: "exact", head: true })
        .eq("area_id", areaId)
        .eq("event_name", "initiate_checkout")
        .gte("created_at", from.toISOString())
        .lte("created_at", to.toISOString()),
    ]);

    return {
      views: views.count ?? 0,
      checkouts: checkouts.count ?? 0,
    };
  } catch {
    return { views: 0, checkouts: 0 };
  }
}

type ApprovedSaleWithRecovery = {
  valor: number;
  recovered: boolean;
  /** Tier do produto (Configurações → Tiers de produto). */
  tier: ProductTier;
  /**
   * ad_id a creditar: da PRÓPRIA venda quando não recuperada; do ABANDONO
   * original quando recuperada (decisão do usuário — o anúncio que trouxe o
   * lead na primeira tentativa é quem "gerou" a venda, mesmo que ela tenha
   * fechado depois por outro canal, ex.: WhatsApp, sem clique em anúncio novo).
   */
  adId: string | null;
};

/**
 * Vendas aprovadas do período, cada uma marcada como `recovered` quando o
 * comprador (email, com telefone como fallback) tinha um abandono de
 * checkout (`status = 'abandoned'`) ANTES dela — WhatsApp (Umbler Talk) é
 * hoje o único canal de recuperação deste negócio, mas o cálculo em si não
 * depende da API da Umbler (é só cruzamento de status próprio).
 *
 * O abandono pode ter acontecido antes do período selecionado (o cliente
 * some por dias e volta) — por isso busca abandonos em TODO o histórico,
 * mas só considera a venda aprovada que caiu dentro do período.
 */
async function getApprovedSalesWithRecoveryFlag(
  areaId: string,
  from: Date,
  to: Date,
  matches: ((s: FilterableSale) => boolean) | null = null,
): Promise<ApprovedSaleWithRecovery[]> {
  const supabase = await createClient();

  const [abandoned, approved, tiers] = await Promise.all([
    supabase
      .from("purchases")
      .select("email, telefone, ad_id, created_at")
      .eq("area_id", areaId)
      .eq("status", "abandoned")
      .lte("created_at", to.toISOString())
      .limit(20_000),
    supabase
      .from("purchases")
      .select("email, telefone, ad_id, valor, produto, created_at, status, payment_method, utm_source, utm_campaign, plataforma")
      .eq("area_id", areaId)
      .eq("status", "approved")
      .gte("created_at", from.toISOString())
      .lte("created_at", to.toISOString())
      .limit(20_000),
    getProductTierMap(areaId),
  ]);

  const buyerKey = (row: { email?: string | null; telefone?: string | null }) =>
    row.email ?? row.telefone ?? null;

  // Guarda o abandono MAIS ANTIGO por comprador (+ o ad_id daquele abandono)
  // — só precisa de um ponto de referência pra checar "a aprovação veio
  // depois de algum abandono" e creditar o anúncio certo.
  const earliestAbandonByBuyer = new Map<string, { at: number; adId: string | null }>();
  for (const row of abandoned.data ?? []) {
    const key = buyerKey(row);
    if (!key) continue;
    const at = new Date(row.created_at as string).getTime();
    const current = earliestAbandonByBuyer.get(key);
    if (!current || at < current.at) {
      earliestAbandonByBuyer.set(key, { at, adId: (row.ad_id as string | null) ?? null });
    }
  }

  const approvedRows = (approved.data ?? []).filter((row) => !matches || matches(row as FilterableSale));
  return approvedRows.map((row) => {
    const key = buyerKey(row);
    const abandon = key ? earliestAbandonByBuyer.get(key) : undefined;
    const recovered =
      abandon !== undefined && new Date(row.created_at as string).getTime() > abandon.at;
    return {
      valor: Number(row.valor) || 0,
      recovered,
      tier: tierOf(tiers, row.produto as string | null),
      adId: recovered ? (abandon?.adId ?? null) : ((row.ad_id as string | null) ?? null),
    };
  });
}

export type CartRecoveryMetrics = {
  /** Vendas aprovadas cujo comprador tinha um abandono de checkout ANTES dela. */
  count: number;
  revenue: number;
};

/** Usada em /dashboard e /umbler. */
export async function getCartRecoveryMetrics(
  areaId: string,
  from: Date,
  to: Date,
): Promise<CartRecoveryMetrics> {
  try {
    const sales = await getApprovedSalesWithRecoveryFlag(areaId, from, to);
    const recovered = sales.filter((s) => s.recovered);
    return {
      count: recovered.length,
      revenue: recovered.reduce((sum, s) => sum + s.valor, 0),
    };
  } catch {
    return { count: 0, revenue: 0 };
  }
}

export type RoasSegments = {
  frontRevenue: number;
  frontCount: number;
  upsellRevenue: number;
  upsellCount: number;
  downsellRevenue: number;
  downsellCount: number;
  recoveryRevenue: number;
  recoveryCount: number;
};

const EMPTY_ROAS_SEGMENTS: RoasSegments = {
  frontRevenue: 0,
  frontCount: 0,
  upsellRevenue: 0,
  upsellCount: 0,
  downsellRevenue: 0,
  downsellCount: 0,
  recoveryRevenue: 0,
  recoveryCount: 0,
};

/**
 * Acumula UMA venda num bucket de RoasSegments, em cima do objeto passado
 * (mutação direta — quem chama decide se é um acumulador único, área inteira,
 * ou um por ad_id). Recuperação tem PRIORIDADE sobre o valor — por decisão
 * explícita do usuário, uma venda de R$197 recuperada de um abandono NÃO
 * conta como Front, só como Recuperação (dentro do Backend). Sem isso, a
 * mesma receita apareceria nos dois ROAS ao mesmo tempo.
 */
function accumulateRoasSegment(segments: RoasSegments, sale: ApprovedSaleWithRecovery): void {
  if (sale.recovered) {
    segments.recoveryRevenue += sale.valor;
    segments.recoveryCount += 1;
    return;
  }

  // Front = VD + Outro (inclui produto ainda não classificado).
  const tier = sale.tier;
  if (tier === "vd" || tier === "outro") {
    segments.frontRevenue += sale.valor;
    segments.frontCount += 1;
  } else if (tier === "upsell") {
    segments.upsellRevenue += sale.valor;
    segments.upsellCount += 1;
  } else if (tier === "downsell") {
    segments.downsellRevenue += sale.valor;
    segments.downsellCount += 1;
  }
}

/**
 * Segmenta as vendas aprovadas do período pra "ROAS Front" vs "ROAS Backend"
 * (pedido do usuário): Front = produtos VD ou Outro, Backend = Upsell +
 * Downsell + Recuperação de carrinho — tier vem de Configurações → Tiers.
 */
export async function getRoasSegments(
  areaId: string,
  from: Date,
  to: Date,
  /** Filtros do Dashboard (null = todas as vendas aprovadas). */
  matches: ((s: FilterableSale) => boolean) | null = null,
): Promise<RoasSegments> {
  try {
    const sales = await getApprovedSalesWithRecoveryFlag(areaId, from, to, matches);
    const segments = { ...EMPTY_ROAS_SEGMENTS };
    for (const sale of sales) accumulateRoasSegment(segments, sale);
    return segments;
  } catch {
    return EMPTY_ROAS_SEGMENTS;
  }
}

/**
 * Mesma segmentação de `getRoasSegments`, mas quebrada por `ad_id` — usada
 * na tabela de desempenho por criativo (/vturb). Vendas sem ad_id atribuível
 * (nem na própria venda, nem no abandono original de uma recuperação) ficam
 * de fora — não há criativo pra creditar.
 */
export async function getRoasSegmentsByAd(
  areaId: string,
  from: Date,
  to: Date,
): Promise<Map<string, RoasSegments>> {
  const byAd = new Map<string, RoasSegments>();
  try {
    const sales = await getApprovedSalesWithRecoveryFlag(areaId, from, to);
    for (const sale of sales) {
      if (!sale.adId) continue;
      const segments = byAd.get(sale.adId) ?? { ...EMPTY_ROAS_SEGMENTS };
      accumulateRoasSegment(segments, sale);
      byAd.set(sale.adId, segments);
    }
  } catch {
    return new Map();
  }
  return byAd;
}

export type CartAbandonmentRow = {
  abandoned: number;
  approved: number;
  /** abandonados / (abandonados + aprovados) — null sem nenhum dos dois. */
  rate: number | null;
};

export type CartAbandonmentByAd = Map<string, CartAbandonmentRow>;

/**
 * Carrinhos abandonados por `ad_id` — direto do `status = 'abandoned'` da
 * própria venda (verdade vinda do webhook da Payt), não da recuperação via
 * Umbler: o objetivo aqui é medir o criativo que GEROU o abandono, então uma
 * venda recuperada depois por outro canal não é descontada da contagem.
 * Usada na tabela de desempenho por criativo (/vturb).
 */
export async function getCartAbandonmentByAd(
  areaId: string,
  from: Date,
  to: Date,
): Promise<CartAbandonmentByAd> {
  const byAd: CartAbandonmentByAd = new Map();
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from("purchases")
      .select("ad_id, status")
      .eq("area_id", areaId)
      .in("status", ["abandoned", "approved"])
      .not("ad_id", "is", null)
      .gte("created_at", from.toISOString())
      .lte("created_at", to.toISOString())
      .limit(20_000);

    const counts = new Map<string, { abandoned: number; approved: number }>();
    for (const row of data ?? []) {
      const adId = row.ad_id as string | null;
      if (!adId) continue;
      const entry = counts.get(adId) ?? { abandoned: 0, approved: 0 };
      if (row.status === "abandoned") entry.abandoned += 1;
      else entry.approved += 1;
      counts.set(adId, entry);
    }

    for (const [adId, c] of counts) {
      const total = c.abandoned + c.approved;
      byAd.set(adId, { ...c, rate: total > 0 ? c.abandoned / total : null });
    }
  } catch {
    return new Map();
  }
  return byAd;
}
