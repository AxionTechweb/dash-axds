/**
 * Filtros do Dashboard (puro, sem server-only): leitura da URL e o teste de
 * cada venda. Os valores viajam na URL (?conta=&fonte=&plataforma=&produto=
 * &campanha=&status=&metodo=), então o link filtrado pode ser compartilhado.
 *
 * Conta de anúncio filtra o gasto da Meta (só aquela conta) e as vendas cujo
 * ad_id é de um anúncio dela. Os demais filtros valem só para as vendas: o
 * gasto da Meta não se separa por fonte, plataforma, produto, campanha,
 * status ou método.
 */

export type DashFilters = {
  account: string | null;
  source: string | null;
  platform: string | null;
  product: string | null;
  campaign: string | null;
  status: string | null;
  method: string | null;
};

export const FILTER_PARAMS: Record<keyof DashFilters, string> = {
  account: "conta",
  source: "fonte",
  platform: "plataforma",
  product: "produto",
  campaign: "campanha",
  status: "status",
  method: "metodo",
};

/** Valor que representa "sem fonte" / "sem campanha" na URL. */
export const NONE = "__vazio";

export const SALE_STATUSES: { id: string; label: string }[] = [
  { id: "approved", label: "Aprovada" },
  { id: "pending", label: "Pendente" },
  { id: "waiting_payment", label: "Aguardando pagamento" },
  { id: "abandoned", label: "Abandono de checkout" },
  { id: "refunded", label: "Reembolsada" },
  { id: "chargeback", label: "Chargeback" },
  { id: "canceled", label: "Cancelada" },
];

const clip = (v: string | string[] | undefined): string | null => {
  const s = (Array.isArray(v) ? v[0] : v)?.trim();
  return s ? s.slice(0, 300) : null;
};

export function parseDashFilters(params: Record<string, string | string[] | undefined>): DashFilters {
  const out = {} as DashFilters;
  for (const [key, name] of Object.entries(FILTER_PARAMS) as [keyof DashFilters, string][]) {
    out[key] = clip(params[name]);
  }
  if (out.status && !SALE_STATUSES.some((s) => s.id === out.status)) out.status = null;
  return out;
}

/** Algum filtro de VENDA (além da conta) está ativo? */
export function hasSaleOnlyFilter(f: DashFilters): boolean {
  return !!(f.source || f.platform || f.product || f.campaign || f.status || f.method);
}

export function hasAnyFilter(f: DashFilters): boolean {
  return !!f.account || hasSaleOnlyFilter(f);
}

export type FilterableSale = {
  utm_source?: string | null;
  plataforma?: string | null;
  produto?: string | null;
  utm_campaign?: string | null;
  status?: string | null;
  payment_method?: string | null;
  ad_id?: string | null;
};

const same = (want: string | null, got: string | null | undefined) => {
  if (want === null) return true;
  const v = (got ?? "").trim();
  return want === NONE ? v === "" : v.toLowerCase() === want.toLowerCase();
};

/**
 * Monta o teste das vendas. `accountAds` = ad_ids da conta escolhida (null
 * quando não há filtro de conta).
 */
export function saleMatcher(f: DashFilters, accountAds: Set<string> | null): ((s: FilterableSale) => boolean) | null {
  if (!hasAnyFilter(f)) return null;
  return (s) =>
    same(f.source, s.utm_source) &&
    same(f.platform, s.plataforma) &&
    same(f.product, s.produto) &&
    same(f.campaign, s.utm_campaign) &&
    same(f.status, s.status) &&
    same(f.method, s.payment_method) &&
    (accountAds === null || (!!s.ad_id && accountAds.has(s.ad_id)));
}
