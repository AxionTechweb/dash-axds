/**
 * Dados FICTÍCIOS da área de demonstração, gerados UM DIA POR VEZ.
 *
 * Mesmo dia → mesmas linhas, com os mesmos ids (`demo-…`). Por isso dá para
 * rodar de novo a qualquer hora com INSERT OR IGNORE: só entra o que ainda não
 * está no banco. Quem chama filtra pelo relógio (nada do futuro é gravado), e
 * o cron completa o resto nas rodadas seguintes. Ver src/lib/demo/refresh.ts.
 *
 * Puro (sem server-only): usado pelo cron e pelo scripts/seed-demo.
 * Operação low ticket de R$ 47 na LastLink, ~R$ 10 mil/mês. Nada aqui é real.
 */
import {
  DEMO_ADS,
  DEMO_DAILY_MAIN_SALES,
  DEMO_PRODUCTS,
  dayFactor,
  seeded,
} from "./catalog";

export type Row = Record<string, string | number | null>;

export type DemoDay = {
  visitors: Row[];
  events: Row[];
  purchases: Row[];
  ga4Landing: Row[];
  ga4Sources: Row[];
  ga4Mediums: Row[];
};

/** Versão do gerador: mudar o algoritmo = trocar a versão (ids novos). */
const VERSION = "v2";

const GEO: [[string, string], number][] = [
  [["SP", "São Paulo"], 18], [["SP", "Campinas"], 5], [["SP", "Santos"], 3], [["RJ", "Rio de Janeiro"], 9],
  [["RJ", "Niterói"], 2], [["MG", "Belo Horizonte"], 7], [["MG", "Uberlândia"], 3], [["PR", "Curitiba"], 5],
  [["RS", "Porto Alegre"], 5], [["SC", "Florianópolis"], 3], [["SC", "Joinville"], 2], [["BA", "Salvador"], 5],
  [["PE", "Recife"], 4], [["CE", "Fortaleza"], 4], [["GO", "Goiânia"], 4], [["DF", "Brasília"], 4],
  [["PA", "Belém"], 2], [["AM", "Manaus"], 2], [["ES", "Vitória"], 2], [["MA", "São Luís"], 1],
];
const FIRST = ["ana", "bruno", "carla", "diego", "eduarda", "felipe", "gabriela", "henrique", "isabela", "joao", "julia", "lucas", "mariana", "pedro", "rafaela", "thiago", "vanessa", "rodrigo", "camila", "marcos", "leticia", "andre", "patricia", "renato", "aline"];
const LAST = ["silva", "souza", "oliveira", "santos", "lima", "pereira", "costa", "almeida", "ferreira", "rodrigues", "carvalho", "gomes", "martins", "rocha", "ribeiro"];
const UA = [
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram",
  "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36 [FBAN/FB4A]",
  "Mozilla/5.0 (Linux; Android 13; moto g54) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
];
const LP = "https://metodo47.exemplo.com.br/vsl";
const CHECKOUT = "https://metodo47.exemplo.com.br/checkout";
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-";
const DAY_MS = 86_400_000;

const iso = (ms: number) => new Date(ms).toISOString();

/** Gera todas as linhas "nascidas" no dia `ymd` (UTC). Não olha o relógio. */
export function generateDemoDay(areaId: string, ymd: string): DemoDay {
  const rnd = seeded(`demo-${VERSION}:${ymd}`);
  const tag = ymd.replace(/-/g, "");
  const dayStart = Date.parse(`${ymd}T00:00:00Z`);
  const f = dayFactor(ymd);

  const pick = <T,>(list: T[]): T => list[Math.floor(rnd() * list.length)];
  function weighted<T>(list: [T, number][]): T {
    const total = list.reduce((t, [, w]) => t + w, 0);
    let x = rnd() * total;
    for (const [v, w] of list) {
      x -= w;
      if (x <= 0) return v;
    }
    return list[list.length - 1][0];
  }
  function poisson(mean: number): number {
    const l = Math.exp(-mean);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= rnd();
    } while (p > l);
    return k - 1;
  }
  const nanoid = (n = 21) => Array.from({ length: n }, () => ALPHABET[Math.floor(rnd() * 64)]).join("");

  let seq = 0;
  const id = (kind: string) => `demo-${kind}-${tag}-${String(++seq).padStart(5, "0")}`;

  const out: DemoDay = { visitors: [], events: [], purchases: [], ga4Landing: [], ga4Sources: [], ga4Mediums: [] };

  type Utm = { utm_source: string | null; utm_medium: string | null; utm_campaign: string | null; utm_term: string | null; utm_content: string | null };
  function utmFor(adIdx: number | null, organic: string | null): Utm {
    if (adIdx === null) {
      return { utm_source: organic, utm_medium: null, utm_campaign: null, utm_term: null, utm_content: null };
    }
    const ad = DEMO_ADS[adIdx];
    return {
      utm_source: rnd() < 0.86 ? "Facebook" : "Instagram",
      utm_medium: ad.adsetId,
      utm_campaign: `Campanha|${ad.campaignId}`,
      utm_term: pick(["Facebook_Mobile_Feed", "Instagram_Reels", "Instagram_Stories", "Facebook_Stories"]),
      utm_content: `${ad.name}|${ad.id}`,
    };
  }
  const adIndex = () => weighted(DEMO_ADS.map((a, i) => [i, a.salesShare] as [number, number]));

  /** Horário no dia: pico à noite (horário de Brasília = UTC-3). */
  function hourMs(): number {
    const h = weighted<number>([[8, 2], [9, 3], [10, 4], [11, 5], [12, 6], [13, 5], [14, 5], [15, 5], [16, 5], [17, 6], [18, 7], [19, 9], [20, 11], [21, 11], [22, 8], [23, 5], [0, 2], [7, 1]]);
    return ((h + 3) % 24) * 3_600_000 + rnd() * 3_600_000;
  }

  type Touch = { adIdx: number | null; at: number };
  function visit(userId: string, t: Touch, geo: [string, string], opts: { checkout: boolean }) {
    const organic = t.adIdx === null ? pick([null, null, "google", "instagram_bio", "whatsapp"]) : null;
    const utm = utmFor(t.adIdx, organic);
    const params = utm.utm_content ? `?utm_source=${utm.utm_source}&utm_content=${encodeURIComponent(utm.utm_content)}&fbclid=IwZ${nanoid()}` : "";
    const base = { area_id: areaId, user_id: userId, ...utm, ip: null, geo_country: "BR", geo_region: geo[0], geo_city: geo[1], fbp: null, fbc: null };
    let at = t.at;
    out.events.push({ id: id("e"), ...base, event_name: "page_view", page_url: LP + params, created_at: iso(at) });
    if (rnd() < 0.55) {
      at += 60_000 + rnd() * 240_000;
      out.events.push({ id: id("e"), ...base, event_name: "view_content", page_url: LP + params, created_at: iso(at) });
    }
    if (rnd() < 0.25) {
      at += 30_000 + rnd() * 120_000;
      out.events.push({ id: id("e"), ...base, event_name: "page_view", page_url: LP, created_at: iso(at) });
    }
    if (opts.checkout) {
      at += 120_000 + rnd() * 600_000;
      out.events.push({ id: id("e"), ...base, event_name: "initiate_checkout", page_url: CHECKOUT, created_at: iso(at) });
    }
  }

  type Person = { nome: string; email: string; tel: string };
  function person(): Person {
    const fn = pick(FIRST);
    const ln = pick(LAST);
    const n = Math.floor(rnd() * 900) + 10;
    return {
      nome: `${fn[0].toUpperCase()}${fn.slice(1)} ${ln[0].toUpperCase()}${ln.slice(1)}`,
      email: `${fn}.${ln}${n}@exemplo.com.br`,
      tel: `55${pick(["11", "21", "31", "41", "51", "71", "81", "85", "61", "62"])}9${String(Math.floor(rnd() * 1e8)).padStart(8, "0")}`,
    };
  }

  function newVisitor(firstAt: number, firstUtm: Utm, geo: [string, string], p?: Person): string {
    const userId = nanoid();
    out.visitors.push({
      id: id("v"),
      area_id: areaId,
      user_id: userId,
      email: p?.email ?? null,
      telefone: p?.tel ?? null,
      nome: p?.nome ?? null,
      ...firstUtm,
      referrer: firstUtm.utm_source === "Facebook" ? "https://l.facebook.com/" : firstUtm.utm_source === "Instagram" ? "https://l.instagram.com/" : null,
      ip: null,
      user_agent: pick(UA),
      geo_country: "BR",
      geo_region: geo[0],
      geo_city: geo[1],
      created_at: iso(firstAt),
      updated_at: iso(firstAt),
    });
    return userId;
  }

  function purchase(at: number, p: Person, userId: string | null, product: { name: string; price: number }, status: string, adIdx: number | null, geo: [string, string], match: string, method: string) {
    const utm = utmFor(adIdx, null);
    const rowId = id("p");
    const tx = `LL-DEMO-${tag}-${rowId.slice(-5)}`;
    out.purchases.push({
      id: rowId,
      area_id: areaId,
      transaction_id: tx,
      user_id: userId,
      email: p.email,
      telefone: p.tel,
      produto: product.name,
      valor: product.price,
      moeda: "BRL",
      status,
      plataforma: "lastlink",
      payment_method: method,
      ...utm,
      ad_id: adIdx === null ? null : DEMO_ADS[adIdx].id,
      geo_country: "BR",
      geo_region: geo[0],
      geo_city: geo[1],
      match,
      raw_webhook: JSON.stringify({ demo: true, Purchase: { PaymentId: tx, Price: { Value: product.price } }, Product: { Name: product.name } }),
      created_at: iso(at),
      updated_at: iso(at),
    });
  }

  // ---------- compradores (com as visitas dos dias anteriores à compra)
  const buyers = poisson(DEMO_DAILY_MAIN_SALES * f);
  for (let b = 0; b < buyers; b++) {
    const soldAt = dayStart + hourMs();
    const geo = weighted(GEO);
    const p = person();
    const organic = rnd() < 0.1;
    const lastAd = organic ? null : adIndex();
    const method = weighted<string>([["pix", 62], ["credit_card", 35], ["boleto", 3]]);

    // 8%: comprou sem rastreio (bloqueador / outro aparelho)
    const tracked = rnd() > 0.08;
    let userId: string | null = null;
    if (tracked) {
      const nTouches = weighted<number>([[1, 38], [2, 30], [3, 18], [4, 9], [5, 5]]);
      const touches: Touch[] = [];
      for (let i = nTouches - 1; i >= 1; i--) {
        const back = i * (0.5 + rnd() * 3) * DAY_MS;
        const other = rnd() < 0.55 ? adIndex() : rnd() < 0.5 ? lastAd : null;
        touches.push({ adIdx: other, at: soldAt - back - rnd() * 3_600_000 });
      }
      // última visita: 5 a 40 min antes da compra (às vezes direto, sem UTM)
      touches.push({ adIdx: rnd() < 0.85 ? lastAd : null, at: soldAt - (5 + rnd() * 35) * 60_000 });
      touches.sort((a, c) => a.at - c.at);
      userId = newVisitor(touches[0].at, utmFor(touches[0].adIdx, null), geo, p);
      touches.forEach((t, i) => visit(userId!, t, geo, { checkout: i === touches.length - 1 || rnd() < 0.15 }));
    }
    const match = !tracked ? "none" : weighted<string>([["user_id", 88], ["email", 9], ["telefone", 3]]);
    const status = weighted<string>([["approved", 95], ["refunded", 3.5], ["chargeback", 0.6], ["canceled", 0.9]]);
    purchase(soldAt, p, userId, DEMO_PRODUCTS.main, status, lastAd, geo, match, method);

    if (status === "approved") {
      if (rnd() < 0.31) purchase(soldAt + 20_000, p, userId, DEMO_PRODUCTS.bump, "approved", lastAd, geo, match, method);
      const r = rnd();
      if (r < 0.065) purchase(soldAt + 240_000, p, userId, DEMO_PRODUCTS.upsell, "approved", lastAd, geo, match, method);
      else if (r < 0.11) purchase(soldAt + 420_000, p, userId, DEMO_PRODUCTS.downsell, "approved", lastAd, geo, match, method);
    }
  }

  // ---------- pix gerado e não pago / abandono / pendente
  const unpaid = poisson(1.4 * f);
  for (let i = 0; i < unpaid; i++) {
    purchase(dayStart + hourMs(), person(), null, DEMO_PRODUCTS.main, "waiting_payment", rnd() < 0.85 ? adIndex() : null, weighted(GEO), "none", "pix");
  }
  const abandoned = poisson(2.2 * f);
  for (let i = 0; i < abandoned; i++) {
    const at = dayStart + hourMs();
    purchase(at, person(), null, DEMO_PRODUCTS.main, "abandoned", rnd() < 0.85 ? adIndex() : null, weighted(GEO), "none", weighted<string>([["pix", 50], ["credit_card", 50]]));
  }
  if (rnd() < 0.35) {
    purchase(dayStart + hourMs(), person(), null, DEMO_PRODUCTS.main, "pending", adIndex(), weighted(GEO), "none", "boleto");
  }

  // ---------- visitantes que não compraram (alguns voltam nos dias seguintes)
  const browsers = Math.round(95 * f);
  for (let i = 0; i < browsers; i++) {
    const at = dayStart + hourMs();
    const geo = weighted(GEO);
    const adIdx = rnd() < 0.88 ? weighted(DEMO_ADS.map((a, k) => [k, a.spendShare] as [number, number])) : null;
    const userId = newVisitor(at, utmFor(adIdx, null), geo);
    visit(userId, { adIdx, at }, geo, { checkout: rnd() < 0.05 });
    if (rnd() < 0.12) {
      const back = at + (1 + rnd() * 2) * DAY_MS;
      visit(userId, { adIdx: rnd() < 0.6 ? adIdx : null, at: back }, geo, { checkout: rnd() < 0.2 });
      if (rnd() < 0.4) visit(userId, { adIdx: null, at: back + (0.5 + rnd()) * DAY_MS }, geo, { checkout: false });
    }
  }

  // ---------- GA4 do dia (no painel real vem do cron do GA4)
  const rev =
    Math.round(
      out.purchases
        .filter((p) => p.status === "approved" && String(p.created_at).slice(0, 10) === ymd)
        .reduce((t, p) => t + Number(p.valor), 0) * 0.82 * 100,
    ) / 100;
  const sessions = Math.round(118 * f);
  const pages: [string, number, number][] = [["/vsl", 0.78, 0.8], ["/checkout", 0.12, 0.2], ["/obrigado", 0.04, 0], ["/", 0.06, 0]];
  for (const [page, share, revShare] of pages) {
    const s = Math.round(sessions * share);
    const users = Math.round(s * 0.91);
    const ke = Math.round(s * (page === "/checkout" ? 0.45 : 0.06));
    out.ga4Landing.push({ id: id("gl"), area_id: areaId, day: ymd, landing_page: page, sessions: s, active_users: users, new_users: Math.round(users * 0.8), avg_engagement_seconds: page === "/vsl" ? 190 + rnd() * 80 : 40 + rnd() * 30, key_events: ke, total_revenue: Math.round(rev * revShare * 100) / 100, key_event_rate: s > 0 ? ke / s : null });
  }
  const sources: [string, number][] = [["facebook", 0.66], ["instagram", 0.2], ["(direct)", 0.08], ["google", 0.04], ["whatsapp", 0.02]];
  for (const [src, share] of sources) {
    const s = Math.round(sessions * share);
    const engaged = Math.round(s * (0.48 + rnd() * 0.12));
    out.ga4Sources.push({ id: id("gs"), area_id: areaId, day: ymd, source: src, active_users: Math.round(s * 0.9), sessions: s, engaged_sessions: engaged, avg_engagement_seconds: 150 + rnd() * 90, engaged_sessions_per_user: 0.6 + rnd() * 0.2, events_per_session: 4 + rnd() * 2, engagement_rate: s > 0 ? engaged / s : null, key_events: Math.round(s * 0.07), event_count: Math.round(s * 5), total_revenue: Math.round(rev * share * 100) / 100 });
  }
  const mediums: [string, number][] = [["facebook / paid", 0.64], ["instagram / paid", 0.18], ["(direct) / (none)", 0.08], ["google / organic", 0.04], ["l.instagram.com / referral", 0.04], ["whatsapp / referral", 0.02]];
  for (const [sm, share] of mediums) {
    out.ga4Mediums.push({ id: id("gm"), area_id: areaId, day: ymd, source_medium: sm, sessions: Math.round(sessions * share) });
  }

  return out;
}

/** Linhas do dia que já "aconteceram" até `nowMs` (o GA4 só para dias fechados). */
export function demoRowsUntil(day: DemoDay, nowMs: number): DemoDay {
  const nowIso = iso(nowMs);
  const today = nowIso.slice(0, 10);
  const past = (r: Row) => String(r.created_at) <= nowIso;
  const closed = (r: Row) => String(r.day) < today;
  return {
    visitors: day.visitors.filter(past),
    events: day.events.filter(past),
    purchases: day.purchases.filter(past),
    ga4Landing: day.ga4Landing.filter(closed),
    ga4Sources: day.ga4Sources.filter(closed),
    ga4Mediums: day.ga4Mediums.filter(closed),
  };
}

/** Quantos dias a demo mostra para trás (o que for mais velho é apagado). */
export const DEMO_WINDOW_DAYS = 60;
/** Linhas de um dia aparecem até ~4 dias depois (visitantes que voltam). */
export const DEMO_TRAILING_DAYS = 5;
/** O comprador visita a página até ~14 dias antes de comprar. */
export const DEMO_LEAD_DAYS = 15;

export function ymdUTC(ms: number): string {
  return iso(ms).slice(0, 10);
}

function sqlValue(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  return `'${v.replace(/'/g, "''")}'`;
}

/**
 * INSERT OR IGNORE em lotes de 50 linhas, com os valores escritos no SQL.
 * Só para as linhas deste gerador (texto nosso, aspas dobradas): o D1 aceita
 * no máximo 100 parâmetros por consulta, o que daria lotes de 5 linhas.
 */
export function insertSql(table: string, rows: Row[], perStatement = 50): string[] {
  if (rows.length === 0) return [];
  const cols = Object.keys(rows[0]);
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += perStatement) {
    const chunk = rows.slice(i, i + perStatement);
    out.push(
      `INSERT OR IGNORE INTO ${table} (${cols.join(", ")}) VALUES\n` +
        chunk.map((r) => `(${cols.map((c) => sqlValue(r[c])).join(", ")})`).join(",\n") +
        ";",
    );
  }
  return out;
}

export const DEMO_TABLES: [keyof DemoDay, string][] = [
  ["visitors", "visitors"],
  ["events", "events_log"],
  ["purchases", "purchases"],
  ["ga4Landing", "ga4_landing_pages"],
  ["ga4Sources", "ga4_session_sources"],
  ["ga4Mediums", "ga4_source_mediums"],
];

/**
 * Linhas para gravar com o relógio em `nowMs`: tudo que "aconteceu" entre
 * `sinceMs` e agora (e não antes do começo da janela da demo).
 */
export function demoRowsBetween(areaId: string, sinceMs: number, nowMs: number): DemoDay {
  const cutoff = nowMs - DEMO_WINDOW_DAYS * DAY_MS;
  const from = Math.max(sinceMs, cutoff);
  const fromIso = iso(from);
  const cutoffDay = ymdUTC(cutoff);
  const acc: DemoDay = { visitors: [], events: [], purchases: [], ga4Landing: [], ga4Sources: [], ga4Mediums: [] };
  // Um dia gera linhas até ~4 dias depois (quem volta) e até ~15 dias antes
  // (as visitas de quem compra nesse dia): olha os dois lados.
  const lastDay = nowMs + DEMO_LEAD_DAYS * DAY_MS;
  for (let d = Date.parse(`${ymdUTC(from)}T00:00:00Z`) - DEMO_TRAILING_DAYS * DAY_MS; d <= lastDay; d += DAY_MS) {
    const ymd = ymdUTC(d);
    if (ymd < cutoffDay) continue;
    const rows = demoRowsUntil(generateDemoDay(areaId, ymd), nowMs);
    const fresh = (r: Row) => String(r.created_at) >= fromIso;
    acc.visitors.push(...rows.visitors.filter(fresh));
    acc.events.push(...rows.events.filter(fresh));
    acc.purchases.push(...rows.purchases.filter(fresh));
    // GA4: um conjunto por dia fechado; o INSERT OR IGNORE descarta repetidos.
    acc.ga4Landing.push(...rows.ga4Landing);
    acc.ga4Sources.push(...rows.ga4Sources);
    acc.ga4Mediums.push(...rows.ga4Mediums);
  }
  return acc;
}
