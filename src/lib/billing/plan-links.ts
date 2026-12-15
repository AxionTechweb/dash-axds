/**
 * Planos de assinatura do Handsdown, vendidos por link de pagamento do Asaas
 * (o Asaas cuida do cartão/Pix e da recorrência). Aparecem no topo de
 * checkout.axionmitsc.com.br. Links mandados pelo Gustavo em 14/12/2026.
 */
export type PlanLink = { nome: string; valor: number; url: string };

export const PLAN_LINKS: PlanLink[] = [
  { nome: "One Hand", valor: 197, url: "https://www.asaas.com/000/c/qlb1pbat2avxc1c5" },
  { nome: "Free Hands", valor: 397, url: "https://www.asaas.com/000/c/z4ehpnaptmnbkvim" },
  { nome: "Hands Off", valor: 797, url: "https://www.asaas.com/000/c/psw47niqqnofs73t" },
];

/** Área do painel que recebe as visitas do checkout (track.js). */
export const CHECKOUT_TRACK_AREA = "4c3a9fb9964444c0d9281e04";
