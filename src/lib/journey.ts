import "server-only";

import { maskEmail } from "@/lib/format";
import { getMetaEntities } from "@/lib/meta/campaigns";
import { createClient } from "@/lib/supabase/server";
import { extractAdId } from "@/lib/webhooks/parse";

/**
 * Jornada do cliente: quem comprou no período, por quais criativos passou
 * antes (dia e horário de cada acesso), qual levou à venda e quanto cada
 * criativo vendeu sozinho (last click) ou ajudou a vender (assistência).
 *
 * Identificação: a compra já chega casada com o visitante (`purchases.user_id`,
 * pelo SRC/sck ou por e-mail/telefone — ver `match`). Os eventos desse
 * visitante em `events_log` nos 30 dias antes da compra formam a jornada.
 *
 * Acesso = um bloco de eventos do visitante sem pausa maior que 30 minutos (o
 * mesmo corte de sessão do GA). O criativo do acesso vem do utm_content do
 * primeiro evento do bloco que tiver um: o ad_id numérico de dentro dele
 * ({{ad.name}}|{{ad.id}}, ver DEFAULT_URL_TAGS) ou, sem id, o próprio texto.
 *
 * Regras de crédito, por pedido:
 *  - Last click: o `ad_id` que o webhook gravou na compra — o mesmo que a tela
 *    de Criativos usa, para os números baterem. Sem ele, o último criativo
 *    visto antes da compra.
 *  - Assistência: cada outro criativo distinto da jornada recebe a venda
 *    inteira como "ajudou". Rever o criativo do last click não conta.
 *  - Linear: o valor dividido igualmente entre os criativos distintos.
 */

export const LOOKBACK_DAYS = 30;
const SESSION_GAP_MS = 30 * 60_000;
const ORDERS_LIMIT = 1000;
const EVENTS_LIMIT = 50_000;
/** O D1 aceita no máximo ~100 parâmetros por consulta; o `.in()` vai em lotes. */
const IN_CHUNK = 80;

export type TouchRole = "last_click" | "assist" | "repeat" | "none";

export type JourneyTouch = {
  id: string;
  startedAt: string;
  creativeKey: string | null;
  creativeName: string | null;
  campaignName: string | null;
  source: string;
  landingPage: string | null;
  pageViews: number;
  hadCheckout: boolean;
  role: TouchRole;
};

export type CustomerJourney = {
  orderKey: string;
  soldAt: string;
  amount: number;
  productName: string | null;
  email: string | null;
  matchMethod: string | null;
  lastClickCreative: string | null;
  creatives: string[];
  hoursToPurchase: number | null;
  touches: JourneyTouch[];
};

export type CreativeContribution = {
  key: string;
  name: string;
  campaignName: string | null;
  lastClickSales: number;
  lastClickRevenue: number;
  assistedSales: number;
  assistedRevenue: number;
  linearSales: number;
  linearRevenue: number;
  touches: number;
  impressions: number;
  spend: number;
  metaPurchases: number;
  /** null sem gasto: ROAS indefinido, não zero. */
  roasLastClick: number | null;
  roasTotal: number | null;
};

export type JourneysSummary = {
  totalOrders: number;
  trackedOrders: number;
  trackedRevenue: number;
  ordersWithCreative: number;
  multiCreativeOrders: number;
  averageTouches: number;
  averageHoursToPurchase: number | null;
};

export type CustomerJourneysResult = {
  summary: JourneysSummary;
  creatives: CreativeContribution[];
  journeys: CustomerJourney[];
  metaConfigured: boolean;
  metaErrors: string[];
};

type PurchaseRow = {
  transaction_id: string;
  created_at: string;
  user_id: string | null;
  email: string | null;
  produto: string | null;
  valor: number | string | null;
  ad_id: string | null;
  match: string | null;
  utm_content: string | null;
};

type EventRow = {
  user_id: string;
  event_name: string;
  created_at: string;
  utm_source: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  page_url: string | null;
};

type RawTouch = {
  startedAt: string;
  creativeKey: string | null;
  /** Nome tirado do utm_content ("Nome do anúncio|123..."), quando houver. */
  urlName: string | null;
  campaignFromUrl: string | null;
  source: string;
  landingPage: string | null;
  pageViews: number;
  hadCheckout: boolean;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const roas = (revenue: number, spend: number) =>
  spend > 0 ? Math.round((revenue / spend) * 100) / 100 : null;

/** "Nome|123|..." → "Nome"; o texto sem o pedaço numérico do id. */
function nameFromUtm(value: string | null, adId: string | null): string | null {
  if (!value) return null;
  const parts = value
    .split("|")
    .map((p) => p.trim())
    .filter((p) => p && p !== adId && !/^\d{5,25}$/.test(p));
  return parts[0] || null;
}

/** Criativo de um utm_content: o ad_id dentro dele, ou o texto inteiro. */
export function creativeKeyOf(utmContent: string | null): string | null {
  const value = utmContent?.trim();
  if (!value) return null;
  // Macro que a Meta não trocou (preview, link copiado do gerenciador).
  if (value.includes("{{")) return null;
  return extractAdId(value) ?? value;
}

function touchSource(e: Pick<EventRow, "utm_source" | "page_url">): string {
  const src = e.utm_source?.toLowerCase() ?? "";
  if (/^(fb|facebook|ig|instagram|meta)/.test(src)) return "Facebook Ads";
  if (/^(google|gads|adwords)/.test(src)) return "Google Ads";
  if (e.utm_source) return e.utm_source;
  if (e.page_url && /[?&]fbclid=/.test(e.page_url)) return "Facebook Ads";
  if (e.page_url && /[?&]gclid=/.test(e.page_url)) return "Google Ads";
  return "Acesso direto";
}

/** Só domínio + caminho: a query string (fbclid, e-mail em link de disparo) não sai do servidor. */
function shortPath(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return null;
  }
}

/** Divide os eventos (já em ordem) de um visitante em acessos. */
export function splitTouches(events: EventRow[]): RawTouch[] {
  const touches: RawTouch[] = [];
  let current: { events: EventRow[]; last: number } | null = null;

  const flush = () => {
    if (!current) return;
    const evs = current.events;
    const withUtm = evs.find((e) => creativeKeyOf(e.utm_content)) ?? evs.find((e) => e.utm_source);
    const key = withUtm ? creativeKeyOf(withUtm.utm_content) : null;
    const adId = key && /^\d{5,25}$/.test(key) ? key : null;
    touches.push({
      startedAt: evs[0].created_at,
      creativeKey: key,
      urlName: withUtm ? (adId ? nameFromUtm(withUtm.utm_content, adId) : null) : null,
      campaignFromUrl: withUtm ? nameFromUtm(withUtm.utm_campaign, null) : null,
      source: touchSource(withUtm ?? evs[0]),
      landingPage: shortPath(evs.find((e) => e.page_url)?.page_url ?? null),
      pageViews: evs.filter((e) => e.event_name === "page_view").length,
      hadCheckout: evs.some((e) => e.event_name === "initiate_checkout"),
    });
  };

  for (const e of events) {
    const t = new Date(e.created_at).getTime();
    if (!current || t - current.last > SESSION_GAP_MS) {
      flush();
      current = { events: [e], last: t };
    } else {
      current.events.push(e);
      current.last = t;
    }
  }
  flush();
  return touches;
}

function label(key: string, name: string | null): string {
  if (name) return name;
  return /^\d{6,}$/.test(key) ? `Anúncio ${key}` : key;
}

type OrderInput = {
  orderKey: string;
  soldAt: string;
  amount: number;
  productName: string | null;
  email: string | null;
  matchMethod: string | null;
  /** ad_id gravado pelo webhook — o last click oficial do painel. */
  adId: string | null;
  touches: RawTouch[];
};

type AdInfo = { name: string | null; campaignName: string | null };

/** Distribui o crédito. Puro, sem I/O — é o que os testes exercitam. */
export function buildCustomerJourneys(
  orders: OrderInput[],
  totalOrders: number,
  adInfo: Map<string, AdInfo> = new Map(),
): Omit<CustomerJourneysResult, "metaConfigured" | "metaErrors"> {
  const creatives = new Map<string, CreativeContribution>();

  const creativeOf = (key: string, hint?: { name: string | null; campaign: string | null }) => {
    let c = creatives.get(key);
    const info = adInfo.get(key);
    if (!c) {
      c = {
        key,
        name: label(key, info?.name ?? hint?.name ?? null),
        campaignName: info?.campaignName ?? hint?.campaign ?? null,
        lastClickSales: 0,
        lastClickRevenue: 0,
        assistedSales: 0,
        assistedRevenue: 0,
        linearSales: 0,
        linearRevenue: 0,
        touches: 0,
        impressions: 0,
        spend: 0,
        metaPurchases: 0,
        roasLastClick: null,
        roasTotal: null,
      };
      creatives.set(key, c);
    } else {
      if (c.name.startsWith("Anúncio ") && hint?.name && !info?.name) c.name = hint.name;
      if (!c.campaignName && hint?.campaign) c.campaignName = hint.campaign;
    }
    return c;
  };

  const journeys: CustomerJourney[] = [];
  let totalTouches = 0;
  let hoursSum = 0;
  let hoursCount = 0;
  let ordersWithCreative = 0;
  let multiCreativeOrders = 0;
  let trackedRevenue = 0;

  for (const order of orders) {
    const amount = order.amount;
    trackedRevenue += amount;
    const touches = [...order.touches].sort(
      (a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime(),
    );
    totalTouches += touches.length;

    const distinct: string[] = [];
    for (const t of touches) {
      if (!t.creativeKey) continue;
      creativeOf(t.creativeKey, { name: t.urlName, campaign: t.campaignFromUrl }).touches += 1;
      if (!distinct.includes(t.creativeKey)) distinct.push(t.creativeKey);
    }

    let lastClick: string | null = order.adId;
    if (!lastClick) {
      for (let i = touches.length - 1; i >= 0; i--) {
        if (touches[i].creativeKey) {
          lastClick = touches[i].creativeKey;
          break;
        }
      }
    }
    // A venda veio com ad_id que não apareceu nos acessos (evento perdido,
    // outro navegador): o criativo entra na jornada mesmo assim.
    if (lastClick && !distinct.includes(lastClick)) {
      creativeOf(lastClick);
      distinct.push(lastClick);
    }

    if (lastClick) {
      ordersWithCreative += 1;
      const c = creatives.get(lastClick)!;
      c.lastClickSales += 1;
      c.lastClickRevenue += amount;
    }
    if (distinct.length > 1) multiCreativeOrders += 1;
    for (const key of distinct) {
      const c = creatives.get(key)!;
      if (key !== lastClick) {
        c.assistedSales += 1;
        c.assistedRevenue += amount;
      }
      c.linearSales += 1 / distinct.length;
      c.linearRevenue += amount / distinct.length;
    }

    let lastClickIdx = -1;
    if (lastClick) {
      for (let i = touches.length - 1; i >= 0; i--) {
        if (touches[i].creativeKey === lastClick) {
          lastClickIdx = i;
          break;
        }
      }
    }

    const first = touches[0];
    const hours = first
      ? (new Date(order.soldAt).getTime() - new Date(first.startedAt).getTime()) / 3_600_000
      : null;
    const validHours = hours != null && hours >= 0 ? hours : null;
    if (validHours != null) {
      hoursSum += validHours;
      hoursCount += 1;
    }

    journeys.push({
      orderKey: order.orderKey,
      soldAt: order.soldAt,
      amount: round2(amount),
      productName: order.productName,
      email: order.email,
      matchMethod: order.matchMethod,
      lastClickCreative: lastClick,
      creatives: distinct,
      hoursToPurchase: validHours != null ? Math.round(validHours * 10) / 10 : null,
      touches: touches.map((t, i) => ({
        id: `${order.orderKey}:${i}`,
        startedAt: t.startedAt,
        creativeKey: t.creativeKey,
        creativeName: t.creativeKey ? creatives.get(t.creativeKey)!.name : null,
        campaignName: t.creativeKey ? creatives.get(t.creativeKey)!.campaignName : null,
        source: t.source,
        landingPage: t.landingPage,
        pageViews: t.pageViews,
        hadCheckout: t.hadCheckout,
        role: !t.creativeKey
          ? "none"
          : i === lastClickIdx
            ? "last_click"
            : t.creativeKey === lastClick
              ? "repeat"
              : "assist",
      })),
    });
  }

  const list = [...creatives.values()].map((c) => ({
    ...c,
    lastClickRevenue: round2(c.lastClickRevenue),
    assistedRevenue: round2(c.assistedRevenue),
    linearSales: Math.round(c.linearSales * 100) / 100,
    linearRevenue: round2(c.linearRevenue),
  }));

  const tracked = orders.length;
  return {
    summary: {
      totalOrders,
      trackedOrders: tracked,
      trackedRevenue: round2(trackedRevenue),
      ordersWithCreative,
      multiCreativeOrders,
      averageTouches: tracked > 0 ? Math.round((totalTouches / tracked) * 10) / 10 : 0,
      averageHoursToPurchase: hoursCount > 0 ? Math.round((hoursSum / hoursCount) * 10) / 10 : null,
    },
    creatives: list,
    journeys,
  };
}

type SpendRow = {
  adId: string;
  name: string;
  campaignName: string | null;
  spend: number;
  impressions: number;
  metaPurchases: number;
};

/**
 * Junta o que a Meta reporta (impressões, gasto, compras do pixel) aos
 * criativos da jornada, pelo ad_id. Anúncio que gastou e não aparece em
 * nenhuma jornada entra com vendas zero — escondê-lo deixaria a tabela otimista.
 */
export function mergeCreativeSpend(
  creatives: CreativeContribution[],
  spendRows: SpendRow[],
): CreativeContribution[] {
  const byKey = new Map(creatives.map((c) => [c.key, { ...c }]));

  for (const row of spendRows) {
    let c = byKey.get(row.adId);
    if (!c) {
      if (row.spend <= 0 && row.impressions <= 0 && row.metaPurchases <= 0) continue;
      c = {
        key: row.adId,
        name: label(row.adId, row.name),
        campaignName: row.campaignName,
        lastClickSales: 0,
        lastClickRevenue: 0,
        assistedSales: 0,
        assistedRevenue: 0,
        linearSales: 0,
        linearRevenue: 0,
        touches: 0,
        impressions: 0,
        spend: 0,
        metaPurchases: 0,
        roasLastClick: null,
        roasTotal: null,
      };
      byKey.set(c.key, c);
    }
    c.impressions += row.impressions;
    c.spend = round2(c.spend + row.spend);
    c.metaPurchases += row.metaPurchases;
    // O nome atual da Meta vale mais que o que ficou gravado na URL do clique.
    if (row.name) c.name = row.name;
    if (!c.campaignName && row.campaignName) c.campaignName = row.campaignName;
  }

  return [...byKey.values()]
    .map((c) => ({
      ...c,
      roasLastClick: roas(c.lastClickRevenue, c.spend),
      roasTotal: roas(c.lastClickRevenue + c.assistedRevenue, c.spend),
    }))
    .sort(
      (a, b) =>
        b.lastClickRevenue + b.assistedRevenue - (a.lastClickRevenue + a.assistedRevenue) ||
        b.spend - a.spend ||
        a.name.localeCompare(b.name, "pt-BR"),
    );
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export async function getCustomerJourneys(
  areaId: string,
  from: Date,
  to: Date,
): Promise<CustomerJourneysResult> {
  const supabase = await createClient();

  const [{ data: purchaseData }, { count: totalCount }, meta] = await Promise.all([
    supabase
      .from("purchases")
      .select("transaction_id, created_at, user_id, email, produto, valor, ad_id, match, utm_content")
      .eq("area_id", areaId)
      .eq("status", "approved")
      .not("user_id", "is", null)
      .gte("created_at", from.toISOString())
      .lte("created_at", to.toISOString())
      .order("created_at", { ascending: false })
      .limit(ORDERS_LIMIT),
    supabase
      .from("purchases")
      .select("id", { count: "exact", head: true })
      .eq("area_id", areaId)
      .eq("status", "approved")
      .gte("created_at", from.toISOString())
      .lte("created_at", to.toISOString()),
    getMetaEntities(areaId, "ad", from, to).catch(() => ({
      rows: [],
      configured: false,
      errors: ["Não foi possível ler a Meta agora."],
    })),
  ]);

  const purchases = (purchaseData ?? []) as PurchaseRow[];

  // Eventos dos compradores desde 30 dias antes da compra mais antiga.
  const userIds = [...new Set(purchases.map((p) => p.user_id!).filter(Boolean))];
  const oldest = purchases.reduce(
    (min, p) => Math.min(min, new Date(p.created_at).getTime()),
    from.getTime(),
  );
  const since = new Date(oldest - LOOKBACK_DAYS * 86_400_000).toISOString();

  const eventsByUser = new Map<string, EventRow[]>();
  const batches = await Promise.all(
    chunks(userIds, IN_CHUNK).map((ids) =>
      supabase
        .from("events_log")
        .select("user_id, event_name, created_at, utm_source, utm_campaign, utm_content, page_url")
        .eq("area_id", areaId)
        .in("user_id", ids)
        .gte("created_at", since)
        .lte("created_at", to.toISOString())
        .order("created_at", { ascending: true })
        .limit(EVENTS_LIMIT),
    ),
  );
  for (const { data } of batches) {
    for (const row of (data ?? []) as EventRow[]) {
      const list = eventsByUser.get(row.user_id) ?? [];
      list.push(row);
      eventsByUser.set(row.user_id, list);
    }
  }
  for (const list of eventsByUser.values()) {
    list.sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  const orders: OrderInput[] = purchases.map((p) => {
    const sold = new Date(p.created_at).getTime();
    const windowStart = sold - LOOKBACK_DAYS * 86_400_000;
    const events = (eventsByUser.get(p.user_id!) ?? []).filter((e) => {
      const t = new Date(e.created_at).getTime();
      return t >= windowStart && t <= sold;
    });
    return {
      orderKey: p.transaction_id,
      soldAt: p.created_at,
      amount: Number(p.valor) || 0,
      productName: p.produto,
      // Vai para o navegador: só mascarado (LGPD), como em /vendas.
      email: p.email ? maskEmail(p.email) : null,
      matchMethod: p.match,
      adId: p.ad_id,
      touches: splitTouches(events),
    };
  });

  const spendRows: SpendRow[] = [];
  const adInfo = new Map<string, AdInfo>();
  for (const row of meta.rows) {
    adInfo.set(row.id, { name: row.name, campaignName: row.campaignName });
    spendRows.push({
      adId: row.id,
      name: row.name,
      campaignName: row.campaignName,
      spend: row.spend,
      impressions: row.impressions,
      metaPurchases: row.metaPurchases,
    });
  }

  const built = buildCustomerJourneys(orders, totalCount ?? purchases.length, adInfo);
  return {
    ...built,
    creatives: mergeCreativeSpend(built.creatives, spendRows),
    metaConfigured: meta.configured,
    metaErrors: meta.errors,
  };
}
