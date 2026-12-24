import "server-only";

import { getAdAccounts, type AdAccount } from "./client";
import { META_GRAPH_BASE } from "./config";
import {
  DEFAULT_URL_TAGS,
  LEAD_FORM_LINK,
  MULTI_ADVERTISER_OPT_OUT,
  messageDestinationType,
  type CampaignGoal,
  type LeadGoal,
  type LeadLocation,
  type MessageDestination,
} from "./create-config";

/**
 * CRIAÇÃO de campanhas na Marketing API (campanha → conjunto → criativo → anúncio)
 * e duplicação de campanhas existentes. Exige token com `ads_management`.
 *
 * Mesmas regras de `write.ts`: nunca envia eventos de conversão; toda chamada
 * vem de uma Server Action que checou a sessão, confirmou com o usuário e
 * registra em audit_log. Se um passo falha no meio, a campanha criada até ali é
 * apagada — nunca fica lixo pela metade na conta.
 */

type Resolved = { account: AdAccount; token: string; actId: string } | { error: string };

async function resolveAccount(areaId: string, accountRowId: string): Promise<Resolved> {
  const accounts = await getAdAccounts(areaId);
  const account = accounts.find((a) => a.id === accountRowId);
  if (!account) return { error: "Conta de anúncio não encontrada." };
  if (!account.ads_token) return { error: "Token da conta não configurado." };
  const actId = account.ad_account_id.startsWith("act_")
    ? account.ad_account_id
    : `act_${account.ad_account_id}`;
  return { account, token: account.ads_token, actId };
}

type GraphResult<T> = { ok: true; data: T } | { ok: false; error: string };

type GraphErrorBody = {
  error?: { message?: string; error_user_title?: string; error_user_msg?: string };
};

function graphError(body: GraphErrorBody | null, status: number): string {
  const e = body?.error;
  return e?.error_user_msg ?? e?.message ?? `HTTP ${status}`;
}

async function graphGet<T>(
  path: string,
  token: string,
  params: Record<string, string> = {},
): Promise<GraphResult<T>> {
  const qs = new URLSearchParams({ ...params, access_token: token });
  try {
    const response = await fetch(`${META_GRAPH_BASE}/${path}?${qs}`, { cache: "no-store" });
    const body = (await response.json().catch(() => null)) as (T & GraphErrorBody) | null;
    if (!response.ok || !body) return { ok: false, error: graphError(body, response.status) };
    return { ok: true, data: body };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "falha na requisição" };
  }
}

/** GET de uma lista seguindo a paginação da Meta até o fim (sem teto de 100). */
async function graphGetAll<T>(
  path: string,
  token: string,
  params: Record<string, string>,
  maxPages = 50,
): Promise<GraphResult<{ data: T[] }>> {
  const all: T[] = [];
  let after: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const result = await graphGet<{ data?: T[]; paging?: { cursors?: { after?: string }; next?: string } }>(
      path,
      token,
      after ? { ...params, after } : params,
    );
    if (!result.ok) return page === 0 ? result : { ok: true, data: { data: all } };
    all.push(...(result.data.data ?? []));
    after = result.data.paging?.cursors?.after;
    if (!result.data.paging?.next || !after) break;
  }
  return { ok: true, data: { data: all } };
}

async function graphPost<T>(
  path: string,
  token: string,
  body: Record<string, unknown> | FormData,
): Promise<GraphResult<T>> {
  try {
    const isForm = body instanceof FormData;
    if (isForm) body.set("access_token", token);

    const response = await fetch(`${META_GRAPH_BASE}/${path}`, {
      method: "POST",
      headers: isForm ? undefined : { "Content-Type": "application/json" },
      body: isForm ? body : JSON.stringify({ ...body, access_token: token }),
      cache: "no-store",
    });
    const payload = (await response.json().catch(() => null)) as (T & GraphErrorBody) | null;
    if (!response.ok || !payload) {
      return { ok: false, error: graphError(payload, response.status) };
    }
    return { ok: true, data: payload };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "falha na requisição" };
  }
}

async function graphDelete(id: string, token: string): Promise<void> {
  try {
    await fetch(`${META_GRAPH_BASE}/${id}?${new URLSearchParams({ access_token: token })}`, {
      method: "DELETE",
      cache: "no-store",
    });
  } catch {
    // limpeza de melhor esforço
  }
}

/* ------------------------------------------------------------ ativos da conta */

/** Só aceita https (a URL vem da Meta, mas vai parar num <img> do painel). */
function safePictureUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export type AccountAssets = {
  /** instagram = conta do IG ligada à página (destino Instagram Direct). */
  pages: {
    id: string;
    name: string;
    /** Foto de perfil da página (URL do CDN da Meta, expira; não guardar). */
    picture: string | null;
    instagram: { id: string; username: string | null } | null;
  }[];
  pixels: { id: string; name: string }[];
  campaigns: { id: string; name: string; status: string; dailyBudget: number | null }[];
  currency: string | null;
  error: string | null;
};

/** Páginas, pixels e campanhas existentes da conta — alimentam os selects. */
export async function loadAccountAssets(
  areaId: string,
  accountRowId: string,
): Promise<AccountAssets> {
  const empty: AccountAssets = { pages: [], pixels: [], campaigns: [], currency: null, error: null };
  const resolved = await resolveAccount(areaId, accountRowId);
  if ("error" in resolved) return { ...empty, error: resolved.error };

  const { token, actId, account } = resolved;
  type Edge<T> = { data?: T[] };

  type PageEdge = Edge<{
    id: string;
    name: string;
    picture?: { data?: { url?: string } };
    instagram_business_account?: { id: string; username?: string };
  }>;
  // Com a foto e a conta do Instagram de cada página; se o token não puder ler o
  // IG, cai para foto + id/nome e, por último, só id/nome (senão a lista sumiria).
  const pageFieldSets = [
    "id,name,picture.width(64).height(64){url},instagram_business_account{id,username}",
    "id,name,picture.width(64).height(64){url}",
    "id,name",
  ];
  const fromEdge = async (edge: string) => {
    let last: GraphResult<PageEdge> | null = null;
    for (const fields of pageFieldSets) {
      last = await graphGet<PageEdge>(edge, token, { fields, limit: "100" });
      if (last.ok) return last;
    }
    return last as GraphResult<PageEdge>;
  };
  // promote_pages às vezes volta vazio para usuário do sistema mesmo com a página
  // atribuída a ele. Aí juntamos as páginas do próprio token (/me/accounts) e as do
  // portfólio dono da conta (próprias e de clientes), sem repetir.
  const loadPages = async (): Promise<GraphResult<PageEdge>> => {
    const promote = await fromEdge(`${actId}/promote_pages`);
    if (promote.ok && (promote.data.data ?? []).length > 0) return promote;

    const edges = ["me/accounts"];
    const biz = await graphGet<{ business?: { id: string } }>(actId, token, { fields: "business{id}" });
    if (biz.ok && biz.data.business?.id) {
      edges.push(`${biz.data.business.id}/owned_pages`, `${biz.data.business.id}/client_pages`);
    }
    const results = await Promise.all(edges.map(fromEdge));
    const seen = new Set<string>();
    const merged: NonNullable<PageEdge["data"]> = [];
    for (const r of results) {
      if (!r.ok) continue;
      for (const p of r.data.data ?? []) {
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        merged.push(p);
      }
    }
    if (merged.length > 0) return { ok: true, data: { data: merged } };
    return promote;
  };

  const [pages, pixels, campaigns] = await Promise.all([
    loadPages(),
    graphGet<Edge<{ id: string; name: string }>>(`${actId}/adspixels`, token, {
      fields: "id,name",
      limit: "100",
    }),
    graphGetAll<{ id: string; name: string; effective_status: string; daily_budget?: string }>(
      `${actId}/campaigns`,
      token,
      {
        fields: "id,name,effective_status,daily_budget",
        limit: "200",
        effective_status: JSON.stringify(["ACTIVE", "PAUSED"]),
      },
    ),
  ]);

  const errors = [pages, pixels, campaigns].flatMap((r) => (r.ok ? [] : [r.error]));

  return {
    pages: pages.ok
      ? (pages.data.data ?? []).map((p) => ({
          id: p.id,
          name: p.name,
          picture: safePictureUrl(p.picture?.data?.url),
          instagram: p.instagram_business_account
            ? { id: p.instagram_business_account.id, username: p.instagram_business_account.username ?? null }
            : null,
        }))
      : [],
    pixels: pixels.ok ? (pixels.data.data ?? []) : [],
    campaigns: campaigns.ok
      ? (campaigns.data.data ?? []).map((c) => ({
          id: c.id,
          name: c.name,
          status: c.effective_status,
          dailyBudget: c.daily_budget ? Number(c.daily_budget) / 100 : null,
        }))
      : [],
    currency: account.currency,
    error: errors.length > 0 ? errors[0] : null,
  };
}

/* ------------------------------------------------------------ posts existentes */

export type PostSource = "facebook" | "instagram";

export type ExistingPost = {
  /** Facebook: id do post "<pageId>_<postId>"; Instagram: id da mídia. */
  id: string;
  caption: string;
  picture: string | null;
  permalink: string | null;
  createdAt: string | null;
  /** Foto, Vídeo, Carrossel, Texto… (rótulo pronto para a tela). */
  mediaType: string | null;
  /** Feed, Reels, Story… quando a Meta informa. */
  origin: string | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
};

function mediaLabel(type: string | undefined | null): string | null {
  if (!type) return null;
  const t = type.toLowerCase();
  if (t.includes("video") || t === "reels") return "Vídeo";
  if (t.includes("album") || t.includes("carousel")) return "Carrossel";
  if (t.includes("photo") || t === "image" || t.includes("picture")) return "Foto";
  if (t === "share" || t.includes("link")) return "Link";
  return type;
}

export type PostsPage = { ok: true; posts: ExistingPost[]; after: string | null } | { ok: false; error: string };

/** Conta do Instagram ligada à página, lida na Meta (nunca vem do navegador). */
async function pageInstagramId(pageId: string, token: string): Promise<string | null> {
  const r = await graphGet<{ instagram_business_account?: { id: string } }>(pageId, token, {
    fields: "instagram_business_account",
  });
  return r.ok ? (r.data.instagram_business_account?.id ?? null) : null;
}

/** Token da página (algumas leituras de post só funcionam com ele). */
async function pageToken(pageId: string, token: string): Promise<string | null> {
  const r = await graphGet<{ access_token?: string }>(pageId, token, { fields: "access_token" });
  return r.ok ? (r.data.access_token ?? null) : null;
}

/**
 * Posts publicados da Página do Facebook ou do Instagram ligado a ela, para
 * virar anúncio ("Usar post existente"). Só leitura. Tenta com o token da conta
 * de anúncio e, se a Meta recusar, com o token da própria página.
 */
export async function loadExistingPosts(
  areaId: string,
  accountRowId: string,
  pageId: string,
  source: PostSource,
  after: string | null,
): Promise<PostsPage> {
  const resolved = await resolveAccount(areaId, accountRowId);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const { token } = resolved;

  type Paged<T> = { data?: T[]; paging?: { cursors?: { after?: string }; next?: string } };
  const withFallback = async <T>(path: string, params: Record<string, string>) => {
    const first = await graphGet<Paged<T>>(path, token, params);
    if (first.ok) return first;
    const pt = await pageToken(pageId, token);
    return pt ? graphGet<Paged<T>>(path, pt, params) : first;
  };
  const cursor = (p: Paged<unknown>) => (p.paging?.next ? (p.paging.cursors?.after ?? null) : null);
  const base: Record<string, string> = { limit: "24", ...(after ? { after } : {}) };

  if (source === "facebook") {
    type FbPost = {
      id: string;
      message?: string;
      story?: string;
      full_picture?: string;
      permalink_url?: string;
      created_time?: string;
      status_type?: string;
      attachments?: { data?: { media_type?: string; type?: string }[] };
      likes?: { summary?: { total_count?: number } };
      comments?: { summary?: { total_count?: number } };
      shares?: { count?: number };
    };
    const basic = "id,message,story,full_picture,permalink_url,created_time,status_type,attachments{media_type,type}";
    // Com curtidas/comentários; se a Meta recusar esses campos, segue sem eles.
    let r = await withFallback<FbPost>(`${pageId}/published_posts`, {
      ...base,
      fields: `${basic},likes.summary(true).limit(0),comments.summary(true).limit(0),shares`,
    });
    if (!r.ok) r = await withFallback<FbPost>(`${pageId}/published_posts`, { ...base, fields: basic });
    if (!r.ok) return { ok: false, error: `Posts da página: ${r.error}` };
    return {
      ok: true,
      after: cursor(r.data),
      posts: (r.data.data ?? []).map((p) => {
        const att = p.attachments?.data?.[0];
        return {
          id: p.id,
          caption: (p.message ?? p.story ?? "").slice(0, 300),
          picture: safePictureUrl(p.full_picture),
          permalink: safePictureUrl(p.permalink_url),
          createdAt: p.created_time ?? null,
          mediaType: mediaLabel(att?.media_type ?? att?.type) ?? (p.full_picture ? "Foto" : "Texto"),
          origin: "Feed",
          likes: p.likes?.summary?.total_count ?? null,
          comments: p.comments?.summary?.total_count ?? null,
          shares: p.shares?.count ?? (p.likes ? 0 : null),
        };
      }),
    };
  }

  const igId = await pageInstagramId(pageId, token);
  if (!igId) return { ok: false, error: "Esta página não tem Instagram conectado (ou o token não consegue lê-lo)." };
  type IgMedia = {
    id: string;
    caption?: string;
    media_type?: string;
    media_url?: string;
    thumbnail_url?: string;
    permalink?: string;
    timestamp?: string;
    media_product_type?: string;
    like_count?: number;
    comments_count?: number;
  };
  const igBasic = "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp";
  let r = await withFallback<IgMedia>(`${igId}/media`, {
    ...base,
    fields: `${igBasic},media_product_type,like_count,comments_count`,
  });
  if (!r.ok) r = await withFallback<IgMedia>(`${igId}/media`, { ...base, fields: igBasic });
  if (!r.ok) return { ok: false, error: `Posts do Instagram: ${r.error}` };
  return {
    ok: true,
    after: cursor(r.data),
    posts: (r.data.data ?? []).map((m) => ({
      id: m.id,
      caption: (m.caption ?? "").slice(0, 300),
      picture: safePictureUrl(m.media_type === "VIDEO" ? m.thumbnail_url : m.media_url),
      permalink: safePictureUrl(m.permalink),
      createdAt: m.timestamp ?? null,
      mediaType: mediaLabel(m.media_type),
      origin: m.media_product_type === "REELS" ? "Reels" : m.media_product_type === "STORY" ? "Story" : "Feed",
      likes: m.like_count ?? null,
      comments: m.comments_count ?? null,
      shares: null,
    })),
  };
}

/* --------------------------------------------------------------------- imagem */

export async function uploadAdImage(
  areaId: string,
  accountRowId: string,
  file: File,
): Promise<{ ok: true; hash: string } | { ok: false; error: string }> {
  const resolved = await resolveAccount(areaId, accountRowId);
  if ("error" in resolved) return { ok: false, error: resolved.error };

  const form = new FormData();
  form.set("filename", file, file.name);

  const result = await graphPost<{ images?: Record<string, { hash?: string }> }>(
    `${resolved.actId}/adimages`,
    resolved.token,
    form,
  );
  if (!result.ok) return { ok: false, error: result.error };

  const hash = Object.values(result.data.images ?? {})[0]?.hash;
  if (!hash) return { ok: false, error: "A Meta não devolveu o hash da imagem." };
  return { ok: true, hash };
}

/* ---------------------------------------------------------------------- vídeo */

/** Maior vídeo aceito pelo painel (a Meta aceita até 4 GB; subimos em partes). */
export const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;
/** Maior parte que a rota aceita numa requisição (o Worker guarda a parte em memória). */
export const MAX_VIDEO_CHUNK_BYTES = 95 * 1024 * 1024;

export type VideoUploadStep =
  | { ok: true; videoId: string | null; sessionId: string | null; start: number; end: number }
  | { ok: false; error: string };

type VideoPhaseResponse = {
  video_id?: string;
  upload_session_id?: string;
  start_offset?: string;
  end_offset?: string;
  success?: boolean;
};

/**
 * Upload em partes da Meta (`/act_x/advideos`, upload_phase start → transfer →
 * finish). A Meta decide o tamanho de cada parte (start/end_offset); o navegador
 * manda exatamente aquele pedaço do arquivo, então o vídeo nunca passa inteiro
 * por uma requisição só.
 */
export async function videoUploadStart(
  areaId: string,
  accountRowId: string,
  fileSize: number,
): Promise<VideoUploadStep> {
  const resolved = await resolveAccount(areaId, accountRowId);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const form = new FormData();
  form.set("upload_phase", "start");
  form.set("file_size", String(fileSize));
  const r = await graphPost<VideoPhaseResponse>(`${resolved.actId}/advideos`, resolved.token, form);
  if (!r.ok) return { ok: false, error: r.error };
  if (!r.data.video_id || !r.data.upload_session_id) {
    return { ok: false, error: "A Meta não abriu o envio do vídeo." };
  }
  return {
    ok: true,
    videoId: r.data.video_id,
    sessionId: r.data.upload_session_id,
    start: Number(r.data.start_offset ?? 0),
    end: Number(r.data.end_offset ?? 0),
  };
}

export async function videoUploadTransfer(
  areaId: string,
  accountRowId: string,
  sessionId: string,
  start: number,
  chunk: Blob,
): Promise<VideoUploadStep> {
  const resolved = await resolveAccount(areaId, accountRowId);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const form = new FormData();
  form.set("upload_phase", "transfer");
  form.set("upload_session_id", sessionId);
  form.set("start_offset", String(start));
  form.set("video_file_chunk", chunk, "chunk");
  const r = await graphPost<VideoPhaseResponse>(`${resolved.actId}/advideos`, resolved.token, form);
  if (!r.ok) return { ok: false, error: r.error };
  return {
    ok: true,
    videoId: null,
    sessionId,
    start: Number(r.data.start_offset ?? 0),
    end: Number(r.data.end_offset ?? 0),
  };
}

export async function videoUploadFinish(
  areaId: string,
  accountRowId: string,
  sessionId: string,
  title: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const resolved = await resolveAccount(areaId, accountRowId);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const form = new FormData();
  form.set("upload_phase", "finish");
  form.set("upload_session_id", sessionId);
  form.set("title", title.slice(0, 200));
  const r = await graphPost<VideoPhaseResponse>(`${resolved.actId}/advideos`, resolved.token, form);
  if (!r.ok) return { ok: false, error: r.error };
  if (r.data.success === false) return { ok: false, error: "A Meta não concluiu o envio do vídeo." };
  return { ok: true };
}

/**
 * Espera a Meta terminar de processar o vídeo (o criativo falha antes disso).
 * Devolve null quando está pronto, ou a mensagem de erro/tempo esgotado.
 */
async function waitVideoReady(videoId: string, token: string, maxMs = 150_000): Promise<string | null> {
  const deadline = Date.now() + maxMs;
  let delay = 2_000;
  for (;;) {
    const r = await graphGet<{ status?: { video_status?: string } }>(videoId, token, { fields: "status" });
    if (!r.ok) return r.error;
    const status = r.data.status?.video_status;
    if (status === "ready") return null;
    if (status === "error") return "a Meta não conseguiu processar o vídeo (formato ou arquivo com problema)";
    if (Date.now() + delay > deadline) {
      return "a Meta ainda está processando o vídeo; tente criar de novo em alguns minutos";
    }
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(delay + 2_000, 8_000);
  }
}

/* ------------------------------------------- criativo dinâmico / mídia flexível */

/** asset_feed_spec do criativo dinâmico (doc da Meta: Dynamic Creative). */
export function dynamicAssetFeed(item: CreativeInput, link: string | null): Record<string, unknown> {
  const images = item.media.filter((m) => !m.videoId);
  const videos = item.media.filter((m) => m.videoId);
  const format = images.length && videos.length ? "AUTOMATIC_FORMAT" : videos.length ? "SINGLE_VIDEO" : "SINGLE_IMAGE";
  return {
    images: images.map((m) => ({ hash: m.imageHash })),
    videos: videos.map((m) => ({ video_id: m.videoId, thumbnail_hash: m.imageHash })),
    bodies: item.texts.map((text) => ({ text })),
    titles: item.headlines.map((text) => ({ text })),
    link_urls: [{ website_url: link }],
    call_to_action_types: [item.cta],
    ad_formats: [format],
  };
}

/** creative_asset_groups_spec da mídia flexível (doc da Meta: Flexible ad format). */
export function flexibleGroups(item: CreativeInput, link: string | null): Record<string, unknown> {
  return {
    groups: [
      {
        images: item.media.filter((m) => !m.videoId).map((m) => ({ hash: m.imageHash })),
        videos: item.media
          .filter((m) => m.videoId)
          .map((m) => ({ video_id: m.videoId, image_hash: m.imageHash })),
        texts: [
          ...item.texts.map((text) => ({ text, text_type: "primary_text" })),
          ...item.headlines.map((text) => ({ text, text_type: "headline" })),
        ],
        call_to_action: { type: item.cta, value: { link } },
      },
    ],
  };
}

/* -------------------------------------------------------------- criar campanha */

export type CreateCampaignInput = {
  areaId: string;
  accountRowId: string;
  goal: CampaignGoal;
  campaignName: string;
  /** Orçamento diário da CAMPANHA (CBO), em unidade de moeda (convertido para centavos aqui). */
  dailyBudget: number;
  /** true = cria já ATIVA; false = PAUSADA. */
  active: boolean;
  pageId: string;
  pixelId: string | null;
  whatsappNumber: string | null;
  /** Objetivo "Mensagens": para onde a conversa vai (1 ou mais). */
  messageDestinations: MessageDestination[];
  /** Só Vendas: "messages" = conversão em app de mensagens em vez do site. */
  conversionLocation: "website" | "messages";
  /** Só Lead: no site (pixel) ou em formulário instantâneo da Meta. */
  leadLocation: LeadLocation;
  /** Só Lead com formulário: mais leads (LEAD_GENERATION) ou leads qualificados (QUALITY_LEAD). */
  leadGoal: LeadGoal;
  /** Só Lead com formulário: id do formulário da página. */
  leadFormId: string | null;
  /** Conta do Instagram ligada à página — obrigatória se Instagram é destino. */
  instagramUserId: string | null;
  link: string | null;
  countries: string[];
  ageMin: number;
  ageMax: number;
  gender: "all" | "male" | "female";
  /** Um anúncio por criativo, sem limite. */
  creatives: CreativeInput[];
};

export type CreativeInput = {
  adName: string;
  primaryText: string;
  /**
   * "single" = imagem única; "carousel" = cartões em `cards`; "post" = post já publicado;
   * "dynamic" = criativo dinâmico (conjunto próprio, a Meta combina mídias e textos);
   * "flexible" = mídia flexível (várias mídias num anúncio, só Vendas).
   */
  format: "single" | "carousel" | "post" | "dynamic" | "flexible";
  /** Só "dynamic"/"flexible": até 10 mídias (imagem = hash; vídeo = id + hash da capa). */
  media: MediaItem[];
  /** Só "dynamic"/"flexible": até 5 textos principais e 5 títulos (o 1º de cada = primaryText/headline). */
  texts: string[];
  headlines: string[];
  /** Só format "post": de onde vem e o id (FB "<pageId>_<postId>", IG id da mídia). */
  post: { source: PostSource; id: string } | null;
  headline: string;
  cta: string;
  /** Imagem única (format "single"); com vídeo, é a capa do vídeo. */
  imageHash: string;
  /** Vídeo já enviado à Meta (format "single"); null = anúncio de imagem. */
  videoId: string | null;
  /** Carrossel: 2 a 10 cartões (limite da Meta). */
  cards: CarouselCard[];
};

export type MediaItem = { imageHash: string; videoId: string | null };

export type CarouselCard = {
  imageHash: string;
  headline: string;
  description: string;
  /** Vazio = usa o link da campanha. */
  link: string | null;
};


/**
 * A Meta aceita no máximo 50 anúncios por conjunto. Acima disso a campanha
 * ganha conjuntos extras com a mesma configuração ("#2", "#3"...).
 */
export const MAX_ADS_PER_ADSET = 50;

export type CreateCampaignResult =
  | {
      ok: true;
      campaignId: string;
      adSetIds: string[];
      adIds: string[];
      /** Criativos que deram erro e ficaram de fora (os outros foram criados). */
      skipped: { name: string; error: string }[];
    }
  | { ok: false; error: string };

export async function createCampaign(input: CreateCampaignInput): Promise<CreateCampaignResult> {
  const resolved = await resolveAccount(input.areaId, input.accountRowId);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const { token, actId } = resolved;

  const status = input.active ? "ACTIVE" : "PAUSED";
  const goal = input.goal;

  const objective = {
    sales: "OUTCOME_SALES",
    leads: "OUTCOME_LEADS",
    traffic: "OUTCOME_TRAFFIC",
    whatsapp: "OUTCOME_ENGAGEMENT",
  }[goal];

  // 1) Campanha
  const campaign = await graphPost<{ id: string }>(`${actId}/campaigns`, token, {
    name: input.campaignName,
    objective,
    status,
    special_ad_categories: [],
    buying_type: "AUCTION",
    // Sempre CBO (orçamento de campanha Advantage+): o orçamento e a estratégia
    // de lance ficam na campanha, e a Meta distribui entre os conjuntos.
    daily_budget: String(Math.round(input.dailyBudget * 100)),
    bid_strategy: "LOWEST_COST_WITHOUT_CAP",
  });
  if (!campaign.ok) return { ok: false, error: `Campanha: ${campaign.error}` };
  const campaignId = campaign.data.id;

  const fail = async (step: string, error: string): Promise<CreateCampaignResult> => {
    await graphDelete(campaignId, token);
    return { ok: false, error: `${step}: ${error} (nada foi criado na conta)` };
  };

  // 2) Conjunto de anúncios
  const targeting: Record<string, unknown> = {
    geo_locations: { countries: input.countries },
    age_min: input.ageMin,
    age_max: input.ageMax,
    targeting_automation: { advantage_audience: 0 },
  };
  if (input.gender === "male") targeting.genders = [1];
  if (input.gender === "female") targeting.genders = [2];

  const adSetBody: Record<string, unknown> = {
    name: input.campaignName,
    campaign_id: campaignId,
    // Sem orçamento nem lance aqui: vêm da campanha (CBO).
    billing_event: "IMPRESSIONS",
    targeting,
    status,
  };

  // Mensagens, ou Vendas com conversão em app de mensagens.
  const usesMessages = goal === "whatsapp" || (goal === "sales" && input.conversionLocation === "messages");

  // Lead em formulário instantâneo: o anúncio abre o formulário dentro da Meta.
  const usesForm = goal === "leads" && input.leadLocation === "instant_form";

  if (usesForm) {
    if (!input.leadFormId) return fail("Conjunto", "Escolha o formulário instantâneo.");
    adSetBody.optimization_goal = input.leadGoal === "quality" ? "QUALITY_LEAD" : "LEAD_GENERATION";
    adSetBody.destination_type = "ON_AD";
    adSetBody.promoted_object = { page_id: input.pageId };
  } else if (!usesMessages && (goal === "sales" || goal === "leads")) {
    if (!input.pixelId) return fail("Conjunto", "Escolha o pixel.");
    adSetBody.optimization_goal = "OFFSITE_CONVERSIONS";
    adSetBody.destination_type = "WEBSITE";
    adSetBody.promoted_object = {
      pixel_id: input.pixelId,
      custom_event_type: goal === "sales" ? "PURCHASE" : "LEAD",
    };
  } else if (goal === "traffic") {
    adSetBody.optimization_goal = "LINK_CLICKS";
    adSetBody.destination_type = "WEBSITE";
  } else {
    // Mensagens: destino escolhido (WhatsApp, Messenger, Instagram ou combinação).
    const dests = input.messageDestinations;
    const destinationType = messageDestinationType(dests);
    if (!destinationType) return fail("Conjunto", "Escolha o destino das mensagens.");
    if (dests.includes("whatsapp") && !input.whatsappNumber) {
      return fail("Conjunto", "Informe o número do WhatsApp.");
    }
    if (dests.includes("instagram") && !input.instagramUserId) {
      return fail("Conjunto", "A página escolhida não tem Instagram conectado.");
    }
    adSetBody.optimization_goal = "CONVERSATIONS";
    adSetBody.destination_type = destinationType;
    adSetBody.promoted_object = {
      page_id: input.pageId,
      ...(dests.includes("whatsapp") ? { whatsapp_phone_number: input.whatsappNumber } : {}),
    };
  }

  if (input.creatives.length === 0) return fail("Anúncio", "Adicione ao menos um criativo.");

  const isMessages = usesMessages;
  const dests = input.messageDestinations;
  const onlyWhatsapp = isMessages && dests.length === 1 && dests[0] === "whatsapp";
  // Botão do anúncio de mensagem: WhatsApp puro mantém o formato que já
  // funcionava; com Messenger/Instagram vira "Enviar mensagem" (MESSAGE_PAGE),
  // com o app de destino só quando há um destino só.
  const singleDest = dests.length === 1 ? dests[0] : null;
  const messageCta = onlyWhatsapp
    ? { type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP" } }
    : {
        type: "MESSAGE_PAGE",
        value: singleDest
          ? { app_destination: singleDest === "instagram" ? "INSTAGRAM_DIRECT" : "MESSENGER" }
          : {},
      };
  const messageLink = dests.includes("whatsapp")
    ? "https://api.whatsapp.com/send"
    : "https://fb.com/messenger_doc/";
  // Conta do IG da página, lida na Meta, só se algum criativo usa post do Instagram.
  const igForPosts = input.creatives.some((c) => c.format === "post" && c.post?.source === "instagram")
    ? await pageInstagramId(input.pageId, token)
    : null;
  const adSetIds: string[] = [];
  const adIds: string[] = [];
  // Criativo com erro é PULADO e informado — um erro no criativo 40 de 50 não
  // pode apagar os outros 49. Só desfaz tudo se nenhum anúncio sair.
  const skipped: { name: string; error: string }[] = [];

  // Criativo dinâmico exige um conjunto só dele (1 anúncio por conjunto, regra da Meta).
  const regular = input.creatives.filter((c) => c.format !== "dynamic");
  const dynamic = input.creatives.filter((c) => c.format === "dynamic");
  const numberOf = (item: CreativeInput) => input.creatives.indexOf(item) + 1;

  // Mídias de vídeo precisam estar processadas antes de entrar no criativo.
  const mediaNotReady = async (item: CreativeInput): Promise<string | null> => {
    for (const m of item.media) {
      if (m.videoId) {
        const problem = await waitVideoReady(m.videoId, token);
        if (problem) return problem;
      }
    }
    return null;
  };

  // Fatias de até 50 criativos: cada fatia vira um conjunto com seus anúncios.
  for (let start = 0; start < regular.length; start += MAX_ADS_PER_ADSET) {
    const chunk = regular.slice(start, start + MAX_ADS_PER_ADSET);
    const setNumber = start / MAX_ADS_PER_ADSET + 1;

    const adSet = await graphPost<{ id: string }>(`${actId}/adsets`, token, {
      ...adSetBody,
      name: setNumber === 1 ? input.campaignName : `${input.campaignName} #${setNumber}`,
    });
    if (!adSet.ok) {
      // Erro de configuração (pixel, público...) no 1º conjunto vale pra todos.
      if (setNumber === 1) return fail("Conjunto", adSet.error);
      chunk.forEach((item) => skipped.push({ name: item.adName, error: `conjunto ${setNumber}: ${adSet.error}` }));
      continue;
    }
    const adsBefore = adIds.length;

    for (const item of chunk) {
      const label = `Criativo ${numberOf(item)} (${item.adName})`;

      // 3) Criativo
      const ctaFor = (link: string | null) =>
        isMessages
          ? messageCta
          : usesForm
            ? { type: item.cta, value: { lead_gen_form_id: input.leadFormId } }
            : { type: item.cta, value: { link } };
      // Anúncio de formulário: o link é sempre fb.me (regra da Meta).
      const siteLink = usesForm ? LEAD_FORM_LINK : input.link;

      // Mídia flexível: o anúncio leva um grupo com todas as mídias e textos e a
      // Meta escolhe a combinação por pessoa e posicionamento.
      if (item.format === "flexible") {
        const notReady = await mediaNotReady(item);
        if (notReady) {
          skipped.push({ name: label, error: notReady });
          continue;
        }
        const ad = await graphPost<{ id: string }>(`${actId}/ads`, token, {
          name: item.adName,
          adset_id: adSet.data.id,
          creative: {
            name: item.adName,
            object_story_spec: {
              page_id: input.pageId,
              link_data: {
                link: input.link,
                message: item.texts[0],
                name: item.headlines[0],
                image_hash: item.media[0]?.imageHash,
                call_to_action: ctaFor(input.link),
              },
            },
            url_tags: DEFAULT_URL_TAGS,
            contextual_multi_ads: MULTI_ADVERTISER_OPT_OUT,
          },
          creative_asset_groups_spec: flexibleGroups(item, input.link),
          status,
        });
        if (!ad.ok) {
          skipped.push({ name: label, error: ad.error });
          continue;
        }
        adIds.push(ad.data.id);
        continue;
      }

      // Post existente: o anúncio usa o post como está (texto, mídia, curtidas e
      // comentários). Facebook = object_story_id; Instagram = mídia do IG + botão.
      if (item.format === "post" && item.post) {
        let postCreative: Record<string, unknown>;
        if (item.post.source === "facebook") {
          postCreative = { object_story_id: item.post.id };
        } else {
          if (!igForPosts) {
            skipped.push({ name: label, error: "a página não tem Instagram conectado" });
            continue;
          }
          postCreative = {
            object_id: input.pageId,
            instagram_user_id: igForPosts,
            source_instagram_media_id: item.post.id,
            call_to_action: ctaFor(input.link),
          };
        }
        const creative = await graphPost<{ id: string }>(`${actId}/adcreatives`, token, {
          name: item.adName,
          ...postCreative,
          url_tags: DEFAULT_URL_TAGS,
          contextual_multi_ads: MULTI_ADVERTISER_OPT_OUT,
        });
        if (!creative.ok) {
          skipped.push({ name: label, error: creative.error });
          continue;
        }
        const ad = await graphPost<{ id: string }>(`${actId}/ads`, token, {
          name: item.adName,
          adset_id: adSet.data.id,
          creative: { creative_id: creative.data.id },
          status,
        });
        if (!ad.ok) {
          await graphDelete(creative.data.id, token);
          skipped.push({ name: label, error: ad.error });
          continue;
        }
        adIds.push(ad.data.id);
        continue;
      }

      // Vídeo único: video_data no lugar de link_data (capa = imageHash).
      if (item.format === "single" && item.videoId) {
        const notReady = await waitVideoReady(item.videoId, token);
        if (notReady) {
          skipped.push({ name: label, error: notReady });
          continue;
        }
      }
      const videoData: Record<string, unknown> | null =
        item.format === "single" && item.videoId
          ? {
              video_id: item.videoId,
              image_hash: item.imageHash,
              message: item.primaryText,
              title: item.headline,
              call_to_action: isMessages
                ? { ...messageCta, value: { ...messageCta.value, link: messageLink } }
                : usesForm
                  ? { type: item.cta, value: { link: LEAD_FORM_LINK, lead_gen_form_id: input.leadFormId } }
                  : ctaFor(input.link),
            }
          : null;

      const linkData: Record<string, unknown> =
        item.format === "carousel"
          ? {
              message: item.primaryText,
              link: isMessages ? messageLink : siteLink,
              call_to_action: ctaFor(siteLink),
              // Cada cartão leva imagem, título, descrição e link próprios.
              child_attachments: item.cards.map((card) => {
                const cardLink = isMessages ? messageLink : usesForm ? LEAD_FORM_LINK : card.link || input.link;
                return {
                  image_hash: card.imageHash,
                  name: card.headline,
                  ...(card.description ? { description: card.description } : {}),
                  link: cardLink,
                  call_to_action: ctaFor(cardLink),
                };
              }),
              // Meta reordena os cartões pelo desempenho; sem cartão final de perfil.
              multi_share_optimized: true,
              multi_share_end_card: false,
            }
          : {
              image_hash: item.imageHash,
              message: item.primaryText,
              name: item.headline,
              link: isMessages ? messageLink : siteLink,
              call_to_action: ctaFor(siteLink),
            };

      const creativeBody = {
        name: item.adName,
        object_story_spec: {
          page_id: input.pageId,
          ...(videoData ? { video_data: videoData } : { link_data: linkData }),
          // Instagram como destino exige a conta do IG no criativo.
          ...(isMessages && dests.includes("instagram") && input.instagramUserId
            ? { instagram_user_id: input.instagramUserId }
            : {}),
        },
        url_tags: DEFAULT_URL_TAGS,
        contextual_multi_ads: MULTI_ADVERTISER_OPT_OUT,
      };
      let creative = await graphPost<{ id: string }>(`${actId}/adcreatives`, token, creativeBody);
      // A doc da Meta cria o criativo de formulário com o token da PÁGINA: se o da conta
      // for recusado, tenta de novo com ele.
      if (!creative.ok && usesForm) {
        const pt = await pageToken(input.pageId, token);
        if (pt) {
          const retry = await graphPost<{ id: string }>(`${actId}/adcreatives`, pt, creativeBody);
          if (retry.ok) creative = retry;
        }
      }
      if (!creative.ok) {
        skipped.push({ name: label, error: creative.error });
        continue;
      }

      // 4) Anúncio
      const ad = await graphPost<{ id: string }>(`${actId}/ads`, token, {
        name: item.adName,
        adset_id: adSet.data.id,
        creative: { creative_id: creative.data.id },
        status,
      });
      if (!ad.ok) {
        await graphDelete(creative.data.id, token);
        skipped.push({ name: label, error: ad.error });
        continue;
      }
      adIds.push(ad.data.id);
    }

    // Conjunto que ficou sem nenhum anúncio não fica pendurado na conta.
    if (adIds.length === adsBefore) await graphDelete(adSet.data.id, token);
    else adSetIds.push(adSet.data.id);
  }

  // Criativo dinâmico: um conjunto por criativo, com is_dynamic_creative.
  for (const [index, item] of dynamic.entries()) {
    const label = `Criativo ${numberOf(item)} (${item.adName})`;
    const notReady = await mediaNotReady(item);
    if (notReady) {
      skipped.push({ name: label, error: notReady });
      continue;
    }
    const adSet = await graphPost<{ id: string }>(`${actId}/adsets`, token, {
      ...adSetBody,
      name: `${input.campaignName} · Dinâmico${dynamic.length > 1 ? ` ${index + 1}` : ""}`,
      is_dynamic_creative: true,
    });
    if (!adSet.ok) {
      skipped.push({ name: label, error: `conjunto dinâmico: ${adSet.error}` });
      continue;
    }
    const creative = await graphPost<{ id: string }>(`${actId}/adcreatives`, token, {
      name: item.adName,
      object_story_spec: { page_id: input.pageId },
      asset_feed_spec: dynamicAssetFeed(item, input.link),
      url_tags: DEFAULT_URL_TAGS,
      contextual_multi_ads: MULTI_ADVERTISER_OPT_OUT,
    });
    if (!creative.ok) {
      await graphDelete(adSet.data.id, token);
      skipped.push({ name: label, error: creative.error });
      continue;
    }
    const ad = await graphPost<{ id: string }>(`${actId}/ads`, token, {
      name: item.adName,
      adset_id: adSet.data.id,
      creative: { creative_id: creative.data.id },
      status,
    });
    if (!ad.ok) {
      await graphDelete(creative.data.id, token);
      await graphDelete(adSet.data.id, token);
      skipped.push({ name: label, error: ad.error });
      continue;
    }
    adSetIds.push(adSet.data.id);
    adIds.push(ad.data.id);
  }

  if (adIds.length === 0) {
    const first = skipped[0];
    return fail(first ? first.name : "Anúncio", first ? first.error : "nenhum anúncio criado");
  }

  return { ok: true, campaignId, adSetIds, adIds, skipped };
}

/* ------------------------------------------------------------------ duplicar */

export type DuplicateResult =
  | { ok: true; campaignId: string; warning: string | null }
  | { ok: false; error: string };

export async function duplicateCampaign(input: {
  areaId: string;
  accountRowId: string;
  sourceCampaignId: string;
  newName: string;
  /** Novo orçamento diário (unidade de moeda); null mantém o da origem. */
  dailyBudget: number | null;
  active: boolean;
}): Promise<DuplicateResult> {
  const resolved = await resolveAccount(input.areaId, input.accountRowId);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const { token } = resolved;

  const statusOption = input.active ? "ACTIVE" : "PAUSED";
  const warnings: string[] = [];

  type CopyResponse = {
    copied_campaign_id?: string;
    copied_adset_id?: string;
    copied_ad_id?: string;
    ad_object_ids?: { copied_id?: string }[];
  };

  // 1ª tentativa: cópia profunda numa chamada só. A Meta só faz isso de forma
  // síncrona para campanhas pequenas (poucos conjuntos/anúncios).
  let newId: string | undefined;
  const deep = await graphPost<CopyResponse>(`${input.sourceCampaignId}/copies`, token, {
    deep_copy: true,
    status_option: statusOption,
  });

  if (deep.ok) {
    newId = deep.data.copied_campaign_id ?? deep.data.ad_object_ids?.[0]?.copied_id;
  } else {
    // 2ª: copia em partes — campanha, cada conjunto e cada anúncio, um por vez.
    const shallow = await graphPost<CopyResponse>(`${input.sourceCampaignId}/copies`, token, {
      deep_copy: false,
      status_option: statusOption,
    });
    if (!shallow.ok) return { ok: false, error: `Duplicação: ${deep.error}` };
    newId = shallow.data.copied_campaign_id ?? shallow.data.ad_object_ids?.[0]?.copied_id;
    if (!newId) return { ok: false, error: "A Meta não devolveu o ID da cópia." };

    const states = JSON.stringify(["ACTIVE", "PAUSED"]);
    const sets = await graphGetAll<{ id: string; name: string }>(`${input.sourceCampaignId}/adsets`, token, {
      fields: "id,name",
      effective_status: states,
      limit: "100",
    });
    if (!sets.ok) warnings.push(`conjuntos não copiados (${sets.error})`);

    let copiedAds = 0;
    for (const set of sets.ok ? sets.data.data : []) {
      const setCopy = await graphPost<CopyResponse>(`${set.id}/copies`, token, {
        campaign_id: newId,
        deep_copy: false,
        status_option: statusOption,
      });
      const newSetId = setCopy.ok
        ? (setCopy.data.copied_adset_id ?? setCopy.data.ad_object_ids?.[0]?.copied_id)
        : undefined;
      if (!newSetId) {
        warnings.push(`conjunto "${set.name}" não copiado (${setCopy.ok ? "sem ID" : setCopy.error})`);
        continue;
      }

      const ads = await graphGetAll<{ id: string; name: string }>(`${set.id}/ads`, token, {
        fields: "id,name",
        effective_status: states,
        limit: "100",
      });
      if (!ads.ok) {
        warnings.push(`anúncios do conjunto "${set.name}" não copiados (${ads.error})`);
        continue;
      }
      for (const ad of ads.data.data) {
        const adCopy = await graphPost(`${ad.id}/copies`, token, {
          adset_id: newSetId,
          status_option: statusOption,
        });
        if (adCopy.ok) copiedAds += 1;
        else warnings.push(`anúncio "${ad.name}" não copiado (${adCopy.error})`);
      }
    }
    if (copiedAds === 0) warnings.push("nenhum anúncio foi copiado — confira a cópia na Meta");
  }

  if (!newId) return { ok: false, error: "A Meta não devolveu o ID da cópia." };

  const rename = await graphPost(`${newId}`, token, { name: input.newName });
  if (!rename.ok) warnings.push(`não consegui renomear (${rename.error})`);

  if (input.dailyBudget !== null) {
    const cents = String(Math.round(input.dailyBudget * 100));
    const info = await graphGet<{ daily_budget?: string }>(newId, token, {
      fields: "daily_budget",
    });

    if (info.ok && info.data.daily_budget) {
      // Orçamento no nível da campanha (CBO).
      const r = await graphPost(`${newId}`, token, { daily_budget: cents });
      if (!r.ok) warnings.push(`orçamento não atualizado (${r.error})`);
    } else {
      const sets = await graphGet<{ data?: { id: string; daily_budget?: string }[] }>(
        `${newId}/adsets`,
        token,
        { fields: "id,daily_budget", limit: "50" },
      );
      if (!sets.ok) {
        warnings.push(`orçamento não atualizado (${sets.error})`);
      } else {
        for (const set of sets.data.data ?? []) {
          if (!set.daily_budget) continue;
          const r = await graphPost(set.id, token, { daily_budget: cents });
          if (!r.ok) warnings.push(`orçamento do conjunto ${set.id}: ${r.error}`);
        }
      }
    }
  }

  return {
    ok: true,
    campaignId: newId,
    warning: warnings.length > 0 ? warnings.join("; ") : null,
  };
}

/* ------------------------------------------------- parâmetros de URL em massa */

type ExistingCreative = {
  id: string;
  url_tags?: string;
  object_story_spec?: Record<string, unknown>;
  object_story_id?: string;
  effective_object_story_id?: string;
  asset_feed_spec?: Record<string, unknown>;
  contextual_multi_ads?: { enroll_status?: string };
};

type ExistingAd = {
  id: string;
  name: string;
  effective_status: string;
  creative?: ExistingCreative;
};

export type UrlTagsBatchResult =
  | {
      ok: true;
      updated: number;
      failed: { adId: string; name: string; error: string }[];
      /** Anúncios que ainda estão sem os parâmetros (fora os que falharam). */
      remaining: number;
      alreadyOk: number;
    }
  | { ok: false; error: string };

/** Anúncio fora do padrão: sem os parâmetros de URL ou com "vários anunciantes" marcado. */
function needsStandard(ad: ExistingAd, urlTags: string): boolean {
  if (ad.creative?.url_tags !== urlTags) return true;
  // Só conta quando a Meta devolve o campo — sem ele, não dá pra saber e não
  // recriamos à toa (senão o mesmo anúncio voltaria pra revisão toda vez).
  const status = ad.creative?.contextual_multi_ads?.enroll_status;
  return status !== undefined && status !== MULTI_ADVERTISER_OPT_OUT.enroll_status;
}

async function listAdsWithCreatives(actId: string, token: string) {
  const base = "id,url_tags,object_story_spec,object_story_id,effective_object_story_id,asset_feed_spec";
  const list = (creativeFields: string) =>
    graphGetAll<ExistingAd>(`${actId}/ads`, token, {
      fields: `id,name,effective_status,creative{${creativeFields}}`,
      effective_status: JSON.stringify(["ACTIVE", "PAUSED", "PENDING_REVIEW", "WITH_ISSUES", "IN_PROCESS"]),
      limit: "100",
    });
  const withMultiAds = await list(`${base},contextual_multi_ads`);
  // Se a Meta recusar o campo de "vários anunciantes", segue só com os parâmetros.
  return withMultiAds.ok ? withMultiAds : list(base);
}

/** Quantos anúncios da conta já têm / ainda não têm os parâmetros. */
export async function countUrlTagsStatus(
  areaId: string,
  accountRowId: string,
  urlTags: string,
): Promise<{ ok: true; total: number; missing: number } | { ok: false; error: string }> {
  const resolved = await resolveAccount(areaId, accountRowId);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const ads = await listAdsWithCreatives(resolved.actId, resolved.token);
  if (!ads.ok) return { ok: false, error: ads.error };
  const list = ads.data.data;
  return { ok: true, total: list.length, missing: list.filter((a) => needsStandard(a, urlTags)).length };
}

/**
 * Aplica `urlTags` nos anúncios existentes que ainda não têm. A Meta não deixa
 * editar criativo, então para cada anúncio: cria um criativo novo igual ao
 * atual + url_tags e troca o criativo do anúncio (vai para nova revisão).
 *
 * Processa até `batchSize` por chamada para caber no tempo da função; a tela
 * chama de novo até `remaining` zerar. `skip` = ids que já falharam nesta
 * rodada, para não tentar de novo em loop.
 */
export async function applyUrlTagsBatch(
  areaId: string,
  accountRowId: string,
  urlTags: string,
  batchSize: number,
  skip: string[],
): Promise<UrlTagsBatchResult> {
  const resolved = await resolveAccount(areaId, accountRowId);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const { token, actId } = resolved;

  const ads = await listAdsWithCreatives(actId, token);
  if (!ads.ok) return { ok: false, error: ads.error };

  const skipSet = new Set(skip);
  const all = ads.data.data;
  const pending = all.filter((a) => needsStandard(a, urlTags) && !skipSet.has(a.id));
  const batch = pending.slice(0, batchSize);

  let updated = 0;
  const failed: { adId: string; name: string; error: string }[] = [];

  for (const ad of batch) {
    const current = ad.creative;
    if (!current) {
      failed.push({ adId: ad.id, name: ad.name, error: "anúncio sem criativo legível" });
      continue;
    }

    // Recria o criativo a partir do que ele já é: post pronto (object_story_id)
    // ou especificação montada (object_story_spec, com ou sem asset_feed_spec).
    const body: Record<string, unknown> = {
      name: `${ad.name} · utm`,
      url_tags: urlTags,
      contextual_multi_ads: MULTI_ADVERTISER_OPT_OUT,
    };
    if (current.object_story_spec) {
      body.object_story_spec = current.object_story_spec;
      if (current.asset_feed_spec) body.asset_feed_spec = current.asset_feed_spec;
    } else if (current.object_story_id || current.effective_object_story_id) {
      body.object_story_id = current.object_story_id ?? current.effective_object_story_id;
    } else {
      failed.push({ adId: ad.id, name: ad.name, error: "formato de criativo não suportado" });
      continue;
    }

    const creative = await graphPost<{ id: string }>(`${actId}/adcreatives`, token, body);
    if (!creative.ok) {
      failed.push({ adId: ad.id, name: ad.name, error: creative.error });
      continue;
    }

    const swap = await graphPost(ad.id, token, { creative: { creative_id: creative.data.id } });
    if (!swap.ok) {
      await graphDelete(creative.data.id, token);
      failed.push({ adId: ad.id, name: ad.name, error: swap.error });
      continue;
    }
    updated += 1;
  }

  return {
    ok: true,
    updated,
    failed,
    remaining: pending.length - batch.length,
    alreadyOk: all.length - pending.length - skipSet.size,
  };
}

/* ------------------------------------------------- formulários instantâneos */

export type LeadFormOption = { id: string; name: string; createdAt: string | null };

/** Formulários ATIVOS da página (o arquivado não pode ir para anúncio). Token da página. */
export async function listLeadForms(
  areaId: string,
  accountRowId: string,
  pageId: string,
): Promise<{ ok: true; forms: LeadFormOption[] } | { ok: false; error: string }> {
  const resolved = await resolveAccount(areaId, accountRowId);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const pt = await pageToken(pageId, resolved.token);
  if (!pt) return { ok: false, error: "Sem acesso à página: o token precisa de pages_manage_ads e pages_show_list." };
  const r = await graphGetAll<{ id: string; name?: string; status?: string; created_time?: string }>(
    `${pageId}/leadgen_forms`,
    pt,
    { fields: "id,name,status,created_time", limit: "100" },
    5,
  );
  if (!r.ok) return { ok: false, error: r.error };
  return {
    ok: true,
    forms: r.data.data
      .filter((f) => !f.status || f.status === "ACTIVE")
      .map((f) => ({ id: f.id, name: f.name ?? f.id, createdAt: f.created_time ?? null })),
  };
}

export type LeadFormSpec = {
  name: string;
  /** true = "Maior intenção": a pessoa revisa e confirma antes de enviar. */
  higherIntent: boolean;
  intro: { title: string; text: string } | null;
  standard: string[];
  custom: { label: string; options: string[] }[];
  privacyUrl: string;
  privacyText: string;
  thanks: { title: string; body: string; buttonText: string; url: string };
};

/** Cria o formulário na página (POST /{page}/leadgen_forms, token da página). */
export async function createLeadForm(
  areaId: string,
  accountRowId: string,
  pageId: string,
  spec: LeadFormSpec,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const resolved = await resolveAccount(areaId, accountRowId);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const pt = await pageToken(pageId, resolved.token);
  if (!pt) return { ok: false, error: "Sem acesso à página: o token precisa de pages_manage_ads e pages_show_list." };

  const questions: Record<string, unknown>[] = [
    ...spec.standard.map((type) => ({ type })),
    ...spec.custom.map((q, i) => ({
      type: "CUSTOM",
      key: `pergunta_${i + 1}`,
      label: q.label,
      ...(q.options.length > 0 ? { options: q.options.map((value, j) => ({ key: `op_${i + 1}_${j + 1}`, value })) } : {}),
    })),
  ];

  const body: Record<string, unknown> = {
    name: spec.name,
    locale: "PT_BR",
    questions,
    privacy_policy: { url: spec.privacyUrl, link_text: spec.privacyText },
    follow_up_action_url: spec.thanks.url,
    thank_you_page: {
      title: spec.thanks.title,
      body: spec.thanks.body,
      button_type: "VIEW_WEBSITE",
      button_text: spec.thanks.buttonText,
      website_url: spec.thanks.url,
    },
    // Só aparece para quem viu o anúncio (sem lead orgânico pelo post).
    block_display_for_non_targeted_viewer: true,
    is_optimized_for_quality: spec.higherIntent,
    ...(spec.intro
      ? { context_card: { title: spec.intro.title, style: "PARAGRAPH_STYLE", content: [spec.intro.text] } }
      : {}),
  };
  const r = await graphPost<{ id: string }>(`${pageId}/leadgen_forms`, pt, body);
  return r.ok ? { ok: true, id: r.data.id } : { ok: false, error: r.error };
}
