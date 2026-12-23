/**
 * Acesso ao painel por venda de checkout — parte pura (sem banco), testável.
 * O webhook de compra diz o que aconteceu; aqui vira um sinal para a assinatura.
 */

export type AccessSignal = "paid" | "cancel" | "late" | "ignore";

/**
 * - paid: venda aprovada (1ª compra ou renovação) → libera / reativa.
 * - cancel: reembolso, chargeback ou cancelamento da assinatura → corta.
 * - late: renovação atrasada (DELAYED/OVERDUE) → atrasada; corta depois da tolerância.
 * - ignore: pendente, cartão recusado, boleto gerado… não muda o acesso.
 */
export function accessSignal(
  status: string,
  rawStatus: string | null,
  rawEvent: string | null,
): AccessSignal {
  const raw = `${rawStatus ?? ""} ${rawEvent ?? ""}`.toUpperCase();
  if (/SUBSCRIPTION_CANCEL/.test(raw)) return "cancel";
  if (status === "approved") return "paid";
  if (status === "refunded" || status === "chargeback") return "cancel";
  if (/DELAYED|OVERDUE/.test(raw)) return "late";
  return "ignore";
}

/** O nome do produto da venda contém o trecho da regra? (sem maiúsculas/acentos) */
export function productMatches(produto: string | null, termo: string): boolean {
  const norm = (s: string) =>
    s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const t = norm(termo);
  return Boolean(produto && t && norm(produto).includes(t));
}

/** Chave única da assinatura vinda de checkout (vai em asaas_subscription_id). */
export function accessKey(plataforma: string, ruleId: string, email: string): string {
  return `${plataforma}:${ruleId}:${email.trim().toLowerCase()}`;
}
