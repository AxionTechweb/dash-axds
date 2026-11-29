/**
 * Catálogo FICTÍCIO da área de demonstração: uma operação low ticket de
 * R$ 47 vendida na LastLink, ~R$ 10 mil/mês. Usado em dois lugares, que
 * precisam bater entre si:
 *  - scripts/seed-demo (gera vendas/eventos no banco com estes ad_ids);
 *  - src/lib/demo/index.ts (responde no lugar da Meta/Vturb para a área).
 *
 * Nada aqui é dado real: ids, nomes e valores são inventados.
 */

export type DemoAd = {
  id: string;
  name: string;
  adsetId: string;
  campaignId: string;
  status: "ACTIVE" | "PAUSED";
  /** Parte das vendas que o anúncio traz (soma 1 entre os anúncios). */
  salesShare: number;
  /** Parte do gasto diário (soma 1). */
  spendShare: number;
};

export type DemoAdset = {
  id: string;
  name: string;
  campaignId: string;
  status: "ACTIVE" | "PAUSED";
  dailyBudget: number | null;
};

export type DemoCampaign = {
  id: string;
  name: string;
  status: "ACTIVE" | "PAUSED";
  dailyBudget: number | null;
};

export const DEMO_ACCOUNT = {
  adAccountId: "act_000000000000001",
  label: "Conta Demo · Método 47",
  currency: "BRL",
};

export const DEMO_CAMPAIGNS: DemoCampaign[] = [
  { id: "120215550000000100", name: "[VENDAS] Método 47 | ABO", status: "ACTIVE", dailyBudget: null },
  { id: "120215550000000200", name: "[VENDAS] Método 47 | Advantage+", status: "ACTIVE", dailyBudget: 80 },
  { id: "120215550000000300", name: "[RMK] Visitantes VSL 7d", status: "ACTIVE", dailyBudget: null },
];

export const DEMO_ADSETS: DemoAdset[] = [
  { id: "120215550000000101", name: "Interesses · Empreendedorismo", campaignId: "120215550000000100", status: "ACTIVE", dailyBudget: 45 },
  { id: "120215550000000102", name: "Lookalike 2% Compradores", campaignId: "120215550000000100", status: "ACTIVE", dailyBudget: 35 },
  { id: "120215550000000201", name: "Advantage+ · Público aberto", campaignId: "120215550000000200", status: "ACTIVE", dailyBudget: null },
  { id: "120215550000000301", name: "RMK · Assistiu 50% VSL", campaignId: "120215550000000300", status: "ACTIVE", dailyBudget: 25 },
];

export const DEMO_ADS: DemoAd[] = [
  { id: "120215550000001011", name: "AD01 · Gancho dor · vídeo 45s", adsetId: "120215550000000101", campaignId: "120215550000000100", status: "ACTIVE", salesShare: 0.21, spendShare: 0.18 },
  { id: "120215550000001012", name: "AD02 · Depoimento Ana", adsetId: "120215550000000101", campaignId: "120215550000000100", status: "ACTIVE", salesShare: 0.12, spendShare: 0.12 },
  { id: "120215550000001021", name: "AD03 · Prova social carrossel", adsetId: "120215550000000102", campaignId: "120215550000000100", status: "ACTIVE", salesShare: 0.09, spendShare: 0.1 },
  { id: "120215550000001022", name: "AD04 · Gancho pergunta", adsetId: "120215550000000102", campaignId: "120215550000000100", status: "PAUSED", salesShare: 0.04, spendShare: 0.08 },
  { id: "120215550000002011", name: "AD05 · UGC celular", adsetId: "120215550000000201", campaignId: "120215550000000200", status: "ACTIVE", salesShare: 0.25, spendShare: 0.23 },
  { id: "120215550000002012", name: "AD06 · Antes e depois", adsetId: "120215550000000201", campaignId: "120215550000000200", status: "ACTIVE", salesShare: 0.06, spendShare: 0.1 },
  { id: "120215550000003011", name: "AD07 · Oferta acaba hoje", adsetId: "120215550000000301", campaignId: "120215550000000300", status: "ACTIVE", salesShare: 0.16, spendShare: 0.1 },
  { id: "120215550000003012", name: "AD08 · Quebra de objeção preço", adsetId: "120215550000000301", campaignId: "120215550000000300", status: "ACTIVE", salesShare: 0.07, spendShare: 0.09 },
];

export const DEMO_PRODUCTS = {
  main: { name: "Método 47 · Acesso completo", price: 47, tier: "vd" as const },
  bump: { name: "Checklist de Execução (order bump)", price: 19.9, tier: "upsell" as const },
  upsell: { name: "Mentoria Express 30 dias", price: 97, tier: "upsell" as const },
  downsell: { name: "Mentoria Express · versão gravada", price: 37, tier: "downsell" as const },
};

export const DEMO_PLAYER = { id: "demo-player-vsl-47", label: "VSL Método 47 · principal", durationSeconds: 840, pitchSeconds: 610 };

/** Gasto médio diário (R$) — dá ROAS ≈ 1,8 sobre ~R$ 10 mil/mês. */
export const DEMO_DAILY_SPEND = 185;
/** Vendas aprovadas do produto principal por dia, em média. */
export const DEMO_DAILY_MAIN_SALES = 7.1;

/** PRNG determinístico a partir de um texto (mesma entrada → mesmos números). */
export function seeded(key: string): () => number {
  let h = 1779033703 ^ key.length;
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fator do dia: fim de semana vende menos, e a operação cresce devagar. */
export function dayFactor(ymd: string): number {
  const d = new Date(`${ymd}T12:00:00Z`);
  const dow = d.getUTCDay();
  const week = dow === 0 ? 0.82 : dow === 6 ? 0.88 : dow === 1 ? 1.08 : 1;
  const r = seeded(`day:${ymd}`)();
  return week * (0.85 + r * 0.3);
}
