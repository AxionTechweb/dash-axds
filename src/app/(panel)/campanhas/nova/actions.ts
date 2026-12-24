"use server";

import { revalidatePath } from "next/cache";

import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import {
  CAROUSEL_MAX_CARDS,
  CAROUSEL_MIN_CARDS,
  CTA_IDS,
  DEFAULT_URL_TAGS,
  GOAL_OPTIONS,
  LEAD_FORM_CTA_IDS,
  LEAD_FORM_MAX_CUSTOM,
  LEAD_FORM_STD_TYPES,
  MESSAGE_DESTINATIONS,
  MULTI_MEDIA_MAX,
  MULTI_TEXT_MAX,
  type CampaignGoal,
  type MessageDestination,
} from "@/lib/meta/create-config";
import {
  applyUrlTagsBatch,
  countUrlTagsStatus,
  createCampaign,
  createLeadForm,
  duplicateCampaign,
  listLeadForms,
  loadExistingPosts,
  uploadAdImage,
  type CarouselCard,
  type MediaItem,
  type CreativeInput,
  type ExistingPost,
  type LeadFormOption,
  type PostSource,
} from "@/lib/meta/create";
import { createAdminClient } from "@/lib/supabase/admin";

export type CreateState = {
  error?: string;
  ok?: string;
  campaignId?: string;
};

const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // limite de corpo da Vercel ~4,5 MB
const IMAGE_TYPES = ["image/jpeg", "image/png"];

async function requireArea() {
  const user = await getCurrentUser();
  if (!user) return { error: "Não autenticado." as const };
  const area = await getActiveArea();
  if (!area) return { error: "Nenhuma área ativa." as const };
  return { user, area };
}

async function audit(
  areaId: string,
  actorEmail: string | undefined,
  action: string,
  targetId: string | null,
  details: Record<string, unknown>,
) {
  try {
    await createAdminClient().from("audit_log").insert({
      area_id: areaId,
      actor_email: actorEmail ?? null,
      action,
      target_type: "meta_entity",
      target_id: targetId,
      details,
    });
  } catch {
    // auditoria nunca derruba a operação
  }
}

function text(formData: FormData, key: string, max: number): string {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

function money(formData: FormData, key: string): number {
  return Number(String(formData.get(key) ?? "").replace(/\./g, "").replace(",", "."));
}

/** Cria campanha + conjunto + criativo + anúncio do zero. */
export async function createCampaignAction(
  _prev: CreateState,
  formData: FormData,
): Promise<CreateState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const accountRowId = text(formData, "accountId", 64);
  const goal = text(formData, "goal", 20) as CampaignGoal;
  if (!GOAL_OPTIONS.some((g) => g.id === goal)) return { error: "Escolha o objetivo." };

  const campaignName = text(formData, "name", 150);
  if (!campaignName) return { error: "Dê um nome à campanha." };

  const dailyBudget = money(formData, "dailyBudget");
  if (!Number.isFinite(dailyBudget) || dailyBudget < 1) {
    return { error: "Informe um orçamento diário válido." };
  }

  const pageId = text(formData, "pageId", 40);
  if (!/^\d+$/.test(pageId)) return { error: "Escolha a página do Facebook." };

  const pixelId = text(formData, "pixelId", 40) || null;
  // Vendas pode converter no site (pixel + link) ou em app de mensagens.
  const conversionLocation = goal === "sales" && text(formData, "conversionLocation", 20) === "messages" ? "messages" : "website";
  const usesMessages = goal === "whatsapp" || conversionLocation === "messages";

  // Lead: no site (pixel + link) ou em formulário instantâneo (sem pixel nem link).
  const usesForm = goal === "leads" && text(formData, "leadLocation", 20) === "instant_form";
  const leadGoal = usesForm && text(formData, "leadGoal", 10) === "quality" ? "quality" : "volume";
  const leadFormId = usesForm ? text(formData, "leadFormId", 40) || null : null;
  if (usesForm && !/^\d+$/.test(leadFormId ?? "")) return { error: "Escolha ou crie o formulário instantâneo." };

  if (((goal === "sales" && !usesMessages) || (goal === "leads" && !usesForm)) && (!pixelId || !/^\d+$/.test(pixelId))) {
    return { error: "Escolha o pixel." };
  }

  const link = usesForm ? null : text(formData, "link", 1000) || null;
  if (!usesMessages && !usesForm) {
    if (!link || !/^https:\/\/[^\s]+$/i.test(link)) {
      return { error: "Informe o link de destino começando com https://" };
    }
  }

  const messageDestinations = formData
    .getAll("messageDest")
    .map(String)
    .filter((d): d is MessageDestination => MESSAGE_DESTINATIONS.some((m) => m.id === d));
  if (usesMessages && messageDestinations.length === 0) {
    return { error: "Escolha o destino das mensagens (WhatsApp, Messenger e/ou Instagram)." };
  }

  const whatsappNumber = text(formData, "whatsapp", 20).replace(/\D/g, "") || null;
  if (
    usesMessages &&
    messageDestinations.includes("whatsapp") &&
    (!whatsappNumber || whatsappNumber.length < 12)
  ) {
    return { error: "Informe o WhatsApp com DDI e DDD, ex.: 5511999998888." };
  }

  const instagramUserId = text(formData, "instagramUserId", 40) || null;
  if (usesMessages && messageDestinations.includes("instagram") && !/^\d+$/.test(instagramUserId ?? "")) {
    return { error: "A página escolhida não tem Instagram conectado. Conecte na Meta ou tire o Instagram." };
  }

  // Criativos: as imagens já subiram uma a uma (uploadAdImageAction); aqui só
  // chegam os hashes + textos, então não há limite de corpo da Vercel.
  let rawCreatives: unknown;
  try {
    rawCreatives = JSON.parse(String(formData.get("creatives") ?? "[]"));
  } catch {
    return { error: "Lista de criativos inválida." };
  }
  if (!Array.isArray(rawCreatives) || rawCreatives.length === 0) {
    return { error: "Adicione ao menos um criativo." };
  }

  const creatives: CreativeInput[] = [];
  for (const [index, raw] of rawCreatives.entries()) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const label = `Criativo ${index + 1}`;
    const clip = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

    const isHash = (value: string) => /^[a-f0-9]{16,64}$/i.test(value);
    const format: CreativeInput["format"] =
      item.format === "carousel" || item.format === "post" || item.format === "dynamic" || item.format === "flexible"
        ? item.format
        : "single";
    const imageHash = clip(item.imageHash, 100);
    const videoId = format === "single" ? clip(item.videoId, 40) || null : null;
    if (videoId && !/^\d+$/.test(videoId)) return { error: `${label}: vídeo inválido, envie de novo.` };
    const primaryText = clip(item.primaryText, 2000);
    const headline = clip(item.headline, 255);
    const cta = clip(item.cta, 30);
    if (!primaryText && (format === "single" || format === "carousel")) return { error: `${label}: escreva o texto principal.` };
    if (!usesMessages && !(usesForm ? LEAD_FORM_CTA_IDS : CTA_IDS).includes(cta)) return { error: `${label}: botão inválido.` };
    if (usesForm && (format === "post" || format === "dynamic" || format === "flexible")) {
      return { error: `${label}: com formulário instantâneo, use imagem, vídeo ou carrossel.` };
    }

    let post: CreativeInput["post"] = null;
    const cards: CarouselCard[] = [];
    const media: MediaItem[] = [];
    let texts: string[] = [];
    let headlines: string[] = [];
    if (format === "dynamic" || format === "flexible") {
      const name = format === "dynamic" ? "Criativo dinâmico" : "Mídia flexível";
      if (usesMessages) return { error: `${label}: ${name} só funciona com destino no site, não em mensagens.` };
      if (format === "flexible" && goal !== "sales") {
        return { error: `${label}: a Meta só aceita Mídia flexível no objetivo Vendas.` };
      }
      const rawMedia = Array.isArray(item.media) ? item.media : [];
      for (const rawItem of rawMedia.slice(0, MULTI_MEDIA_MAX * 2)) {
        const m = (rawItem ?? {}) as Record<string, unknown>;
        const hash = clip(m.imageHash, 100);
        const vid = clip(m.videoId, 40) || null;
        if (!isHash(hash) || (vid && !/^\d+$/.test(vid))) return { error: `${label}: mídia inválida, envie de novo.` };
        media.push({ imageHash: hash, videoId: vid });
      }
      const images = media.filter((m) => !m.videoId).length;
      if (media.length === 0) return { error: `${label}: envie ao menos uma imagem ou vídeo.` };
      if (images > MULTI_MEDIA_MAX || media.length - images > MULTI_MEDIA_MAX) {
        return { error: `${label}: no máximo ${MULTI_MEDIA_MAX} imagens e ${MULTI_MEDIA_MAX} vídeos.` };
      }
      const list = (value: unknown, max: number) =>
        (Array.isArray(value) ? value : []).map((v) => clip(v, max)).filter(Boolean);
      texts = list(item.texts, 1024).slice(0, MULTI_TEXT_MAX);
      headlines = list(item.headlines, 255).slice(0, MULTI_TEXT_MAX);
      if (texts.length === 0) return { error: `${label}: escreva ao menos um texto principal.` };
      if (headlines.length === 0) return { error: `${label}: escreva ao menos um título.` };
    } else if (format === "post") {
      const raw = (item.post ?? {}) as Record<string, unknown>;
      const postId = clip(raw.id, 80);
      if (raw.source === "facebook") {
        // O post precisa ser da página escolhida: "<pageId>_<postId>".
        if (!new RegExp(`^${pageId}_\\d+$`).test(postId)) {
          return { error: `${label}: escolha de novo o post (ele é de outra página).` };
        }
        post = { source: "facebook", id: postId };
      } else if (raw.source === "instagram") {
        if (!/^\d+$/.test(postId)) return { error: `${label}: escolha o post do Instagram.` };
        post = { source: "instagram", id: postId };
      } else {
        return { error: `${label}: escolha o post.` };
      }
    } else if (format === "carousel") {
      const rawCards = Array.isArray(item.cards) ? item.cards : [];
      if (rawCards.length < CAROUSEL_MIN_CARDS || rawCards.length > CAROUSEL_MAX_CARDS) {
        return { error: `${label}: o carrossel precisa de ${CAROUSEL_MIN_CARDS} a ${CAROUSEL_MAX_CARDS} cartões.` };
      }
      for (const [cardIndex, rawCard] of rawCards.entries()) {
        const card = (rawCard ?? {}) as Record<string, unknown>;
        const cardLabel = `${label}, cartão ${cardIndex + 1}`;
        const cardHash = clip(card.imageHash, 100);
        const cardHeadline = clip(card.headline, 255);
        const cardLink = clip(card.link, 1000) || null;
        if (!isHash(cardHash)) return { error: `${cardLabel}: envie a imagem.` };
        if (!cardHeadline) return { error: `${cardLabel}: escreva o título.` };
        if (cardLink && !/^https:\/\/[^\s]+$/i.test(cardLink)) {
          return { error: `${cardLabel}: o link precisa começar com https://` };
        }
        cards.push({
          imageHash: cardHash,
          headline: cardHeadline,
          description: clip(card.description, 255),
          link: cardLink,
        });
      }
    } else {
      if (!isHash(imageHash)) return { error: `${label}: envie ${videoId ? "o vídeo" : "a imagem"}.` };
      if (!headline) return { error: `${label}: escreva o título.` };
    }

    creatives.push({
      format,
      imageHash,
      videoId,
      primaryText,
      headline,
      cta,
      cards,
      post,
      media,
      texts,
      headlines,
      adName: clip(item.adName, 150) || `${campaignName} - ${index + 1}`,
    });
  }

  const ageMin = Number(formData.get("ageMin") ?? 18);
  const ageMax = Number(formData.get("ageMax") ?? 65);
  if (!(ageMin >= 18 && ageMax <= 65 && ageMin <= ageMax)) {
    return { error: "Idade deve ficar entre 18 e 65, com mínimo menor que o máximo." };
  }

  const gender = text(formData, "gender", 10);
  if (!["all", "male", "female"].includes(gender)) return { error: "Gênero inválido." };

  const active = formData.get("active") === "on";
  if (active && formData.get("confirmActive") !== "yes") {
    return { error: "Confirme a ativação imediata." };
  }

  const result = await createCampaign({
    areaId: ctx.area.id,
    accountRowId,
    goal,
    campaignName,
    dailyBudget,
    active,
    pageId,
    pixelId,
    whatsappNumber: messageDestinations.includes("whatsapp") ? whatsappNumber : null,
    messageDestinations,
    conversionLocation,
    leadLocation: usesForm ? "instant_form" : "website",
    leadGoal,
    leadFormId,
    instagramUserId: messageDestinations.includes("instagram") ? instagramUserId : null,
    link,
    countries: ["BR"],
    ageMin,
    ageMax,
    gender: gender as "all" | "male" | "female",
    creatives,
  });

  await audit(ctx.area.id, ctx.user.email, "meta.create_campaign", result.ok ? result.campaignId : null, {
    goal,
    ...(usesForm ? { leadLocation: "instant_form", leadGoal, leadFormId } : {}),
    name: campaignName,
    dailyBudget,
    active,
    creatives: creatives.length,
    ok: result.ok,
    error: result.ok ? null : result.error,
  });

  if (!result.ok) return { error: result.error };

  revalidatePath("/campanhas");
  const summary = `${result.adIds.length} anúncio(s)${result.adSetIds.length > 1 ? ` em ${result.adSetIds.length} conjuntos` : ""}`;
  const skippedNote = result.skipped.length
    ? ` Ficaram de fora ${result.skipped.length} criativo(s) com erro: ${result.skipped
        .slice(0, 5)
        .map((s) => `${s.name} (${s.error})`)
        .join("; ")}${result.skipped.length > 5 ? "…" : ""}.`
    : "";
  return {
    ok:
      (active
        ? `Campanha criada e ATIVA com ${summary} (a Meta ainda analisa os anúncios antes de entregar).`
        : `Campanha criada PAUSADA com ${summary}. Revise e ative em Campanhas.`) + skippedNote,
    campaignId: result.campaignId,
  };
}

export type UploadImageState = { hash?: string; error?: string };

/**
 * Sobe UMA imagem para a biblioteca da conta e devolve o hash. O formulário
 * chama uma vez por criativo — cada chamada fica abaixo do limite de corpo da
 * Vercel (~4,5 MB), então o número de criativos não tem teto.
 */
export async function uploadAdImageAction(formData: FormData): Promise<UploadImageState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const accountRowId = text(formData, "accountId", 64);
  const file = formData.get("image");
  if (!(file instanceof File) || file.size === 0) return { error: "Envie a imagem do anúncio." };
  if (!IMAGE_TYPES.includes(file.type)) return { error: "A imagem deve ser JPG ou PNG." };
  if (file.size > MAX_IMAGE_BYTES) return { error: "A imagem passa de 4 MB. Comprima e tente de novo." };

  const upload = await uploadAdImage(ctx.area.id, accountRowId, file);
  if (!upload.ok) return { error: upload.error };
  return { hash: upload.hash };
}

export type PostsState =
  | { posts: ExistingPost[]; after: string | null; error?: undefined }
  | { error: string; posts?: undefined; after?: undefined };

/** Lista posts da página (ou do Instagram dela) para "Usar post existente". */
export async function loadPostsAction(
  accountId: string,
  pageId: string,
  source: PostSource,
  after: string | null,
): Promise<PostsState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error ?? "Não autenticado." };
  if (!/^\d+$/.test(pageId)) return { error: "Escolha a página do Facebook." };
  if (source !== "facebook" && source !== "instagram") return { error: "Origem inválida." };
  const cursor = after && /^[\w=-]{1,400}$/.test(after) ? after : null;
  const result = await loadExistingPosts(ctx.area.id, String(accountId).slice(0, 64), pageId, source, cursor);
  if (!result.ok) return { error: result.error };
  return { posts: result.posts, after: result.after };
}

/** Duplica uma campanha existente (cópia profunda) com novo nome/orçamento. */
export async function duplicateCampaignAction(
  _prev: CreateState,
  formData: FormData,
): Promise<CreateState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const accountRowId = text(formData, "accountId", 64);
  const sourceCampaignId = text(formData, "sourceId", 40);
  if (!/^\d+$/.test(sourceCampaignId)) return { error: "Escolha a campanha de origem." };

  const newName = text(formData, "name", 150);
  if (!newName) return { error: "Dê um nome à cópia." };

  const budgetRaw = text(formData, "dailyBudget", 20);
  let dailyBudget: number | null = null;
  if (budgetRaw) {
    dailyBudget = money(formData, "dailyBudget");
    if (!Number.isFinite(dailyBudget) || dailyBudget < 1) {
      return { error: "Orçamento inválido." };
    }
  }

  const active = formData.get("active") === "on";
  if (active && formData.get("confirmActive") !== "yes") {
    return { error: "Confirme a ativação imediata." };
  }

  const result = await duplicateCampaign({
    areaId: ctx.area.id,
    accountRowId,
    sourceCampaignId,
    newName,
    dailyBudget,
    active,
  });

  await audit(ctx.area.id, ctx.user.email, "meta.duplicate_campaign", result.ok ? result.campaignId : null, {
    source: sourceCampaignId,
    name: newName,
    dailyBudget,
    active,
    ok: result.ok,
    error: result.ok ? null : result.error,
  });

  if (!result.ok) return { error: result.error };

  revalidatePath("/campanhas");
  return {
    ok: `${active ? "Cópia criada e ATIVA" : "Cópia criada PAUSADA"}.${result.warning ? ` Atenção: ${result.warning}.` : ""}`,
    campaignId: result.campaignId,
  };
}

/* ------------------------------------------- parâmetros de URL nos existentes */

export type UrlTagsStatus = { total?: number; missing?: number; error?: string };

export async function urlTagsStatusAction(accountId: string): Promise<UrlTagsStatus> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };
  const result = await countUrlTagsStatus(ctx.area.id, accountId, DEFAULT_URL_TAGS);
  if (!result.ok) return { error: result.error };
  return { total: result.total, missing: result.missing };
}

export type UrlTagsBatchState = {
  error?: string;
  updated?: number;
  failed?: { adId: string; name: string; error: string }[];
  remaining?: number;
};

/** Um lote (até 15 anúncios) — a tela chama de novo até remaining = 0. */
export async function applyUrlTagsBatchAction(
  accountId: string,
  skip: string[],
): Promise<UrlTagsBatchState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const result = await applyUrlTagsBatch(ctx.area.id, accountId, DEFAULT_URL_TAGS, 15, skip.slice(0, 2000));
  if (!result.ok) return { error: result.error };

  if (result.updated > 0 || result.failed.length > 0) {
    await audit(ctx.area.id, ctx.user.email, "meta.apply_url_tags", null, {
      updated: result.updated,
      failed: result.failed.map((f) => f.adId),
    });
  }
  if (result.updated > 0) revalidatePath("/campanhas");

  return { updated: result.updated, failed: result.failed, remaining: result.remaining };
}

/* ------------------------------------------------- formulários instantâneos */

export async function listLeadFormsAction(
  accountId: string,
  pageId: string,
): Promise<{ forms?: LeadFormOption[]; error?: string }> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };
  if (!/^\d+$/.test(pageId)) return { error: "Escolha a página." };
  const r = await listLeadForms(ctx.area.id, String(accountId).slice(0, 64), pageId);
  return r.ok ? { forms: r.forms } : { error: r.error };
}

export type LeadFormDraft = {
  name: string;
  higherIntent: boolean;
  introTitle: string;
  introText: string;
  standard: string[];
  custom: { label: string; options: string }[];
  privacyUrl: string;
  privacyText: string;
  thanksTitle: string;
  thanksBody: string;
  thanksButton: string;
  thanksUrl: string;
};

export async function createLeadFormAction(
  accountId: string,
  pageId: string,
  draft: LeadFormDraft,
): Promise<{ id?: string; name?: string; error?: string }> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };
  if (!/^\d+$/.test(pageId)) return { error: "Escolha a página." };
  const clip = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
  const https = (v: string) => /^https:\/\/[^\s]+$/i.test(v);

  const name = clip(draft?.name, 100);
  if (!name) return { error: "Dê um nome ao formulário." };
  const standard = (Array.isArray(draft?.standard) ? draft.standard : [])
    .map(String)
    .filter((t, i, all) => LEAD_FORM_STD_TYPES.includes(t) && all.indexOf(t) === i);
  const custom = (Array.isArray(draft?.custom) ? draft.custom : [])
    .slice(0, LEAD_FORM_MAX_CUSTOM)
    .map((q) => ({
      label: clip(q?.label, 300),
      options: String(q?.options ?? "")
        .split(/[\n;]+/)
        .map((o) => o.trim().slice(0, 80))
        .filter(Boolean)
        .slice(0, 20),
    }))
    .filter((q) => q.label);
  if (standard.length + custom.length === 0) return { error: "Escolha ao menos uma pergunta." };
  if (custom.some((q) => q.options.length === 1)) return { error: "Pergunta de múltipla escolha precisa de 2 opções ou mais (ou nenhuma, para resposta livre)." };

  const privacyUrl = clip(draft?.privacyUrl, 500);
  const privacyText = clip(draft?.privacyText, 70) || "Política de privacidade";
  if (!https(privacyUrl)) return { error: "A Meta exige o link da política de privacidade (https://...)." };
  const thanksUrl = clip(draft?.thanksUrl, 500);
  if (!https(thanksUrl)) return { error: "Informe o link do botão da tela final (https://...)." };
  const introTitle = clip(draft?.introTitle, 60);
  const introText = clip(draft?.introText, 500);

  const r = await createLeadForm(ctx.area.id, String(accountId).slice(0, 64), pageId, {
    name,
    higherIntent: Boolean(draft?.higherIntent),
    intro: introTitle && introText ? { title: introTitle, text: introText } : null,
    standard,
    custom,
    privacyUrl,
    privacyText,
    thanks: {
      title: clip(draft?.thanksTitle, 60) || "Obrigado!",
      body: clip(draft?.thanksBody, 160) || "Recebemos seus dados e vamos falar com você em breve.",
      buttonText: clip(draft?.thanksButton, 30) || "Visitar site",
      url: thanksUrl,
    },
  });
  await audit(ctx.area.id, ctx.user.email, "meta.create_lead_form", r.ok ? r.id : null, {
    pageId,
    name,
    perguntas: standard.length + custom.length,
    ok: r.ok,
    ...(r.ok ? {} : { error: r.error }),
  });
  return r.ok ? { id: r.id, name } : { error: r.error };
}
