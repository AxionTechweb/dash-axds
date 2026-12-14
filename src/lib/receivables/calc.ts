/**
 * Próximos recebimentos (puro, sem servidor): em que dia cai o dinheiro de cada
 * venda aprovada, pelo prazo de liberação de cada plataforma e método.
 *
 * Por ora PagTrust (cartão D+14, PIX D+2) e Asaas (cartão D+2, PIX D+0). Dias corridos contados a partir
 * do dia da venda em Brasília. Valor = bruto − taxa da plataforma (o que cai na
 * conta); sem taxa registrada, o bruto.
 */
import { brtDay } from "@/lib/reports/calc";
import { normalizePaymentMethod } from "@/lib/webhooks/parse";

/** Prazo de liberação em dias corridos, por plataforma e método (rótulo normalizado). */
export const RECEIVABLE_RULES: Record<string, Record<string, number>> = {
  pagtrust: { Cartão: 14, PIX: 2 },
  asaas: { Cartão: 2, PIX: 0 },
};

/** Nome de exibição das plataformas do gráfico. */
export const RECEIVABLE_PLATFORM_LABEL: Record<string, string> = {
  pagtrust: "PagTrust",
  asaas: "Asaas",
};

/** "PagTrust: cartão D+14, PIX D+2 · Asaas: cartão D+2, PIX D+0". */
export function describeReceivableRules(): string {
  return Object.entries(RECEIVABLE_RULES)
    .map(([id, rules]) => {
      const parts = Object.entries(rules).map(([m, d]) => `${m === "Cartão" ? "cartão" : m} D+${d}`);
      return `${RECEIVABLE_PLATFORM_LABEL[id] ?? id}: ${parts.join(", ")}`;
    })
    .join(" · ");
}

/** Plataformas que entram no gráfico. */
export const RECEIVABLE_PLATFORMS = Object.keys(RECEIVABLE_RULES);

/** Maior prazo configurado: até quanto tempo atrás buscar vendas. */
export const MAX_RECEIVABLE_DAYS = Math.max(
  0,
  ...Object.values(RECEIVABLE_RULES).flatMap((r) => Object.values(r)),
);

export type ReceivableSale = {
  plataforma: string;
  payment_method: string | null;
  valor: number;
  taxa_plataforma: number | null;
  created_at: string;
};

export type ReceivableDay = {
  /** AAAA-MM-DD (Brasília). */
  date: string;
  card: number;
  pix: number;
  total: number;
  count: number;
};

export type ReceivablesSummary = {
  days: ReceivableDay[];
  total: number;
  count: number;
  /** Vendas da plataforma sem método reconhecido (boleto, vazio...): ficam de fora. */
  skipped: number;
};

/** Soma `n` dias a uma data AAAA-MM-DD. */
export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Dia em que o valor da venda é liberado, ou null se a regra não cobre a venda. */
export function releaseDay(sale: ReceivableSale): string | null {
  const rules = RECEIVABLE_RULES[sale.plataforma];
  const method = normalizePaymentMethod(sale.payment_method);
  if (!rules || !method || rules[method] === undefined) return null;
  return addDays(brtDay(sale.created_at), rules[method]);
}

/**
 * Agenda dos próximos `span` dias a partir de `today` (inclusive), já com os
 * dias sem recebimento zerados, para o eixo do gráfico ficar contínuo.
 */
export function buildReceivables(
  sales: ReceivableSale[],
  today: string,
  span = MAX_RECEIVABLE_DAYS + 1,
): ReceivablesSummary {
  const days: ReceivableDay[] = Array.from({ length: span }, (_, i) => ({
    date: addDays(today, i),
    card: 0,
    pix: 0,
    total: 0,
    count: 0,
  }));
  const byDate = new Map(days.map((d) => [d.date, d]));
  let skipped = 0;

  for (const sale of sales) {
    const day = releaseDay(sale);
    if (!day) {
      skipped += 1;
      continue;
    }
    const slot = byDate.get(day);
    if (!slot) continue; // já liberado ou fora da janela
    const gross = Number(sale.valor) || 0;
    const fee = Number(sale.taxa_plataforma) || 0;
    const net = Math.max(0, Math.round((gross - fee) * 100) / 100);
    if (normalizePaymentMethod(sale.payment_method) === "PIX") slot.pix += net;
    else slot.card += net;
    slot.total += net;
    slot.count += 1;
  }

  for (const d of days) {
    d.card = Math.round(d.card * 100) / 100;
    d.pix = Math.round(d.pix * 100) / 100;
    d.total = Math.round(d.total * 100) / 100;
  }
  return {
    days,
    total: Math.round(days.reduce((s, d) => s + d.total, 0) * 100) / 100,
    count: days.reduce((s, d) => s + d.count, 0),
    skipped,
  };
}
