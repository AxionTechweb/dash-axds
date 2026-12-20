import "server-only";

import type OpenAI from "openai";
import { z } from "zod";

import { getDb } from "@/lib/db/client";
import { maskEmail, maskPhone } from "@/lib/format";
import { getMetaEntities, type MetaLevel } from "@/lib/meta/campaigns";
import { getWebinarAuto, listWebinars } from "@/lib/webinars";
import { brtDayStart, buildWebinarMetrics } from "@/lib/webinars/model";

/**
 * Ferramentas do Tracker: SÓ LEITURA, sempre na área da sessão (nunca vem da IA).
 * LGPD: o que sai daqui vai para a OpenAI — só números, nomes de campanha/produto
 * e contatos MASCARADOS (jo***@gmail.com). Nenhum dado pessoal em claro.
 */

const MAX_ROWS = 50;
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function period(de: string, ate: string) {
  const from = brtDayStart(de);
  const to = new Date(brtDayStart(ate).getTime() + 86_400_000 - 1);
  if (!(from.getTime() <= to.getTime())) throw new Error("período inválido: 'de' depois de 'ate'");
  if (to.getTime() - from.getTime() > 400 * 86_400_000) throw new Error("período longo demais (máx. ~13 meses)");
  return { from, to, f: from.toISOString(), t: to.toISOString() };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const div = (a: number, b: number) => (b > 0 ? round2(a / b) : null);

type Ctx = { areaId: string };

/* ------------------------------------------------------------------ resumo */

const ResumoArgs = z.object({ de: ymd, ate: ymd });

async function resumo(ctx: Ctx, raw: unknown) {
  const a = ResumoArgs.parse(raw);
  const p = period(a.de, a.ate);
  const db = await getDb();
  const [sales, leads, visits, meta] = await Promise.all([
    db
      .prepare(
        `SELECT status, count(DISTINCT transaction_id) AS n, coalesce(sum(valor), 0) AS valor,
                coalesce(sum(taxa_plataforma), 0) AS taxa
           FROM purchases WHERE area_id = ? AND created_at >= ? AND created_at <= ? GROUP BY status`,
      )
      .bind(ctx.areaId, p.f, p.t)
      .all(),
    db
      .prepare(
        `SELECT sum(CASE WHEN id LIKE 'site-%' THEN 1 ELSE 0 END) AS site, sum(CASE WHEN id LIKE 'site-%' THEN 0 ELSE 1 END) AS meta
           FROM meta_leads WHERE area_id = ? AND lead_created_at >= ? AND lead_created_at <= ?`,
      )
      .bind(ctx.areaId, p.f, p.t)
      .first(),
    db
      .prepare(
        `SELECT count(DISTINCT CASE WHEN event_name = 'page_view' THEN user_id END) AS visitantes,
                count(DISTINCT CASE WHEN event_name = 'initiate_checkout' THEN user_id END) AS checkouts
           FROM events_log WHERE area_id = ? AND created_at >= ? AND created_at <= ?`,
      )
      .bind(ctx.areaId, p.f, p.t)
      .first(),
    getMetaEntities(ctx.areaId, "campaign", p.from, p.to),
  ]);
  const byStatus: Record<string, { pedidos: number; valor: number; taxa: number }> = {};
  for (const r of (sales.results ?? []) as { status: string; n: number; valor: number; taxa: number }[]) {
    byStatus[r.status] = { pedidos: Number(r.n), valor: round2(Number(r.valor)), taxa: round2(Number(r.taxa)) };
  }
  const approved = byStatus.approved ?? { pedidos: 0, valor: 0, taxa: 0 };
  const spend = meta.rows.reduce((s, e) => s + e.spend, 0);
  const l = leads as { site: number | null; meta: number | null } | null;
  const v = visits as { visitantes: number; checkouts: number } | null;
  return {
    periodo: { de: a.de, ate: a.ate },
    vendas_por_status: byStatus,
    vendas_aprovadas: approved.pedidos,
    faturamento_aprovado: approved.valor,
    taxas_checkout_informadas: approved.taxa,
    ticket_medio: div(approved.valor, approved.pedidos),
    meta_ads: meta.configured
      ? {
          investimento: round2(spend),
          impressoes: meta.rows.reduce((s, e) => s + e.impressions, 0),
          cliques_no_link: meta.rows.reduce((s, e) => s + (e.linkClicks ?? e.clicks), 0),
          compras_reportadas_pela_meta: meta.rows.reduce((s, e) => s + e.metaPurchases, 0),
          roas: div(approved.valor, spend),
          cpa: div(spend, approved.pedidos),
          erros: meta.errors,
        }
      : "conta de anúncios da Meta não conectada nesta área",
    leads: { formulario_site: Number(l?.site ?? 0), formulario_meta: Number(l?.meta ?? 0) },
    visitantes_unicos_track_js: Number(v?.visitantes ?? 0),
    visitantes_que_iniciaram_checkout: Number(v?.checkouts ?? 0),
  };
}

/* --------------------------------------------------------------- campanhas */

const CampanhasArgs = z.object({
  de: ymd,
  ate: ymd,
  nivel: z.enum(["campanha", "conjunto", "anuncio"]).default("campanha"),
  busca: z.string().max(80).optional().nullable(),
  limite: z.number().int().min(1).max(MAX_ROWS).default(20),
});

const LEVEL: Record<string, MetaLevel> = { campanha: "campaign", conjunto: "adset", anuncio: "ad" };

async function campanhas(ctx: Ctx, raw: unknown) {
  const a = CampanhasArgs.parse(raw);
  const p = period(a.de, a.ate);
  const meta = await getMetaEntities(ctx.areaId, LEVEL[a.nivel], p.from, p.to);
  if (!meta.configured) return { aviso: "conta de anúncios da Meta não conectada nesta área" };
  const needle = a.busca?.trim().toLowerCase() || null;
  const rows = meta.rows.filter((e) => !needle || e.name.toLowerCase().includes(needle) || (e.campaignName ?? "").toLowerCase().includes(needle));

  // Vendas aprovadas por ad_id (last click) no período, para cruzar com a Meta.
  const db = await getDb();
  const { results } = await db
    .prepare(
      `SELECT ad_id, count(DISTINCT transaction_id) AS n, coalesce(sum(valor), 0) AS valor FROM purchases
        WHERE area_id = ? AND status = 'approved' AND ad_id IS NOT NULL AND created_at >= ? AND created_at <= ?
        GROUP BY ad_id`,
    )
    .bind(ctx.areaId, p.f, p.t)
    .all();
  const byAd = new Map(((results ?? []) as { ad_id: string; n: number; valor: number }[]).map((r) => [r.ad_id, r]));

  const out = rows
    .map((e) => {
      let vendas = 0;
      let receita = 0;
      for (const id of e.adIds) {
        const s = byAd.get(id);
        if (s) {
          vendas += Number(s.n);
          receita += Number(s.valor);
        }
      }
      const clicks = e.linkClicks ?? e.clicks;
      return {
        nome: e.name,
        ...(a.nivel !== "campanha" && e.campaignName ? { campanha: e.campaignName } : {}),
        status: e.effectiveStatus,
        orcamento: e.budgetAmount ? `${e.budgetAmount} (${e.budgetType === "daily" ? "diário" : "total"})` : null,
        moeda_da_conta: e.accountCurrency,
        investimento: round2(e.spend),
        impressoes: e.impressions,
        cliques_no_link: clicks,
        ctr_pct: e.impressions > 0 ? round2((clicks / e.impressions) * 100) : null,
        cpc: div(e.spend, clicks),
        cpm: e.impressions > 0 ? round2((e.spend / e.impressions) * 1000) : null,
        page_views_meta: e.metaLandingPageView,
        checkouts_meta: e.metaInitiateCheckout,
        leads_formulario_meta: e.metaFormLeads,
        vendas_atribuidas_last_click: vendas,
        faturamento_atribuido: round2(receita),
        roas: div(receita, e.spend),
        cpa: div(e.spend, vendas),
      };
    })
    .sort((x, y) => y.investimento - x.investimento);
  return { total_encontrado: out.length, linhas: out.slice(0, a.limite), erros: meta.errors };
}

/* ------------------------------------------------------------------ vendas */

const VendasArgs = z.object({
  de: ymd,
  ate: ymd,
  status: z.enum(["approved", "pending", "refunded", "chargeback", "canceled", "todos"]).default("approved"),
  produto: z.string().max(120).optional().nullable(),
  agrupar_por: z.enum(["nenhum", "dia", "produto", "plataforma", "pagamento", "estado", "cidade", "origem", "campanha_utm"]).default("dia"),
  limite: z.number().int().min(1).max(MAX_ROWS).default(20),
});

const GROUP_SQL: Record<string, string> = {
  dia: "substr(datetime(created_at, '-3 hours'), 1, 10)",
  produto: "coalesce(produto, '(sem produto)')",
  plataforma: "plataforma",
  pagamento: "coalesce(payment_method, '(não informado)')",
  estado: "coalesce(geo_region, '(não informado)')",
  cidade: "coalesce(geo_city, '(não informada)')",
  origem: "coalesce(utm_source, '(sem utm)')",
  campanha_utm: "coalesce(utm_campaign, '(sem utm)')",
};

async function vendas(ctx: Ctx, raw: unknown) {
  const a = VendasArgs.parse(raw);
  const p = period(a.de, a.ate);
  const where = ["area_id = ?", "created_at >= ?", "created_at <= ?"];
  const binds: unknown[] = [ctx.areaId, p.f, p.t];
  if (a.status !== "todos") {
    where.push("status = ?");
    binds.push(a.status);
  }
  if (a.produto) {
    where.push("lower(produto) LIKE ?");
    binds.push(`%${a.produto.toLowerCase()}%`);
  }
  const db = await getDb();
  if (a.agrupar_por !== "nenhum") {
    const key = GROUP_SQL[a.agrupar_por];
    const { results } = await db
      .prepare(
        `SELECT ${key} AS grupo, count(DISTINCT transaction_id) AS pedidos, coalesce(sum(valor), 0) AS valor
           FROM purchases WHERE ${where.join(" AND ")} GROUP BY grupo ORDER BY ${a.agrupar_por === "dia" ? "grupo" : "valor DESC"} LIMIT ?`,
      )
      .bind(...binds, a.agrupar_por === "dia" ? 400 : a.limite)
      .all();
    return {
      agrupado_por: a.agrupar_por,
      linhas: ((results ?? []) as { grupo: string; pedidos: number; valor: number }[]).map((r) => ({
        grupo: r.grupo,
        pedidos: Number(r.pedidos),
        valor: round2(Number(r.valor)),
      })),
    };
  }
  const { results } = await db
    .prepare(
      `SELECT created_at, produto, valor, status, plataforma, payment_method, email, telefone, utm_source, utm_campaign, ad_id, geo_region
         FROM purchases WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT ?`,
    )
    .bind(...binds, a.limite)
    .all();
  return {
    vendas: ((results ?? []) as Record<string, unknown>[]).map((r) => ({
      quando: r.created_at,
      produto: r.produto,
      valor: r.valor,
      status: r.status,
      plataforma: r.plataforma,
      pagamento: r.payment_method,
      email: maskEmail(r.email as string | null),
      telefone: maskPhone(r.telefone as string | null),
      origem: r.utm_source,
      campanha_utm: r.utm_campaign,
      ad_id: r.ad_id,
      estado: r.geo_region,
    })),
  };
}

/* ------------------------------------------------------------------- leads */

const LeadsArgs = z.object({
  de: ymd,
  ate: ymd,
  agrupar_por: z.enum(["nenhum", "dia", "origem", "campanha", "anuncio", "formulario"]).default("dia"),
  limite: z.number().int().min(1).max(MAX_ROWS).default(20),
});

const LEAD_GROUP: Record<string, string> = {
  dia: "substr(datetime(lead_created_at, '-3 hours'), 1, 10)",
  origem: "CASE WHEN id LIKE 'site-%' THEN 'formulário do site' ELSE 'formulário da Meta' END",
  campanha: "coalesce(campaign_name, '(sem campanha)')",
  anuncio: "coalesce(ad_name, ad_id, '(sem anúncio)')",
  formulario: "coalesce(form_id, '(sem formulário)')",
};

async function leads(ctx: Ctx, raw: unknown) {
  const a = LeadsArgs.parse(raw);
  const p = period(a.de, a.ate);
  const db = await getDb();
  if (a.agrupar_por !== "nenhum") {
    const { results } = await db
      .prepare(
        `SELECT ${LEAD_GROUP[a.agrupar_por]} AS grupo, count(*) AS leads FROM meta_leads
          WHERE area_id = ? AND lead_created_at >= ? AND lead_created_at <= ?
          GROUP BY grupo ORDER BY ${a.agrupar_por === "dia" ? "grupo" : "leads DESC"} LIMIT ?`,
      )
      .bind(ctx.areaId, p.f, p.t, a.agrupar_por === "dia" ? 400 : a.limite)
      .all();
    return { agrupado_por: a.agrupar_por, linhas: results ?? [] };
  }
  const { results } = await db
    .prepare(
      `SELECT lead_created_at, id, campaign_name, ad_name, email, telefone FROM meta_leads
        WHERE area_id = ? AND lead_created_at >= ? AND lead_created_at <= ? ORDER BY lead_created_at DESC LIMIT ?`,
    )
    .bind(ctx.areaId, p.f, p.t, a.limite)
    .all();
  return {
    leads: ((results ?? []) as Record<string, unknown>[]).map((r) => ({
      quando: r.lead_created_at,
      origem: String(r.id).startsWith("site-") ? "formulário do site" : "formulário da Meta",
      campanha: r.campaign_name,
      anuncio: r.ad_name,
      email: maskEmail(r.email as string | null),
      telefone: maskPhone(r.telefone as string | null),
    })),
  };
}

/* ------------------------------------------------------------------ visitas */

const VisitasArgs = z.object({
  de: ymd,
  ate: ymd,
  agrupar_por: z.enum(["dia", "pagina", "origem", "campanha_utm", "estado", "cidade"]).default("dia"),
  limite: z.number().int().min(1).max(MAX_ROWS).default(20),
});

const VISIT_GROUP: Record<string, string> = {
  dia: "substr(datetime(created_at, '-3 hours'), 1, 10)",
  pagina: "CASE WHEN instr(page_url, '?') > 0 THEN substr(page_url, 1, instr(page_url, '?') - 1) ELSE coalesce(page_url, '(sem página)') END",
  origem: "coalesce(utm_source, '(sem utm)')",
  campanha_utm: "coalesce(utm_campaign, '(sem utm)')",
  estado: "coalesce(geo_region, '(não informado)')",
  cidade: "coalesce(geo_city, '(não informada)')",
};

async function visitas(ctx: Ctx, raw: unknown) {
  const a = VisitasArgs.parse(raw);
  const p = period(a.de, a.ate);
  const db = await getDb();
  const { results } = await db
    .prepare(
      `SELECT ${VISIT_GROUP[a.agrupar_por]} AS grupo,
              count(DISTINCT CASE WHEN event_name = 'page_view' THEN user_id END) AS visitantes,
              sum(CASE WHEN event_name = 'page_view' THEN 1 ELSE 0 END) AS page_views,
              count(DISTINCT CASE WHEN event_name = 'initiate_checkout' THEN user_id END) AS iniciaram_checkout,
              count(DISTINCT CASE WHEN event_name IN ('lead', 'form_submit') THEN user_id END) AS enviaram_formulario
         FROM events_log WHERE area_id = ? AND created_at >= ? AND created_at <= ?
        GROUP BY grupo ORDER BY ${a.agrupar_por === "dia" ? "grupo" : "visitantes DESC"} LIMIT ?`,
    )
    .bind(ctx.areaId, p.f, p.t, a.agrupar_por === "dia" ? 400 : a.limite)
    .all();
  return {
    observacao: "Só visitas de páginas com o script de rastreio (track.js); robôs já excluídos.",
    agrupado_por: a.agrupar_por,
    linhas: results ?? [],
  };
}

/* --------------------------------------------------------------- webinários */

const WebinariosArgs = z.object({ nome: z.string().max(120).optional().nullable() });

async function webinarios(ctx: Ctx, raw: unknown) {
  const a = WebinariosArgs.parse(raw);
  const list = await listWebinars(ctx.areaId);
  const needle = a.nome?.trim().toLowerCase();
  const chosen = (needle ? list.filter((w) => w.name.toLowerCase().includes(needle)) : list).slice(0, 3);
  if (chosen.length === 0) return { webinarios_cadastrados: list.map((w) => w.name) };
  const out = [];
  for (const w of chosen) {
    const auto = await getWebinarAuto(ctx.areaId, w);
    out.push({
      nome: w.name,
      campanhas: auto.campaigns,
      metricas: buildWebinarMetrics(w, auto).map((s) => ({
        secao: s.title,
        itens: s.metrics.map((m) => ({ [m.label]: m.value === null ? "indisponível" : round2(m.value) })),
      })),
    });
  }
  return { webinarios: out, outros_cadastrados: list.filter((w) => !chosen.includes(w)).map((w) => w.name) };
}

/* -------------------------------------------------------------- definições */

const periodProps = {
  de: { type: "string", description: "Início do período, AAAA-MM-DD (dia de Brasília)." },
  ate: { type: "string", description: "Fim do período, AAAA-MM-DD (dia de Brasília), inclusivo." },
};
const limitProp = { type: "integer", minimum: 1, maximum: MAX_ROWS, description: "Máximo de linhas (padrão 20)." };

function tool(name: string, description: string, properties: Record<string, unknown>, required: string[]): OpenAI.Responses.FunctionTool {
  return {
    type: "function",
    name,
    description,
    // strict: false — o modo estrito exige todos os campos em "required", e aqui vários são opcionais.
    strict: false,
    parameters: { type: "object", properties, required, additionalProperties: false },
  };
}

export const TRACKER_TOOLS: OpenAI.Responses.FunctionTool[] = [
  tool(
    "resumo",
    "Visão geral do período: vendas por status, faturamento, ticket médio, investimento na Meta, ROAS, CPA, leads e visitantes.",
    periodProps,
    ["de", "ate"],
  ),
  tool(
    "campanhas",
    "Métricas da Meta Ads por campanha, conjunto ou anúncio (investimento, CTR, CPC, CPM, page views, checkouts) cruzadas com as vendas atribuídas por last click (ad_id).",
    {
      ...periodProps,
      nivel: { type: "string", enum: ["campanha", "conjunto", "anuncio"] },
      busca: { type: "string", description: "Parte do nome (filtra pelo nome ou pela campanha)." },
      limite: limitProp,
    },
    ["de", "ate"],
  ),
  tool(
    "vendas",
    "Vendas do checkout. Agrupadas (dia, produto, plataforma, pagamento, estado, cidade, origem, campanha_utm) ou a lista das últimas (agrupar_por=nenhum), com contato mascarado.",
    {
      ...periodProps,
      status: { type: "string", enum: ["approved", "pending", "refunded", "chargeback", "canceled", "todos"] },
      produto: { type: "string", description: "Parte do nome do produto." },
      agrupar_por: { type: "string", enum: Object.keys(GROUP_SQL).concat("nenhum") },
      limite: limitProp,
    },
    ["de", "ate"],
  ),
  tool(
    "leads",
    "Leads de formulário (site e formulário instantâneo da Meta). Agrupados (dia, origem, campanha, anuncio, formulario) ou lista (nenhum), com contato mascarado.",
    { ...periodProps, agrupar_por: { type: "string", enum: Object.keys(LEAD_GROUP).concat("nenhum") }, limite: limitProp },
    ["de", "ate"],
  ),
  tool(
    "visitas",
    "Visitas do site (script de rastreio): visitantes únicos, page views, quem iniciou checkout e quem enviou formulário, por dia, página, origem, campanha_utm, estado ou cidade.",
    { ...periodProps, agrupar_por: { type: "string", enum: Object.keys(VISIT_GROUP) }, limite: limitProp },
    ["de", "ate"],
  ),
  tool(
    "webinarios",
    "Webinários cadastrados e suas métricas (tráfego, página de captura, grupo, comparecimento, replay, conversão).",
    { nome: { type: "string", description: "Parte do nome do webinário (vazio = os mais recentes)." } },
    [],
  ),
];

const HANDLERS: Record<string, (ctx: Ctx, args: unknown) => Promise<unknown>> = {
  resumo,
  campanhas,
  vendas,
  leads,
  visitas,
  webinarios,
};

/** Executa uma ferramenta; erro vira texto para a IA (nunca derruba o chat). */
export async function runTrackerTool(ctx: Ctx, name: string, argsJson: string): Promise<string> {
  const handler = HANDLERS[name];
  if (!handler) return JSON.stringify({ erro: `ferramenta desconhecida: ${name}` });
  let args: unknown;
  try {
    args = argsJson ? JSON.parse(argsJson) : {};
    // null = "não informado": cai no padrão do campo.
    if (args && typeof args === "object") {
      args = Object.fromEntries(Object.entries(args as Record<string, unknown>).filter(([, v]) => v !== null && v !== ""));
    }
  } catch {
    return JSON.stringify({ erro: "argumentos em JSON inválido" });
  }
  try {
    const out = JSON.stringify(await handler(ctx, args));
    return out.length > 60_000 ? out.slice(0, 60_000) + "…(cortado)" : out;
  } catch (err) {
    const msg = err instanceof z.ZodError ? err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : err instanceof Error ? err.message : "falha";
    return JSON.stringify({ erro: msg });
  }
}
