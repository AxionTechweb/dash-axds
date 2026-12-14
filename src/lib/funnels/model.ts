/**
 * Funil da oferta: modelo, validação e contas puras (sem `server-only`: o editor
 * no navegador usa as mesmas funções para os números ao vivo).
 */
import { z } from "zod";

export const NODE_TYPES = [
  "anuncio",
  "pagina",
  "popup",
  "checkout",
  "bumps",
  "upsell",
  "downsell",
  "obrigado",
  "membros",
  "vitrine",
  "grupo",
  "instagram",
  "whatsapp",
  "formulario",
  "email",
  "lancamento",
  "livre",
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export const NODE_LABEL: Record<NodeType, string> = {
  anuncio: "Anúncio",
  pagina: "Página de vendas",
  popup: "Pop-up",
  checkout: "Checkout",
  bumps: "Order bumps",
  upsell: "Upsell",
  downsell: "Downsell",
  obrigado: "Obrigado",
  membros: "Área de membros",
  vitrine: "Vitrine",
  grupo: "Grupo",
  instagram: "Instagram",
  whatsapp: "WhatsApp",
  formulario: "Formulário",
  email: "E-mail",
  lancamento: "Produto novo",
  livre: "Bloco livre",
};

/** Ações prontas para a pílula de saída da seta. */
export const EDGE_ACTIONS = ["", "clique", "comprou", "recusou", "pagou", "abriu", "redireciona", "cadastrou"] as const;

const text = (max: number) => z.string().trim().max(max);

export const NodeSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{4,24}$/),
  type: z.enum(NODE_TYPES),
  x: z.number().finite().min(-20000).max(20000),
  y: z.number().finite().min(-20000).max(20000),
  title: text(60),
  price: z.number().finite().min(0).max(1_000_000).nullable(),
  subtitle: text(80),
  bullets: z.array(text(120)).max(6),
  /** Entra no placar "quanto esse lead já gastou". */
  inTotal: z.boolean(),
  /** Produtos do checkout (purchases.produto) que contam como venda deste bloco. */
  products: z.array(text(200)).max(10),
  /** Página do track.js (origem+caminho) cujos visitantes aparecem no bloco. */
  url: text(500),
});
export type FunnelNode = z.infer<typeof NodeSchema>;

export const EdgeSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{4,24}$/),
  from: z.string().regex(/^[a-z0-9]{4,24}$/),
  to: z.string().regex(/^[a-z0-9]{4,24}$/),
  label: text(60),
  action: text(30),
});
export type FunnelEdge = z.infer<typeof EdgeSchema>;

export const FunnelDataSchema = z
  .object({
    nodes: z.array(NodeSchema).max(80),
    edges: z.array(EdgeSchema).max(200),
  })
  .transform((d) => {
    // Setas para blocos que não existem mais saem; ids repetidos ficam com o primeiro.
    const ids = new Set<string>();
    const nodes = d.nodes.filter((n) => (ids.has(n.id) ? false : (ids.add(n.id), true)));
    const seen = new Set<string>();
    const edges = d.edges.filter(
      (e) => e.from !== e.to && ids.has(e.from) && ids.has(e.to) && (seen.has(e.id) ? false : (seen.add(e.id), true)),
    );
    return { nodes, edges };
  });
export type FunnelData = z.infer<typeof FunnelDataSchema>;

export const EMPTY_FUNNEL: FunnelData = { nodes: [], edges: [] };

/** Lê o JSON gravado; qualquer coisa inválida vira funil vazio (nunca quebra a página). */
export function parseFunnelData(raw: string | null): FunnelData {
  try {
    const r = FunnelDataSchema.safeParse(JSON.parse(raw ?? ""));
    return r.success ? r.data : EMPTY_FUNNEL;
  } catch {
    return EMPTY_FUNNEL;
  }
}

/** Origem + caminho, sem query nem barra final (mesma regra do Mapa de Calor). */
export function normalizeUrl(url: string): string | null {
  try {
    const u = new URL(url.includes("://") ? url : `https://${url}`);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const path = u.pathname.replace(/\/+$/, "") || "/";
    return `${u.protocol}//${u.host.toLowerCase().replace(/^www\./, "")}${path}`;
  } catch {
    return null;
  }
}

export type ProductStat = { produto: string; sales: number; revenue: number };
/** Números de uma página (track.js), somados entre as variantes da mesma URL normalizada. */
export type PageStat = {
  /** visitantes únicos com page_view */
  visitors: number;
  /** page_views (carregamentos) */
  pageviews: number;
  /** visitantes únicos que clicaram para o checkout NESTA página (initiate_checkout) */
  ic: number;
  /** visitantes únicos que clicaram num link de WhatsApp NESTA página (whatsapp_click) */
  wa: number;
};

export const EMPTY_PAGE_STAT: PageStat = { visitors: 0, pageviews: 0, ic: 0, wa: 0 };

export type FunnelStats = {
  products: Record<string, { sales: number; revenue: number }>;
  /** por página normalizada (normalizeUrl) */
  pages: Record<string, PageStat>;
};

/** Soma duas leituras da mesma página (variantes com/sem barra, www...). */
export function addPageStat(a: PageStat | undefined, b: PageStat): PageStat {
  const x = a ?? EMPTY_PAGE_STAT;
  return {
    visitors: x.visitors + b.visitors,
    pageviews: x.pageviews + b.pageviews,
    ic: x.ic + b.ic,
    wa: x.wa + b.wa,
  };
}

export type NodeMetric = {
  kind: "sales" | "visitors";
  value: number;
  revenue: number;
  /** números da página ligada ao bloco (com URL), mesmo quando o bloco mede vendas */
  page: PageStat | null;
  /** taxa sobre o(s) bloco(s) que chegam neste, quando eles têm número */
  rate: number | null;
  rateFrom: string | null;
};

/**
 * Números de cada bloco: vendas aprovadas dos produtos ligados ou visitantes da
 * página ligada; e a taxa sobre a soma dos blocos que apontam para ele.
 */
export function nodeMetrics(data: FunnelData, stats: FunnelStats): Record<string, NodeMetric> {
  const base: Record<string, Omit<NodeMetric, "rate" | "rateFrom">> = {};
  for (const n of data.nodes) {
    const urlKey = n.url ? normalizeUrl(n.url) : null;
    const page = urlKey ? (stats.pages[urlKey] ?? EMPTY_PAGE_STAT) : null;
    if (n.products.length) {
      let sales = 0;
      let revenue = 0;
      for (const p of new Set(n.products)) {
        sales += stats.products[p]?.sales ?? 0;
        revenue += stats.products[p]?.revenue ?? 0;
      }
      base[n.id] = { kind: "sales", value: sales, revenue, page };
    } else if (n.url) {
      base[n.id] = { kind: "visitors", value: page?.visitors ?? 0, revenue: 0, page };
    }
  }
  // Quem chegou a um bloco = soma dos blocos com número que apontam para ele.
  const input = (id: string): number | null => {
    const ps = [...new Set(data.edges.filter((e) => e.to === id).map((e) => e.from))].filter((p) => base[p]);
    return ps.length ? ps.reduce((s, p) => s + base[p].value, 0) : null;
  };
  const out: Record<string, NodeMetric> = {};
  for (const n of data.nodes) {
    const b = base[n.id];
    if (!b) continue;
    // Seta "recusou": a base é quem chegou ao bloco anterior e NÃO comprou nele.
    let denom = 0;
    const names: string[] = [];
    let known = false;
    const incoming = data.edges.filter((e) => e.to === n.id && base[e.from]);
    const seen = new Set<string>();
    for (const e of incoming) {
      const key = `${e.from}:${/recus/i.test(e.action) ? "r" : "a"}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const parent = data.nodes.find((x) => x.id === e.from);
      const title = parent?.title || "bloco anterior";
      if (/recus/i.test(e.action)) {
        const reached = input(e.from);
        if (reached === null) continue;
        denom += Math.max(0, reached - base[e.from].value);
        names.push(`quem recusou ${title}`);
      } else {
        denom += base[e.from].value;
        names.push(title);
      }
      known = true;
    }
    out[n.id] = {
      ...b,
      rate: known && denom > 0 ? Math.round((b.value / denom) * 1000) / 10 : null,
      rateFrom: known ? names.join(" + ") : null,
    };
  }
  return out;
}

/** Placar: soma dos preços dos blocos marcados, na ordem do desenho (esquerda → direita). */
export function funnelTotal(data: FunnelData): { total: number; items: { title: string; price: number }[] } {
  const items = data.nodes
    .filter((n) => n.inTotal && n.price !== null && n.price > 0)
    .sort((a, b) => a.x - b.x || a.y - b.y)
    .map((n) => ({ title: n.title || NODE_LABEL[n.type], price: n.price as number }));
  return { total: Math.round(items.reduce((s, i) => s + i.price, 0) * 100) / 100, items };
}

export function newId(): string {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  const r = crypto.getRandomValues(new Uint8Array(12));
  for (const b of r) s += a[b % a.length];
  return s;
}

/** Ponto de partida neutro: anúncio → página → checkout → upsell/downsell → obrigado. */
export function starterFunnel(): FunnelData {
  const mk = (type: NodeType, x: number, y: number, bullets: string[] = []): FunnelNode => ({
    id: newId(),
    type,
    x,
    y,
    title: NODE_LABEL[type],
    price: null,
    subtitle: "",
    bullets,
    inTotal: false,
    products: [],
    url: "",
  });
  const ad = mk("anuncio", 0, 120, ["Mostra o produto", "Manda para a página"]);
  const page = mk("pagina", 340, 120);
  const ck = mk("checkout", 680, 120);
  const up = mk("upsell", 1020, 0);
  const down = mk("downsell", 1020, 300);
  const ty = mk("obrigado", 1360, 120);
  const e = (from: FunnelNode, to: FunnelNode, action: string, label = ""): FunnelEdge => ({
    id: newId(),
    from: from.id,
    to: to.id,
    label,
    action,
  });
  return {
    nodes: [ad, page, ck, up, down, ty],
    edges: [
      e(ad, page, "clique"),
      e(page, ck, "clique"),
      e(ck, up, "pagou"),
      e(up, ty, "comprou"),
      e(up, down, "recusou"),
      e(down, ty, "comprou"),
    ],
  };
}
