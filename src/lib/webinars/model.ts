/**
 * Webinário — tipos, validação do cadastro e contas puras (sem `server-only`:
 * testável). Indicador sem base = null ("—" na tela), nunca zero.
 */

import { z } from "zod";

/** Brasil sem horário de verão desde 2019: Brasília = UTC−3 o ano todo. */
const BRT_OFFSET_MS = 3 * 3_600_000;

export type Webinar = {
  id: string;
  name: string;
  campaignTerm: string;
  captureUrl: string | null;
  captureStart: string; // AAAA-MM-DD (Brasília)
  liveStart: string | null; // ISO UTC
  pitchAt: string | null;
  liveEnd: string | null;
  replayEnd: string | null;
  groupJoined: number | null;
  groupOnDay: number | null;
  attendanceLive: number | null;
  maxLive: number | null;
  liveAtPitch: number | null;
  attendanceReplay: number | null;
  mql: number | null;
};

/** "2026-12-20T20:00" digitado em Brasília → ISO UTC. Vazio/ inválido → null. */
export function brtLocalToIso(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(value.trim());
  if (!m) return null;
  const ms = Date.parse(`${m[1]}T${m[2]}:00.000Z`);
  return Number.isFinite(ms) ? new Date(ms + BRT_OFFSET_MS).toISOString() : null;
}

/** ISO UTC → "2026-12-20T20:00" em Brasília (valor de <input type="datetime-local">). */
export function isoToBrtLocal(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms - BRT_OFFSET_MS).toISOString().slice(0, 16) : "";
}

/** Início do dia de Brasília (00:00 BRT) em UTC. */
export function brtDayStart(ymd: string): Date {
  return new Date(Date.parse(`${ymd}T00:00:00.000Z`) + BRT_OFFSET_MS);
}

/**
 * Janela de leitura do webinário: do início da captação até o fim do replay
 * (ou do ao vivo, ou agora). Nunca passa de agora.
 */
export function webinarWindow(w: Pick<Webinar, "captureStart" | "liveStart" | "liveEnd" | "replayEnd">, now = new Date()) {
  const from = brtDayStart(w.captureStart);
  const ends = [w.replayEnd, w.liveEnd, w.liveStart].map((v) => (v ? Date.parse(v) : NaN)).filter(Number.isFinite);
  const end = ends.length ? Math.max(...ends) : now.getTime();
  const to = new Date(Math.min(Math.max(end, from.getTime()), now.getTime()));
  return { from, to };
}

const optionalCount = z
  .string()
  .trim()
  .transform((s) => s.replace(/\./g, ""))
  .refine((s) => s === "" || /^\d{1,9}$/.test(s), "número inteiro")
  .transform((s) => (s === "" ? null : Number(s)));

const optionalDateTime = z
  .string()
  .trim()
  .refine((s) => s === "" || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s), "data e hora")
  .transform((s) => brtLocalToIso(s));

/** Campos do formulário (tudo string, como chega do FormData). */
export const WebinarFormSchema = z
  .object({
    name: z.string().trim().min(1, "Dê um nome ao webinário.").max(120),
    campaignTerm: z.string().trim().min(2, "Informe a palavra do nome da campanha (2 letras ou mais).").max(80),
    captureUrl: z
      .string()
      .trim()
      .max(500)
      .refine((s) => s === "" || /^(https?:\/\/)?[^\s/]+\.[^\s]+$/i.test(s), "URL da página de captura inválida.")
      .transform((s) => (s === "" ? null : s)),
    captureStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe o dia em que a captação começou."),
    liveStart: optionalDateTime,
    pitchAt: optionalDateTime,
    liveEnd: optionalDateTime,
    replayEnd: optionalDateTime,
    groupJoined: optionalCount,
    groupOnDay: optionalCount,
    attendanceLive: optionalCount,
    maxLive: optionalCount,
    liveAtPitch: optionalCount,
    attendanceReplay: optionalCount,
    mql: optionalCount,
  })
  .refine((w) => !w.liveStart || !w.liveEnd || w.liveEnd > w.liveStart, {
    message: "O fim do ao vivo tem que ser depois do início.",
  })
  .refine((w) => !w.liveEnd || !w.replayEnd || w.replayEnd >= w.liveEnd, {
    message: "O fim do replay tem que ser depois do fim do ao vivo.",
  });

export type WebinarInput = z.output<typeof WebinarFormSchema>;

/** Números lidos automaticamente (Meta, track.js, leads e vendas). */
export type WebinarAuto = {
  metaConfigured: boolean;
  campaigns: string[];
  spend: number;
  impressions: number;
  linkClicks: number;
  metaFormLeads: number;
  /** visitantes únicos e carregamentos da página de captura (track.js) */
  pageVisitors: number | null;
  pageViews: number | null;
  /** visitantes únicos que começaram a preencher / enviaram o formulário do site */
  siteFormStarts: number | null;
  siteFormSubmits: number | null;
  /** vendas aprovadas atribuídas às campanhas do webinário */
  salesLive: number;
  salesReplay: number;
  salesOther: number;
  revenue: number;
};

export type MetricKind = "number" | "currency" | "percent" | "roas";
export type Metric = { label: string; value: number | null; kind: MetricKind; hint?: string; manual?: boolean };
export type MetricSection = { title: string; metrics: Metric[] };

const ratio = (a: number | null | undefined, b: number | null | undefined): number | null =>
  a === null || a === undefined || b === null || b === undefined || b <= 0 ? null : a / b;
const pct = (a: number | null | undefined, b: number | null | undefined) => {
  const r = ratio(a, b);
  return r === null ? null : r * 100;
};

export function buildWebinarMetrics(w: Webinar, a: WebinarAuto): MetricSection[] {
  const spend = a.metaConfigured ? a.spend : null;
  const leadsSite = a.siteFormSubmits;
  const leadsTotal = (leadsSite ?? 0) + a.metaFormLeads;
  const leads = leadsSite === null && a.metaFormLeads === 0 ? null : leadsTotal;
  const sales = a.salesLive + a.salesReplay + a.salesOther;

  return [
    {
      title: "Tráfego",
      metrics: [
        { label: "Investimento em tráfego", value: spend, kind: "currency" },
        { label: "Cliques no link dos anúncios", value: a.metaConfigured ? a.linkClicks : null, kind: "number" },
        { label: "CPC", value: ratio(spend, a.linkClicks), kind: "currency", hint: "investimento ÷ cliques no link" },
        { label: "CTR", value: pct(a.linkClicks, a.impressions), kind: "percent", hint: "cliques no link ÷ impressões" },
        {
          label: "Custo por visualização da página de captura",
          value: ratio(spend, a.pageVisitors),
          kind: "currency",
          hint: "investimento ÷ visitantes únicos",
        },
      ],
    },
    {
      title: "Página de captura",
      metrics: [
        { label: "Acessos na página de captura", value: a.pageVisitors, kind: "number", hint: "visitantes únicos (track.js)" },
        { label: "Visualizações da página", value: a.pageViews, kind: "number", hint: "carregamentos, com repetição" },
        {
          label: "Clicou e entrou no formulário (site)",
          value: a.siteFormStarts,
          kind: "number",
          hint: "começaram a preencher",
        },
        {
          label: "Clicou e entrou no formulário (Meta)",
          value: null,
          kind: "number",
          hint: "a Meta não informa aberturas do formulário instantâneo",
        },
        { label: "Concluíram o formulário (site)", value: leadsSite, kind: "number" },
        { label: "Concluíram o formulário (Meta)", value: a.metaConfigured ? a.metaFormLeads : null, kind: "number" },
        { label: "Leads gerados (total)", value: leads, kind: "number", hint: "site + formulário da Meta" },
        {
          label: "Conversão da página (formulário)",
          value: pct(leadsSite, a.pageVisitors),
          kind: "percent",
          hint: "concluíram no site ÷ acessos",
        },
        { label: "Custo por lead", value: ratio(spend, leads), kind: "currency" },
      ],
    },
    {
      title: "Qualificação e grupo",
      metrics: [
        { label: "Entrada no grupo", value: w.groupJoined, kind: "number", manual: true },
        { label: "Porcentagem grupo × formulário", value: pct(w.groupJoined, leads), kind: "percent", hint: "entraram no grupo ÷ leads" },
        { label: "Estavam no grupo no dia do webinário", value: w.groupOnDay, kind: "number", manual: true },
        { label: "MQL", value: w.mql, kind: "number", manual: true, hint: "se tiver time comercial" },
        { label: "Taxa de MQL", value: pct(w.mql, leads), kind: "percent", hint: "MQL ÷ leads" },
      ],
    },
    {
      title: "Webinário ao vivo",
      metrics: [
        { label: "Comparecimento ao vivo", value: w.attendanceLive, kind: "number", manual: true },
        {
          label: "Taxa de comparecimento no webinário",
          value: pct(w.attendanceLive, leads),
          kind: "percent",
          hint: "compareceram ÷ leads",
        },
        {
          label: "Comparecimento × grupo no dia",
          value: pct(w.attendanceLive, w.groupOnDay),
          kind: "percent",
          hint: "compareceram ÷ estavam no grupo",
        },
        { label: "Máximo de pessoas ao vivo", value: w.maxLive, kind: "number", manual: true },
        { label: "Ao vivo no momento do pitch", value: w.liveAtPitch, kind: "number", manual: true },
        { label: "Retenção até o pitch", value: pct(w.liveAtPitch, w.maxLive), kind: "percent", hint: "no pitch ÷ máximo ao vivo" },
        { label: "Vendas no ao vivo", value: a.salesLive, kind: "number", hint: "entre o início e o fim do ao vivo" },
        {
          label: "Taxa de conversão no webinário ao vivo",
          value: pct(a.salesLive, w.attendanceLive),
          kind: "percent",
          hint: "vendas no ao vivo ÷ comparecimento",
        },
      ],
    },
    {
      title: "Replay",
      metrics: [
        { label: "Comparecimento no replay", value: w.attendanceReplay, kind: "number", manual: true },
        { label: "Taxa de comparecimento no replay", value: pct(w.attendanceReplay, leads), kind: "percent", hint: "replay ÷ leads" },
        { label: "Vendas no replay", value: a.salesReplay, kind: "number", hint: "do fim do ao vivo ao fim do replay" },
        {
          label: "Taxa de conversão no replay",
          value: pct(a.salesReplay, w.attendanceReplay),
          kind: "percent",
          hint: "vendas no replay ÷ assistiram ao replay",
        },
      ],
    },
    {
      title: "Conversão",
      metrics: [
        { label: "Vendas (total)", value: sales, kind: "number", hint: "aprovadas, das campanhas do webinário" },
        { label: "Faturamento", value: a.revenue, kind: "currency" },
        { label: "CPA", value: ratio(spend, sales), kind: "currency", hint: "investimento ÷ vendas" },
        { label: "Conversão leads → venda", value: pct(sales, leads), kind: "percent" },
        { label: "ROAS", value: ratio(a.revenue, spend), kind: "roas", hint: "faturamento ÷ investimento" },
      ],
    },
  ];
}

/** Em qual momento a venda caiu: ao vivo, replay ou fora (captação/depois). */
export function salePhase(at: string, w: Pick<Webinar, "liveStart" | "liveEnd" | "replayEnd">): "live" | "replay" | "other" {
  const t = Date.parse(at);
  const ls = w.liveStart ? Date.parse(w.liveStart) : NaN;
  const le = w.liveEnd ? Date.parse(w.liveEnd) : NaN;
  const re = w.replayEnd ? Date.parse(w.replayEnd) : NaN;
  if (Number.isFinite(ls) && Number.isFinite(le) && t >= ls && t <= le) return "live";
  if (Number.isFinite(le) && Number.isFinite(re) && t > le && t <= re) return "replay";
  return "other";
}
