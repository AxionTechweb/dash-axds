/**
 * Gera o SQL da ÁREA DE DEMONSTRAÇÃO: operação low ticket de R$ 47 na
 * LastLink, ~R$ 10 mil/mês, 60 dias até agora. Tudo fictício.
 *
 * Uso (gera o arquivo; aplicar é um passo separado e explícito):
 *   npx esbuild scripts/seed-demo.ts --bundle --platform=node --format=esm --outfile=/tmp/seed-demo.mjs
 *   node /tmp/seed-demo.mjs > demo.sql
 *   npx wrangler d1 execute dash-axds --remote --file demo.sql
 *
 * Rodar de novo recria só os dados da área demo (DEMO_AREA_ID).
 */
import {
  DEMO_ACCOUNT,
  DEMO_ADS,
  DEMO_DAILY_MAIN_SALES,
  DEMO_PLAYER,
  DEMO_PRODUCTS,
  dayFactor,
  seeded,
} from "../src/lib/demo/catalog";

const AREA = "d3m00000-0000-4000-8000-000000000047";
const DAYS = 60;
const rnd = seeded("demo-seed-v1");

const out: string[] = [];
const q = (v: unknown) =>
  v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
function insert(table: string, rows: Record<string, unknown>[]) {
  if (rows.length === 0) return;
  const cols = Object.keys(rows[0]);
  for (let i = 0; i < rows.length; i += 50) {
    const chunk = rows.slice(i, i + 50);
    out.push(
      `INSERT INTO ${table} (${cols.join(", ")}) VALUES\n` +
        chunk.map((r) => `(${cols.map((c) => q(r[c])).join(", ")})`).join(",\n") +
        ";",
    );
  }
}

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
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-";
const nanoid = () => Array.from({ length: 21 }, () => ALPHABET[Math.floor(rnd() * 64)]).join("");
const iso = (ms: number) => new Date(ms).toISOString();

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

const now = Date.now();
const start = now - DAYS * 86_400_000;
const ymdOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type Touch = { adIdx: number | null; at: number };
const visitors: Record<string, unknown>[] = [];
const events: Record<string, unknown>[] = [];
const purchases: Record<string, unknown>[] = [];
let txSeq = 0;

function utmFor(adIdx: number | null, organic: string | null) {
  if (adIdx === null) {
    return { utm_source: organic, utm_medium: null, utm_campaign: null, utm_term: null, utm_content: null };
  }
  const ad = DEMO_ADS[adIdx];
  return {
    utm_source: rnd() < 0.86 ? "Facebook" : "Instagram",
    utm_medium: `${ad.adsetId}`,
    utm_campaign: `Campanha|${ad.campaignId}`,
    utm_term: pick(["Facebook_Mobile_Feed", "Instagram_Reels", "Instagram_Stories", "Facebook_Stories"]),
    utm_content: `${ad.name}|${ad.id}`,
  };
}

function adIndex(): number {
  return weighted(DEMO_ADS.map((a, i) => [i, a.salesShare] as [number, number]));
}

/** Uma visita: page_view(s), às vezes view_content, às vezes checkout. */
function visit(userId: string, t: Touch, geo: [string, string], opts: { checkout: boolean }) {
  const organic = t.adIdx === null ? pick([null, null, "google", "instagram_bio", "whatsapp"]) : null;
  const utm = utmFor(t.adIdx, organic);
  const params = utm.utm_content ? `?utm_source=${utm.utm_source}&utm_content=${encodeURIComponent(utm.utm_content)}&fbclid=IwZ${nanoid()}` : "";
  const base = { area_id: AREA, user_id: userId, ...utm, ip: null, geo_country: "BR", geo_region: geo[0], geo_city: geo[1], fbp: null, fbc: null };
  let at = t.at;
  events.push({ ...base, event_name: "page_view", page_url: LP + params, created_at: iso(at) });
  if (rnd() < 0.55) {
    at += 60_000 + rnd() * 240_000;
    events.push({ ...base, event_name: "view_content", page_url: LP + params, created_at: iso(at) });
  }
  if (rnd() < 0.25) {
    at += 30_000 + rnd() * 120_000;
    events.push({ ...base, event_name: "page_view", page_url: LP, created_at: iso(at) });
  }
  if (opts.checkout) {
    at += 120_000 + rnd() * 600_000;
    events.push({ ...base, event_name: "initiate_checkout", page_url: CHECKOUT, created_at: iso(at) });
  }
  return { at, utm };
}

function newVisitor(firstAt: number, firstUtm: ReturnType<typeof utmFor>, geo: [string, string], person?: { email: string; tel: string; nome: string }) {
  const id = nanoid();
  visitors.push({
    area_id: AREA,
    user_id: id,
    email: person?.email ?? null,
    telefone: person?.tel ?? null,
    nome: person?.nome ?? null,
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
  return id;
}

function person() {
  const f = pick(FIRST);
  const l = pick(LAST);
  const n = Math.floor(rnd() * 900) + 10;
  return {
    nome: `${f[0].toUpperCase()}${f.slice(1)} ${l[0].toUpperCase()}${l.slice(1)}`,
    email: `${f}.${l}${n}@exemplo.com.br`,
    tel: `55${pick(["11", "21", "31", "41", "51", "71", "81", "85", "61", "62"])}9${String(Math.floor(rnd() * 1e8)).padStart(8, "0")}`,
  };
}

function purchase(at: number, p: ReturnType<typeof person>, userId: string | null, product: { name: string; price: number }, status: string, adIdx: number | null, geo: [string, string], match: string, method: string) {
  const utm = utmFor(adIdx, null);
  const tx = `LL-DEMO-${String(++txSeq).padStart(6, "0")}`;
  purchases.push({
    area_id: AREA,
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

/** Horário de compra: pico à noite. */
function hourMs(): number {
  const h = weighted<number>([[8, 2], [9, 3], [10, 4], [11, 5], [12, 6], [13, 5], [14, 5], [15, 5], [16, 5], [17, 6], [18, 7], [19, 9], [20, 11], [21, 11], [22, 8], [23, 5], [0, 2], [7, 1]]);
  // BRT = UTC-3
  return ((h + 3) % 24) * 3_600_000 + rnd() * 3_600_000;
}

for (let day = 0; day <= DAYS; day++) {
  const dayStart = Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth(), new Date(start).getUTCDate()) + day * 86_400_000;
  const ymd = ymdOf(dayStart + 12 * 3_600_000);
  const f = dayFactor(ymd);

  // ---------- compradores
  const buyers = poisson(DEMO_DAILY_MAIN_SALES * f);
  for (let b = 0; b < buyers; b++) {
    const soldAt = dayStart + hourMs();
    if (soldAt > now) continue;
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
        const back = (i * (0.5 + rnd() * 3) * 86_400_000) / 1;
        const other = rnd() < 0.55 ? adIndex() : rnd() < 0.5 ? lastAd : null;
        touches.push({ adIdx: other, at: soldAt - back - rnd() * 3_600_000 });
      }
      // última visita: 5 a 40 min antes da compra (às vezes direto, sem UTM)
      touches.push({ adIdx: rnd() < 0.85 ? lastAd : null, at: soldAt - (5 + rnd() * 35) * 60_000 });
      touches.sort((a, b2) => a.at - b2.at);
      const firstUtm = utmFor(touches[0].adIdx, null);
      userId = newVisitor(touches[0].at, firstUtm, geo, p);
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
    const at = dayStart + hourMs();
    if (at > now) continue;
    const geo = weighted(GEO);
    purchase(at, person(), null, DEMO_PRODUCTS.main, "waiting_payment", rnd() < 0.85 ? adIndex() : null, geo, "none", "pix");
  }
  const abandoned = poisson(2.2 * f);
  for (let i = 0; i < abandoned; i++) {
    const at = dayStart + hourMs();
    if (at > now) continue;
    purchase(at, person(), null, DEMO_PRODUCTS.main, "abandoned", rnd() < 0.85 ? adIndex() : null, weighted(GEO), "none", weighted<string>([["pix", 50], ["credit_card", 50]]));
  }
  if (rnd() < 0.35) {
    const at = dayStart + hourMs();
    if (at <= now) purchase(at, person(), null, DEMO_PRODUCTS.main, "pending", adIndex(), weighted(GEO), "none", "boleto");
  }

  // ---------- visitantes que não compraram
  const browsers = Math.round(95 * f);
  for (let i = 0; i < browsers; i++) {
    const at = dayStart + hourMs();
    if (at > now) continue;
    const geo = weighted(GEO);
    const adIdx = rnd() < 0.88 ? weighted(DEMO_ADS.map((a, k) => [k, a.spendShare] as [number, number])) : null;
    const id = newVisitor(at, utmFor(adIdx, null), geo);
    visit(id, { adIdx, at }, geo, { checkout: rnd() < 0.05 });
    // 12% voltam 1-3 dias depois (os "indecisos")
    if (rnd() < 0.12) {
      const back = at + (1 + rnd() * 2) * 86_400_000;
      if (back < now) visit(id, { adIdx: rnd() < 0.6 ? adIdx : null, at: back }, geo, { checkout: rnd() < 0.2 });
      if (rnd() < 0.4) {
        const back2 = back + (0.5 + rnd()) * 86_400_000;
        if (back2 < now) visit(id, { adIdx: null, at: back2 }, geo, { checkout: false });
      }
    }
  }
}

// ---------- GA4 (tabelas sincronizadas pelo cron, preenchidas direto)
const ga4Landing: Record<string, unknown>[] = [];
const ga4Sources: Record<string, unknown>[] = [];
const ga4Mediums: Record<string, unknown>[] = [];
const approvedByDay = new Map<string, number>();
for (const p of purchases) {
  if (p.status !== "approved") continue;
  const d = String(p.created_at).slice(0, 10);
  approvedByDay.set(d, (approvedByDay.get(d) ?? 0) + Number(p.valor));
}
for (let day = 0; day < DAYS; day++) {
  const d = ymdOf(start + day * 86_400_000 + 12 * 3_600_000);
  const f = dayFactor(d);
  const sessions = Math.round(118 * f);
  const rev = Math.round((approvedByDay.get(d) ?? 0) * 0.82 * 100) / 100;
  const pages: [string, number, number][] = [["/vsl", 0.78, 0.8], ["/checkout", 0.12, 0.2], ["/obrigado", 0.04, 0], ["/", 0.06, 0]];
  for (const [page, share, revShare] of pages) {
    const s = Math.round(sessions * share);
    const users = Math.round(s * 0.91);
    const ke = Math.round(s * (page === "/checkout" ? 0.45 : 0.06));
    ga4Landing.push({ area_id: AREA, day: d, landing_page: page, sessions: s, active_users: users, new_users: Math.round(users * 0.8), avg_engagement_seconds: page === "/vsl" ? 190 + rnd() * 80 : 40 + rnd() * 30, key_events: ke, total_revenue: Math.round(rev * revShare * 100) / 100, key_event_rate: s > 0 ? ke / s : null });
  }
  const sources: [string, number][] = [["facebook", 0.66], ["instagram", 0.2], ["(direct)", 0.08], ["google", 0.04], ["whatsapp", 0.02]];
  for (const [src, share] of sources) {
    const s = Math.round(sessions * share);
    const engaged = Math.round(s * (0.48 + rnd() * 0.12));
    ga4Sources.push({ area_id: AREA, day: d, source: src, active_users: Math.round(s * 0.9), sessions: s, engaged_sessions: engaged, avg_engagement_seconds: 150 + rnd() * 90, engaged_sessions_per_user: 0.6 + rnd() * 0.2, events_per_session: 4 + rnd() * 2, engagement_rate: s > 0 ? engaged / s : null, key_events: Math.round(s * 0.07), event_count: Math.round(s * 5), total_revenue: Math.round(rev * share * 100) / 100 });
  }
  for (const [sm, share] of [["facebook / paid", 0.64], ["instagram / paid", 0.18], ["(direct) / (none)", 0.08], ["google / organic", 0.04], ["l.instagram.com / referral", 0.04], ["whatsapp / referral", 0.02]] as [string, number][]) {
    ga4Mediums.push({ area_id: AREA, day: d, source_medium: sm, sessions: Math.round(sessions * share) });
  }
}

// ---------- SQL
out.push("PRAGMA defer_foreign_keys = true;");
for (const t of ["events_log", "visitors", "purchases", "ga4_landing_pages", "ga4_session_sources", "ga4_source_mediums", "vturb_players", "product_tiers", "meta_ad_accounts", "settings", "demo_areas"]) {
  out.push(`DELETE FROM ${t} WHERE area_id = '${AREA}';`);
}
out.push(`DELETE FROM areas WHERE id = '${AREA}';`);
insert("areas", [{ id: AREA, nome: "Demonstração · Método 47", revenue_goal: 10000 }]);
insert("demo_areas", [{ area_id: AREA }]);
insert("settings", [{ area_id: AREA, currency: "BRL", tax_rate: 6, revenue_goal: 10000, gateway_fee_pct: 4.99, gateway_fee_fixed: 1, break_even_value: 0 }]);
insert("meta_ad_accounts", [{ area_id: AREA, label: DEMO_ACCOUNT.label, ad_account_id: DEMO_ACCOUNT.adAccountId, ads_token: null, currency: DEMO_ACCOUNT.currency, alerts_muted: 1 }]);
insert("product_tiers", Object.values(DEMO_PRODUCTS).map((p) => ({ area_id: AREA, produto: p.name, tier: p.tier })));
insert("vturb_players", [{ area_id: AREA, player_id: DEMO_PLAYER.id, label: DEMO_PLAYER.label }]);
insert("visitors", visitors);
insert("events_log", events);
insert("purchases", purchases);
insert("ga4_landing_pages", ga4Landing);
insert("ga4_session_sources", ga4Sources);
insert("ga4_source_mediums", ga4Mediums);

const approved = purchases.filter((p) => p.status === "approved");
const last30 = approved.filter((p) => new Date(String(p.created_at)).getTime() > now - 30 * 86_400_000);
console.error(
  `visitantes=${visitors.length} eventos=${events.length} compras=${purchases.length} aprovadas=${approved.length} ` +
    `faturamento_30d=R$ ${last30.reduce((t, p) => t + Number(p.valor), 0).toFixed(2)} (${last30.length} pedidos)`,
);
process.stdout.write(out.join("\n") + "\n");
