/**
 * Monta a mensagem automática de WhatsApp de um lead de formulário a partir do
 * texto-base e das frases por resposta configurados no painel. Puro (sem
 * server-only): usado no envio, na prévia do painel e testável.
 *
 * Variáveis do texto-base:
 *   {nome}       primeiro nome do lead
 *   {respostas}  as frases das respostas dele, na ordem do formulário
 *   {campanha} {conjunto} {anuncio}  nomes na Meta
 *   {data} {hora}  quando o lead chegou (horário de Brasília)
 *
 * Uma linha que usa {campanha}/{conjunto}/{anuncio}/{data}/{hora} sem valor é
 * removida inteira — melhor sem a linha de origem do que com um buraco nela.
 */

import { customAnswers, type LeadField } from "./lead-fields";

/** { "<pergunta>": { "<resposta>": "frase" } } — chaves como a Meta manda. */
export type LeadFragments = Record<string, Record<string, string>>;

export type LeadForMessage = {
  nome: string | null;
  campaign_name: string | null;
  adset_name: string | null;
  ad_name: string | null;
  lead_created_at: string;
  field_data: LeadField[];
};

const OPTIONAL_LINE_VARS = ["campanha", "conjunto", "anuncio", "data", "hora"] as const;

const DATE = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "America/Sao_Paulo",
});
const TIME = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Sao_Paulo",
});

export function parseFragments(raw: unknown): LeadFragments {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: LeadFragments = {};
  for (const [question, answers] of Object.entries(value as Record<string, unknown>)) {
    if (!answers || typeof answers !== "object" || Array.isArray(answers)) continue;
    for (const [answer, text] of Object.entries(answers as Record<string, unknown>)) {
      if (typeof text !== "string" || !text.trim()) continue;
      (out[question] ??= {})[answer] = text.trim();
    }
  }
  return out;
}

function firstName(nome: string | null): string {
  const first = (nome ?? "").trim().split(/\s+/)[0] ?? "";
  if (!first) return "";
  return first.charAt(0).toLocaleUpperCase("pt-BR") + first.slice(1).toLocaleLowerCase("pt-BR");
}

/** Frases das respostas do lead, na ordem em que o formulário as mandou. */
export function answerPhrases(fields: LeadField[], fragments: LeadFragments): string[] {
  const out: string[] = [];
  for (const field of customAnswers(fields)) {
    const byAnswer = fragments[field.name];
    if (!byAnswer) continue;
    for (const value of field.values) {
      const phrase = byAnswer[value];
      if (phrase && !out.includes(phrase)) out.push(phrase);
    }
  }
  return out;
}

export function composeLeadMessage(
  template: string,
  fragments: LeadFragments,
  lead: LeadForMessage,
): string {
  const created = new Date(lead.lead_created_at);
  const valid = !Number.isNaN(created.getTime());
  const vars: Record<string, string> = {
    nome: firstName(lead.nome),
    respostas: answerPhrases(lead.field_data, fragments).join(" "),
    campanha: lead.campaign_name?.trim() ?? "",
    conjunto: lead.adset_name?.trim() ?? "",
    anuncio: lead.ad_name?.trim() ?? "",
    data: valid ? DATE.format(created) : "",
    hora: valid ? TIME.format(created) : "",
  };

  const lines = template.replace(/\r\n/g, "\n").split("\n");
  const kept = lines.filter(
    (line) => !OPTIONAL_LINE_VARS.some((v) => line.includes(`{${v}}`) && !vars[v]),
  );

  return kept
    .join("\n")
    .replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? vars[key] : match))
    .replace(/[ \t]+([,.!?])/g, "$1") // "Oi , tudo bem" quando falta o nome
    .replace(/[ \t]{2,}/g, " ") // {respostas} vazio
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Número no formato da Evolution: só dígitos, com DDI (55 quando vier sem). */
export function whatsappNumber(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  if (digits.length >= 12 && digits.length <= 15) return digits;
  return null;
}
