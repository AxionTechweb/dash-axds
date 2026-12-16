/**
 * Gera o SQL da ÁREA DE DEMONSTRAÇÃO: operação low ticket de R$ 47 na
 * LastLink, ~R$ 10 mil/mês, últimos 60 dias até agora. Tudo fictício.
 *
 * Os dados saem de src/lib/demo/generate.ts, o mesmo gerador do cron
 * /api/cron/demo (uma vez por dia), que mantém a área preenchida até o
 * dia atual. Este script só é preciso para criar a área ou recomeçar.
 *
 * Uso (gera o arquivo; aplicar é um passo separado e explícito):
 *   npx esbuild scripts/seed-demo.ts --bundle --platform=node --format=esm --outfile=/tmp/seed-demo.mjs
 *   node /tmp/seed-demo.mjs > demo.sql
 *   npx wrangler d1 execute dash-axds --remote --file demo.sql
 *
 * Rodar de novo apaga e regrava só os DADOS da área demo (visitas, eventos,
 * vendas, GA4). A área e o que foi configurado nela (funis, membros) ficam.
 */
import { DEMO_ACCOUNT, DEMO_PLAYER, DEMO_PRODUCTS } from "../src/lib/demo/catalog";
import { DEMO_TABLES, DEMO_WINDOW_DAYS, demoRowsBetween, insertSql } from "../src/lib/demo/generate";

const AREA = "d3m00000-0000-4000-8000-000000000047";
const now = Date.now();

const out: string[] = [];
const q = (v: unknown) =>
  v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
function insertIgnore(table: string, rows: Record<string, unknown>[]) {
  for (const r of rows) {
    const cols = Object.keys(r);
    out.push(`INSERT OR IGNORE INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((c) => q(r[c])).join(", ")});`);
  }
}

const rows = demoRowsBetween(AREA, now - DEMO_WINDOW_DAYS * 86_400_000, now);

// ---------- SQL
insertIgnore("areas", [{ id: AREA, nome: "Demonstração · Método 47", revenue_goal: 10000 }]);
insertIgnore("demo_areas", [{ area_id: AREA }]);
insertIgnore("settings", [{ area_id: AREA, currency: "BRL", tax_rate: 6, revenue_goal: 10000, gateway_fee_pct: 4.99, gateway_fee_fixed: 1, break_even_value: 0 }]);
out.push(`DELETE FROM meta_ad_accounts WHERE area_id = '${AREA}';`);
out.push(`DELETE FROM product_tiers WHERE area_id = '${AREA}';`);
out.push(`DELETE FROM vturb_players WHERE area_id = '${AREA}';`);
insertIgnore("meta_ad_accounts", [{ area_id: AREA, label: DEMO_ACCOUNT.label, ad_account_id: DEMO_ACCOUNT.adAccountId, ads_token: null, currency: DEMO_ACCOUNT.currency, alerts_muted: 1 }]);
insertIgnore("product_tiers", Object.values(DEMO_PRODUCTS).map((p) => ({ area_id: AREA, produto: p.name, tier: p.tier })));
insertIgnore("vturb_players", [{ area_id: AREA, player_id: DEMO_PLAYER.id, label: DEMO_PLAYER.label }]);
for (const [, table] of DEMO_TABLES) out.push(`DELETE FROM ${table} WHERE area_id = '${AREA}';`);
for (const [key, table] of DEMO_TABLES) out.push(...insertSql(table, rows[key]));

const approved = rows.purchases.filter((p) => p.status === "approved");
const last30 = approved.filter((p) => new Date(String(p.created_at)).getTime() > now - 30 * 86_400_000);
console.error(
  `visitantes=${rows.visitors.length} eventos=${rows.events.length} compras=${rows.purchases.length} aprovadas=${approved.length} ` +
    `faturamento_30d=R$ ${last30.reduce((t, p) => t + Number(p.valor), 0).toFixed(2)} (${last30.length} pedidos)`,
);
process.stdout.write(out.join("\n") + "\n");
