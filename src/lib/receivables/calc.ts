/**
 * Próximos recebimentos (puro, sem servidor): em que dia cai o dinheiro de cada
 * venda aprovada, pelo prazo de liberação de cada plataforma e método.
 *
 * Prazos em RECEIVABLE_RULES (dias corridos, ou dias úteis quando marcado),
 * contados do dia da venda em Brasília. Valor = bruto − taxa da plataforma (o
 * que cai na conta); sem taxa registrada, o bruto. Método sem prazo cadastrado
 * fica fora (conta em `skipped`).
 */
import { brtDay } from "@/lib/reports/calc";
import { normalizePaymentMethod } from "@/lib/webhooks/parse";

/** Série do gráfico em que o método entra. */
export type ReceivableGroup = "card" | "pix" | "other";

export type ReceivableRule = {
  /** Prazo de liberação. */
  days: number;
  /** true = dias úteis (pula sábado e domingo; feriados não entram na conta). */
  business?: boolean;
  group: ReceivableGroup;
  /** Rótulo na legenda do prazo (ex.: "cartão", "PIX"). */
  label: string;
};

/**
 * Prazo por plataforma e método. A chave é o código que a plataforma manda
 * (minúsculo, espaços/hífens viram "_", ex.: `credit_card`) ou o rótulo
 * normalizado ("Cartão", "PIX"). O código exato vence o rótulo.
 */
export const RECEIVABLE_RULES: Record<string, Record<string, ReceivableRule>> = {
  pagtrust: {
    Cartão: { days: 14, group: "card", label: "cartão" },
    PIX: { days: 2, group: "pix", label: "PIX" },
  },
  asaas: {
    Cartão: { days: 2, group: "card", label: "cartão" },
    PIX: { days: 0, group: "pix", label: "PIX" },
  },
  // Cakto: prazos da tela de taxas da conta (dez/2026). Códigos da doc oficial
  // (docs.cakto.com.br/conceitos/webhooks); `pagaleve` = Parcelamento no Pix.
  cakto: {
    credit_card: { days: 15, group: "card", label: "cartão" },
    threeds: { days: 15, group: "card", label: "cartão" },
    boleto: { days: 2, group: "other", label: "boleto" },
    pix: { days: 1, business: true, group: "pix", label: "PIX" },
    pix_auto: { days: 7, group: "pix", label: "PIX automático" },
    pagaleve: { days: 9, group: "pix", label: "parcelamento no Pix" },
    picpay: { days: 15, group: "other", label: "PicPay" },
    applepay: { days: 30, group: "card", label: "Apple Pay" },
    googlepay: { days: 30, group: "card", label: "Google Pay" },
  },
};

/** Nome de exibição das plataformas do gráfico. */
export const RECEIVABLE_PLATFORM_LABEL: Record<string, string> = {
  pagtrust: "PagTrust",
  asaas: "Asaas",
  cakto: "Cakto",
};

/** "a, b e c". */
export function joinPt(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} e ${items[items.length - 1]}`;
}

/** "Cakto: cartão D+15, PIX D+1 útil, ..." das plataformas pedidas (todas por padrão). */
export function describeReceivableRules(platforms: string[] = RECEIVABLE_PLATFORMS): string {
  return platforms
    .filter((id) => RECEIVABLE_RULES[id])
    .map((id) => {
      const seen = new Set<string>();
      const parts: string[] = [];
      for (const r of Object.values(RECEIVABLE_RULES[id])) {
        const text = `${r.label} D+${r.days}${r.business ? " útil" : ""}`;
        if (!seen.has(text)) {
          seen.add(text);
          parts.push(text);
        }
      }
      return `${RECEIVABLE_PLATFORM_LABEL[id] ?? id}: ${parts.join(", ")}`;
    })
    .join(" · ");
}

/** Plataformas que entram no gráfico. */
export const RECEIVABLE_PLATFORMS = Object.keys(RECEIVABLE_RULES);

/** Maior prazo em dias corridos (dia útil conta como até 3 corridos, por causa do fim de semana). */
export const MAX_RECEIVABLE_DAYS = Math.max(
  0,
  ...Object.values(RECEIVABLE_RULES).flatMap((r) =>
    Object.values(r).map((x) => (x.business ? x.days + 2 * Math.ceil(x.days / 5) : x.days)),
  ),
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
  /** Boleto, PicPay e outros métodos fora de cartão/PIX. */
  other: number;
  total: number;
  count: number;
};

export type ReceivablesSummary = {
  days: ReceivableDay[];
  total: number;
  count: number;
  /** Vendas da plataforma sem prazo cadastrado para o método (ou sem método): ficam de fora. */
  skipped: number;
  /** Plataformas com venda na janela (para o título do card). */
  platforms: string[];
};

/** Soma `n` dias a uma data AAAA-MM-DD. */
export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Soma `n` dias úteis (seg–sex) a uma data AAAA-MM-DD. Feriados não são considerados. */
export function addBusinessDays(ymd: string, n: number): string {
  let d = ymd;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return d;
}

/** Regra que vale para a venda: código exato da plataforma, senão o rótulo normalizado. */
export function ruleFor(sale: Pick<ReceivableSale, "plataforma" | "payment_method">): ReceivableRule | null {
  const rules = RECEIVABLE_RULES[sale.plataforma];
  const raw = sale.payment_method?.trim();
  if (!rules || !raw) return null;
  const code = raw.toLowerCase().replace(/[\s-]+/g, "_");
  const label = normalizePaymentMethod(raw);
  return rules[code] ?? (label ? rules[label] : undefined) ?? null;
}

/** Dia em que o valor da venda é liberado, ou null se a regra não cobre a venda. */
export function releaseDay(sale: ReceivableSale): string | null {
  const rule = ruleFor(sale);
  if (!rule) return null;
  const day = brtDay(sale.created_at);
  return rule.business ? addBusinessDays(day, rule.days) : addDays(day, rule.days);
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
    other: 0,
    total: 0,
    count: 0,
  }));
  const byDate = new Map(days.map((d) => [d.date, d]));
  let skipped = 0;
  const platforms = new Set<string>();

  for (const sale of sales) {
    platforms.add(sale.plataforma);
    const rule = ruleFor(sale);
    const day = releaseDay(sale);
    if (!rule || !day) {
      skipped += 1;
      continue;
    }
    const slot = byDate.get(day);
    if (!slot) continue; // já liberado ou fora da janela
    const gross = Number(sale.valor) || 0;
    const fee = Number(sale.taxa_plataforma) || 0;
    const net = Math.max(0, Math.round((gross - fee) * 100) / 100);
    slot[rule.group] += net;
    slot.total += net;
    slot.count += 1;
  }

  for (const d of days) {
    d.card = Math.round(d.card * 100) / 100;
    d.pix = Math.round(d.pix * 100) / 100;
    d.other = Math.round(d.other * 100) / 100;
    d.total = Math.round(d.total * 100) / 100;
  }
  return {
    days,
    total: Math.round(days.reduce((s, d) => s + d.total, 0) * 100) / 100,
    count: days.reduce((s, d) => s + d.count, 0),
    skipped,
    platforms: RECEIVABLE_PLATFORMS.filter((id) => platforms.has(id)),
  };
}
