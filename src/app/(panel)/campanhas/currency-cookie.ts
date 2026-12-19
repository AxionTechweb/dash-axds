/** Cookie que guarda a moeda escolhida em Campanhas, por área (só exibição; não é segredo). */
export function currencyCookieName(areaId: string) {
  return `cmp_moeda_${areaId.replace(/[^a-zA-Z0-9-]/g, "")}`;
}
