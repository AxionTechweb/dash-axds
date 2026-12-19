/**
 * Contas puras do Mapa de Calor (sem `server-only`: testável). Mesmas regras da
 * versão 3.0: cliques em quadros de 2% da largura × 0,25% da altura (o y vira
 * fração da altura DAQUELA exibição, porque a mesma página tem alturas diferentes
 * em telas diferentes), alcance e atenção por faixa de 5%.
 */

export const BANDS = 20;
export const X_CELLS = 50;
export const Y_CELLS = 400;
export const MOBILE_MAX_WIDTH = 768;

export type HeatDevice = "mobile" | "desktop";

export type HeatViewRow = {
  doc_height: number;
  depth: number;
  clicks: string;
  attention: string;
  /** JSON [[nº do botão, texto, destino], ...] — ausente antes da migration 0017 */
  checkout_clicks?: string | null;
};

export type CheckoutButtonStat = {
  /** ordem do botão entre os botões de checkout da página (1 = o primeiro de cima) */
  index: number;
  label: string;
  target: string;
  clicks: number;
  /** exibições com pelo menos um clique neste botão */
  views: number;
  /** % das exibições medidas */
  rate: number;
  /** onde o botão fica: % da altura da página (média dos cliques), null se não veio */
  position: number | null;
};

export type HeatmapData = {
  views: number;
  docHeight: number;
  avgDepth: number;
  /** [x do quadro 0–49, y do quadro 0–399, cliques] */
  clicks: [number, number, number][];
  /** % das exibições que chegaram a cada faixa (20 números) */
  reach: number[];
  /** segundos médios na tela de cada faixa (20 números) */
  attention: number[];
  /** cliques em cada botão de checkout, na ordem da página */
  checkoutButtons: CheckoutButtonStat[];
};

export const deviceOf = (width: number): HeatDevice => (width < MOBILE_MAX_WIDTH ? "mobile" : "desktop");

/** Origem + caminho, sem query string nem âncora (session_id, UTMs etc. não separam páginas). */
export function pageKey(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const path = u.pathname.replace(/\/+$/, "") || "/";
    return `${u.protocol}//${u.host.toLowerCase()}${path}`.slice(0, 500);
  } catch {
    return null;
  }
}

function parseArray(raw: string): unknown[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

const median = (xs: number[]) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

export function aggregateHeatmap(rows: HeatViewRow[]): HeatmapData {
  const n = rows.length;
  const cells = new Map<number, number>();
  const attention = new Array<number>(BANDS).fill(0);
  const reachCount = new Array<number>(BANDS).fill(0);
  let depthSum = 0;
  const buttons = new Map<
    string,
    { index: number; target: string; labels: Map<string, number>; clicks: number; views: number; posSum: number; posN: number }
  >();

  for (const r of rows) {
    const seen = new Set<string>();
    for (const c of parseArray(r.checkout_clicks ?? "[]")) {
      if (!Array.isArray(c) || c.length < 3) continue;
      const index = Math.max(0, Math.round(Number(c[0]) || 0));
      const label = String(c[1] ?? "").trim();
      const target = String(c[2] ?? "");
      const key = `${index}|${target}`;
      const b = buttons.get(key) ?? { index, target, labels: new Map(), clicks: 0, views: 0, posSum: 0, posN: 0 };
      b.clicks++;
      const pos = Number(c[3]);
      if (c.length >= 4 && Number.isFinite(pos) && pos >= 0 && pos <= 100) {
        b.posSum += pos;
        b.posN++;
      }
      if (label) b.labels.set(label, (b.labels.get(label) ?? 0) + 1);
      if (!seen.has(key)) {
        seen.add(key);
        b.views++;
      }
      buttons.set(key, b);
    }

    const h = Math.max(1, r.doc_height);
    const depth = Math.max(0, Math.min(100, r.depth));
    depthSum += depth;
    for (let b = 0; b < BANDS; b++) if (depth > b * 5) reachCount[b]++;

    for (const c of parseArray(r.clicks)) {
      if (!Array.isArray(c) || c.length < 2) continue;
      const x = Number(c[0]);
      const y = Number(c[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const xb = Math.min(X_CELLS - 1, Math.max(0, Math.floor(x / 20)));
      const yb = Math.min(Y_CELLS - 1, Math.max(0, Math.floor((y / h) * Y_CELLS)));
      const key = yb * X_CELLS + xb;
      cells.set(key, (cells.get(key) ?? 0) + 1);
    }

    const a = parseArray(r.attention);
    for (let b = 0; b < BANDS; b++) {
      const v = Number(a[b]);
      if (Number.isFinite(v) && v > 0) attention[b] += v;
    }
  }

  const clicks = [...cells.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3000)
    .map(([key, count]) => [key % X_CELLS, Math.floor(key / X_CELLS), count] as [number, number, number]);

  return {
    views: n,
    docHeight: Math.round(median(rows.map((r) => Math.max(1, r.doc_height)))),
    avgDepth: n ? Math.round(depthSum / n) : 0,
    clicks,
    reach: reachCount.map((c) => (n ? round1((c / n) * 100) : 0)),
    attention: attention.map((s) => (n ? round1(s / n) : 0)),
    checkoutButtons: [...buttons.values()]
      .map((b) => ({
        index: b.index,
        label: [...b.labels.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "",
        target: b.target,
        clicks: b.clicks,
        views: b.views,
        rate: n ? round1((b.views / n) * 100) : 0,
        position: b.posN ? Math.round(b.posSum / b.posN) : null,
      }))
      .sort((x, y) => (x.index || 999) - (y.index || 999) || y.clicks - x.clicks),
  };
}

export type AdEngagementRow = {
  adId: string;
  views: number;
  avgDepth: number;
  reachHalf: number;
  reachEnd: number;
  clicksPerView: number;
  avgSeconds: number;
  checkoutRate: number;
};

export function aggregateByAd(
  rows: { ad_id: string | null; depth: number; clicks: string; duration_s: number; checkout: number }[],
): AdEngagementRow[] {
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    if (!r.ad_id) continue;
    groups.set(r.ad_id, [...(groups.get(r.ad_id) ?? []), r]);
  }
  return [...groups.entries()]
    .map(([adId, g]) => {
      const n = g.length;
      const avg = (f: (r: (typeof g)[number]) => number) => g.reduce((s, r) => s + f(r), 0) / n;
      return {
        adId,
        views: n,
        avgDepth: round1(avg((r) => r.depth)),
        reachHalf: round1(avg((r) => (r.depth >= 50 ? 100 : 0))),
        reachEnd: round1(avg((r) => (r.depth >= 90 ? 100 : 0))),
        clicksPerView: Math.round(avg((r) => parseArray(r.clicks).length) * 100) / 100,
        avgSeconds: Math.round(avg((r) => r.duration_s)),
        checkoutRate: round1(avg((r) => (r.checkout ? 100 : 0))),
      };
    })
    .sort((a, b) => b.views - a.views);
}
