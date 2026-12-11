/**
 * Contas puras da página Visitantes (sem `server-only`: testável). Tudo em
 * visitantes ÚNICOS (user_id do track.js), para as etapas do funil serem
 * comparáveis: visitou → clicou no checkout → comprou.
 */

import { pageKey } from "@/lib/heatmap/calc";

/** Uma linha por visitante com page_view no período (1ª visita do período). */
export type VisitorRow = {
  user_id: string;
  page_url: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  referrer: string | null;
  first_at: string;
  pageviews: number;
  checkout: number;
};

export type DailyRow = { d: string; visitors: number; pageviews: number; checkouts: number };
export type SaleRow = { user_id: string | null; d: string; valor: number | null };

export type BreakdownRow = {
  key: string;
  hint: string | null;
  visitors: number;
  pagesPerVisitor: number;
  checkoutVisitors: number;
  checkoutRate: number;
  buyers: number;
  conversionRate: number;
  revenue: number;
};

export type VisitorsReport = {
  summary: {
    visitors: number;
    pageviews: number;
    pagesPerVisitor: number;
    returning: number;
    checkoutVisitors: number;
    checkoutRate: number;
    buyers: number;
    conversionRate: number;
    sales: number;
    matchedSales: number;
    revenue: number;
    visitorsChange: number | null;
  };
  daily: { date: string; visitors: number; pageviews: number; checkouts: number; sales: number }[];
  landing: BreakdownRow[];
  sources: BreakdownRow[];
  campaigns: BreakdownRow[];
};

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

const SOURCE_NAMES: Record<string, string> = {
  fb: "Facebook",
  facebook: "Facebook",
  ig: "Instagram",
  instagram: "Instagram",
  google: "Google",
  youtube: "YouTube",
  yt: "YouTube",
  tiktok: "TikTok",
  whatsapp: "WhatsApp",
  wa: "WhatsApp",
  email: "E-mail",
};

/**
 * Origem da visita: utm_source quando houver; senão o site de onde a pessoa
 * veio (referrer, menos o próprio site); senão "Direto".
 */
export function sourceOf(r: Pick<VisitorRow, "utm_source" | "utm_medium" | "referrer" | "page_url">): {
  key: string;
  hint: string | null;
} {
  const src = r.utm_source?.trim();
  if (src) {
    const name = SOURCE_NAMES[src.toLowerCase()] ?? src;
    return { key: name, hint: r.utm_medium?.trim() || null };
  }
  const ref = hostOf(r.referrer);
  if (ref && ref !== hostOf(r.page_url)) {
    if (/(^|\.)google\./.test(ref)) return { key: "Google", hint: "orgânico" };
    if (/facebook\.com$|fb\.com$|instagram\.com$/.test(ref)) {
      return { key: ref.includes("instagram") ? "Instagram" : "Facebook", hint: "orgânico" };
    }
    return { key: ref, hint: "link de outro site" };
  }
  return { key: "Direto", hint: "sem UTM nem site de origem" };
}

function breakdown(
  users: VisitorRow[],
  buyers: Map<string, number>,
  keyOf: (u: VisitorRow) => { key: string; hint: string | null } | null,
  limit = 50,
): BreakdownRow[] {
  const groups = new Map<string, { hint: string | null; rows: VisitorRow[] }>();
  for (const u of users) {
    const k = keyOf(u);
    if (!k) continue;
    const g = groups.get(k.key) ?? { hint: k.hint, rows: [] };
    g.rows.push(u);
    groups.set(k.key, g);
  }
  return [...groups.entries()]
    .map(([key, { hint, rows }]) => {
      const n = rows.length;
      const ck = rows.filter((r) => r.checkout).length;
      const bought = rows.filter((r) => buyers.has(r.user_id));
      return {
        key,
        hint,
        visitors: n,
        pagesPerVisitor: Math.round((rows.reduce((s, r) => s + r.pageviews, 0) / n) * 10) / 10,
        checkoutVisitors: ck,
        checkoutRate: pct(ck, n),
        buyers: bought.length,
        conversionRate: pct(bought.length, n),
        revenue: bought.reduce((s, r) => s + (buyers.get(r.user_id) ?? 0), 0),
      };
    })
    .sort((a, b) => b.visitors - a.visitors)
    .slice(0, limit);
}

function eachDay(from: Date, to: Date): string[] {
  const out: string[] = [];
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const end = to.getTime();
  while (d.getTime() <= end && out.length < 400) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

export function buildVisitorsReport(input: {
  users: VisitorRow[];
  daily: DailyRow[];
  sales: SaleRow[];
  prevVisitors: number;
  from: Date;
  to: Date;
}): VisitorsReport {
  const { users, daily, sales } = input;
  const visitorIds = new Set(users.map((u) => u.user_id));

  // Receita por comprador que é visitante do período (venda ligada à visita).
  const buyers = new Map<string, number>();
  let matchedSales = 0;
  let revenue = 0;
  for (const s of sales) {
    revenue += s.valor ?? 0;
    if (s.user_id && visitorIds.has(s.user_id)) {
      matchedSales++;
      buyers.set(s.user_id, (buyers.get(s.user_id) ?? 0) + (s.valor ?? 0));
    }
  }

  const n = users.length;
  const pageviews = users.reduce((s, u) => s + u.pageviews, 0);
  const checkoutVisitors = users.filter((u) => u.checkout).length;

  const byDay = new Map(daily.map((d) => [d.d, d]));
  const salesByDay = new Map<string, number>();
  for (const s of sales) salesByDay.set(s.d, (salesByDay.get(s.d) ?? 0) + 1);
  const days = eachDay(input.from, input.to);

  return {
    summary: {
      visitors: n,
      pageviews,
      pagesPerVisitor: n ? Math.round((pageviews / n) * 10) / 10 : 0,
      returning: users.filter((u) => u.pageviews >= 2).length,
      checkoutVisitors,
      checkoutRate: pct(checkoutVisitors, n),
      buyers: buyers.size,
      conversionRate: pct(buyers.size, n),
      sales: sales.length,
      matchedSales,
      revenue,
      visitorsChange: input.prevVisitors > 0 ? pct(n - input.prevVisitors, input.prevVisitors) : null,
    },
    daily: days.map((date) => ({
      date,
      visitors: Number(byDay.get(date)?.visitors ?? 0),
      pageviews: Number(byDay.get(date)?.pageviews ?? 0),
      checkouts: Number(byDay.get(date)?.checkouts ?? 0),
      sales: salesByDay.get(date) ?? 0,
    })),
    landing: breakdown(users, buyers, (u) => {
      const k = u.page_url ? pageKey(u.page_url) : null;
      return k ? { key: k, hint: null } : null;
    }),
    sources: breakdown(users, buyers, sourceOf),
    campaigns: breakdown(users, buyers, (u) => {
      const c = u.utm_campaign?.trim();
      return c ? { key: c, hint: sourceOf(u).key } : null;
    }),
  };
}
