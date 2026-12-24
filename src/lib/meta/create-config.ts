/** Constantes da criação de campanha — sem `server-only`, a UI também usa. */

export type CampaignGoal = "sales" | "leads" | "traffic" | "whatsapp";

export const GOAL_OPTIONS: { id: CampaignGoal; label: string; hint: string }[] = [
  { id: "sales", label: "Vendas no site", hint: "Otimiza por compra. Precisa de pixel e do link do checkout." },
  { id: "leads", label: "Lead", hint: "Otimiza por lead: no site (pixel + link) ou em formulário instantâneo da Meta, que dá para criar aqui." },
  { id: "traffic", label: "Tráfego", hint: "Otimiza por clique no link. Só precisa do link." },
  { id: "whatsapp", label: "Mensagens", hint: "Otimiza por conversa iniciada. Escolha o destino: WhatsApp, Messenger e/ou Instagram." },
];

export const CTA_OPTIONS = [
  { id: "SHOP_NOW", label: "Comprar agora" },
  { id: "LEARN_MORE", label: "Saiba mais" },
  { id: "SIGN_UP", label: "Cadastre-se" },
  { id: "GET_OFFER", label: "Ver oferta" },
] as const;

export const CTA_IDS: string[] = CTA_OPTIONS.map((c) => c.id);

/** Lead em formulário instantâneo: o anúncio abre o formulário, não um site. */
export type LeadLocation = "website" | "instant_form";
/** volume = LEAD_GENERATION; quality = QUALITY_LEAD ("leads qualificados", exige CRM ligado na Meta). */
export type LeadGoal = "volume" | "quality";

/** Botões que a Meta aceita num anúncio de formulário instantâneo (doc Lead Ads › Create). */
export const LEAD_FORM_CTA_OPTIONS = [
  { id: "SIGN_UP", label: "Cadastre-se" },
  { id: "LEARN_MORE", label: "Saiba mais" },
  { id: "APPLY_NOW", label: "Inscreva-se" },
  { id: "GET_QUOTE", label: "Solicitar orçamento" },
  { id: "SUBSCRIBE", label: "Assinar" },
  { id: "DOWNLOAD", label: "Baixar" },
] as const;
export const LEAD_FORM_CTA_IDS: string[] = LEAD_FORM_CTA_OPTIONS.map((c) => c.id);

/** Link fixo do anúncio de formulário (a Meta só aceita este valor no link_data). */
export const LEAD_FORM_LINK = "https://fb.me/";

/** Perguntas prontas do formulário (tipos da Graph API, leadgen_forms). */
export const LEAD_FORM_STD_QUESTIONS = [
  { type: "FULL_NAME", label: "Nome completo" },
  { type: "EMAIL", label: "E-mail" },
  { type: "PHONE", label: "Telefone" },
  { type: "CITY", label: "Cidade" },
  { type: "STATE", label: "Estado" },
  { type: "JOB_TITLE", label: "Cargo" },
  { type: "COMPANY_NAME", label: "Empresa" },
] as const;
export const LEAD_FORM_STD_TYPES: string[] = LEAD_FORM_STD_QUESTIONS.map((q) => q.type);
export const LEAD_FORM_MAX_CUSTOM = 5;

/**
 * Parâmetros de URL aplicados em TODO anúncio criado pelo painel (campo
 * `url_tags` do criativo). A Meta troca as macros {{...}} no clique. O
 * utm_content termina no {{ad.id}}, que o webhook de compra extrai pelo último
 * pedaço numérico — é o que liga a venda ao anúncio.
 */
export const DEFAULT_URL_TAGS =
  "utm_source=Facebook&utm_campaign={{campaign.name}}|{{campaign.id}}&utm_medium={{adset.name}}|{{adset.id}}&utm_content={{ad.name}}|{{ad.id}}&utm_term={{placement}}";

/**
 * "Anúncios com vários anunciantes" DESMARCADO em todo criativo criado pelo
 * painel (a Meta deixa marcado por padrão).
 */
export const MULTI_ADVERTISER_OPT_OUT = { enroll_status: "OPT_OUT" } as const;

/** Destino das mensagens (objetivo "Mensagens"), como no Gerenciador da Meta. */
export type MessageDestination = "whatsapp" | "messenger" | "instagram";

export const MESSAGE_DESTINATIONS: { id: MessageDestination; label: string }[] = [
  { id: "whatsapp", label: "WhatsApp" },
  { id: "messenger", label: "Messenger" },
  { id: "instagram", label: "Instagram Direct" },
];

/** `destination_type` do conjunto para a combinação escolhida. */
export function messageDestinationType(dests: MessageDestination[]): string | null {
  const has = (d: MessageDestination) => dests.includes(d);
  const wa = has("whatsapp");
  const ms = has("messenger");
  const ig = has("instagram");
  if (wa && ms && ig) return "MESSAGING_INSTAGRAM_DIRECT_MESSENGER_WHATSAPP";
  if (ig && ms) return "MESSAGING_INSTAGRAM_DIRECT_MESSENGER";
  if (ig && wa) return "MESSAGING_INSTAGRAM_DIRECT_WHATSAPP";
  if (ms && wa) return "MESSAGING_MESSENGER_WHATSAPP";
  if (wa) return "WHATSAPP";
  if (ms) return "MESSENGER";
  if (ig) return "INSTAGRAM_DIRECT";
  return null;
}

/** Carrossel: a Meta aceita de 2 a 10 cartões. */
export const CAROUSEL_MIN_CARDS = 2;
export const CAROUSEL_MAX_CARDS = 10;

/**
 * Criativo dinâmico (ad set com is_dynamic_creative + asset_feed_spec) e Mídia
 * flexível (anúncio com creative_asset_groups_spec). Limites da doc da Meta:
 * até 10 imagens e 10 vídeos, até 5 textos principais e 5 títulos.
 * Mídia flexível só existe no objetivo Vendas (OUTCOME_SALES) pela API.
 */
export const MULTI_MEDIA_MAX = 10;
export const MULTI_TEXT_MAX = 5;
