"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { SESSION_PARAM_RE, setSessionParam, setUtmUrl } from "@/lib/session-url";
import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import { getPlatform } from "@/lib/checkout/platforms";
import { getCapiEventDetail, retryFailedCapi, type CapiEventDetail } from "@/lib/capi";
import { encryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { META_API_VERSION } from "@/lib/meta/config";
import {
  discoverAdAccounts,
  type DiscoveredAccount,
} from "@/lib/meta/discover";
import { testAdAccountConnection } from "@/lib/meta/test-connection";
import { createAdminClient } from "@/lib/supabase/admin";
import { testGa4Connection } from "@/lib/ga4/client";
import { testMetaWaConnection } from "@/lib/meta-wa/client";
import { newCredentials } from "@/lib/public-api/auth";
import { sendTestEvent } from "@/lib/public-api/events";
import { saveWebhookConfig } from "@/lib/public-api/webhook-config";
import { testWhatsappConnection } from "@/lib/whatsapp/client";
import {
  discoverVturbPlayers,
  type DiscoveredPlayer,
} from "@/lib/vturb/discover";

export type FormState = { error?: string; ok?: string };

/** Estado do fluxo "colar token → listar contas → escolher". */
export type DiscoverState = {
  error?: string;
  ok?: string;
  accounts?: DiscoveredAccount[];
};

/**
 * Configuração das integrações. Todo segredo é CIFRADO (pgcrypto) antes de ir
 * para o banco; o painel nunca exibe o valor em claro, só se está configurado.
 */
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
  details: Record<string, unknown>,
) {
  try {
    const admin = createAdminClient();
    await admin.from("audit_log").insert({
      area_id: areaId,
      actor_email: actorEmail ?? null,
      action,
      target_type: "integration",
      details,
    });
  } catch {
    // auditoria não derruba a operação
  }
}

/* ------------------------------------------------------------- settings */

const SettingsSchema = z.object({
  currency: z.string().trim().length(3, "Use o código de 3 letras (ex.: BRL)."),
  tax_rate: z.coerce.number().min(0).max(100),
  revenue_goal: z.coerce.number().min(0),
  allowed_origins: z.string(),
  gateway_fee_pct: z.coerce.number().min(0).max(100),
  gateway_fee_fixed: z.coerce.number().min(0),
  break_even_value: z.coerce.number().min(0),
});

export async function saveSettings(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const parsed = SettingsSchema.safeParse({
    currency: formData.get("currency"),
    tax_rate: formData.get("tax_rate"),
    revenue_goal: formData.get("revenue_goal"),
    allowed_origins: formData.get("allowed_origins") ?? "",
    gateway_fee_pct: formData.get("gateway_fee_pct") ?? 0,
    gateway_fee_fixed: formData.get("gateway_fee_fixed") ?? 0,
    break_even_value: formData.get("break_even_value") ?? 0,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }

  // Uma origem por linha.
  const origins = parsed.data.allowed_origins
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const admin = createAdminClient();
  const { error } = await admin
    .from("settings")
    .update({
      currency: parsed.data.currency.toUpperCase(),
      tax_rate: parsed.data.tax_rate,
      revenue_goal: parsed.data.revenue_goal,
      allowed_origins: origins,
      gateway_fee_pct: parsed.data.gateway_fee_pct,
      gateway_fee_fixed: parsed.data.gateway_fee_fixed,
      break_even_value: parsed.data.break_even_value,
    })
    .eq("area_id", ctx.area.id);

  if (error) return { error: `Falha ao salvar: ${error.message}` };

  const sessionParam = String(formData.get("session_param") ?? "").trim() || null;
  if (sessionParam && !SESSION_PARAM_RE.test(sessionParam)) {
    return { error: "Parâmetro do ID na URL: só letras, números e _ (ex.: sck ou session_id)." };
  }
  await setSessionParam(ctx.area.id, sessionParam);
  const utmUrl = formData.get("utm_url") === "on";
  await setUtmUrl(ctx.area.id, utmUrl);

  await audit(ctx.area.id, ctx.user.email, "config.settings", {
    currency: parsed.data.currency,
    tax_rate: parsed.data.tax_rate,
    origins: origins.length,
    session_param: sessionParam,
    utm_url: utmUrl,
  });

  revalidatePath("/integracoes");
  revalidatePath("/configuracoes");
  return { ok: "Preferências salvas." };
}

/* ------------------------------------------------ tiers de produto */

const ProductTierSchema = z.object({
  produto: z.string().trim().min(1),
  tier: z.enum(["vd", "upsell", "downsell", "outro"]),
});

/**
 * Classifica um `produto` (nome vindo do webhook de checkout) em VD/Upsell/
 * Downsell/Outro — alimenta a quebra de receita por tier do relatório
 * semanal (src/lib/attribution.ts, getWeeklySalesByAdAndTier).
 */
export async function saveProductTier(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const parsed = ProductTierSchema.safeParse({
    produto: formData.get("produto"),
    tier: formData.get("tier"),
  });
  if (!parsed.success) return { error: "Dados inválidos." };

  const admin = createAdminClient();
  const { error } = await admin.from("product_tiers").upsert(
    { area_id: ctx.area.id, produto: parsed.data.produto, tier: parsed.data.tier },
    { onConflict: "area_id,produto" },
  );
  if (error) return { error: `Falha ao salvar: ${error.message}` };

  revalidatePath("/configuracoes");
  return { ok: `“${parsed.data.produto}” classificado.` };
}

/* ------------------------------------------------- segredos de webhook */

/**
 * Salva (ou remove) o segredo do webhook de UMA plataforma de checkout.
 * Uma linha por (área, plataforma) em `checkout_integrations`, com o valor
 * cifrado. A lista de plataformas válidas vem do registro.
 */
export async function saveCheckoutSecret(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const plataforma = String(formData.get("plataforma") ?? "");
  const platform = getPlatform(plataforma);
  if (!platform) return { error: "Plataforma inválida." };

  const value = String(formData.get("value") ?? "").trim();
  const admin = createAdminClient();

  // Campo vazio remove o segredo (desconecta a integração).
  if (!value) {
    const { error } = await admin
      .from("checkout_integrations")
      .delete()
      .eq("area_id", ctx.area.id)
      .eq("plataforma", plataforma);

    if (error) return { error: `Falha ao remover: ${error.message}` };

    await audit(ctx.area.id, ctx.user.email, "config.checkout_secret", {
      plataforma,
      removed: true,
    });
    revalidatePath("/integracoes");
    return { ok: `${platform.label} desconectada.` };
  }

  // Chave de API (só plataformas que pedem): em branco mantém a já salva.
  const apiKey = platform.apiKey
    ? String(formData.get("api_key") ?? "").trim()
    : "";

  const { error } = await admin.from("checkout_integrations").upsert(
    {
      area_id: ctx.area.id,
      plataforma,
      secret: await encryptSecret(value),
      enabled: true,
      ...(apiKey ? { api_key: await encryptSecret(apiKey) } : {}),
    },
    { onConflict: "area_id,plataforma" },
  );

  if (error) return { error: `Falha ao salvar: ${error.message}` };

  await audit(ctx.area.id, ctx.user.email, "config.checkout_secret", {
    plataforma,
    removed: false,
    api_key: apiKey ? "updated" : undefined,
  });

  revalidatePath("/integracoes");
  return { ok: `${platform.label} conectada — segredo cifrado.` };
}

/* --------------------------------------- Meta: descobrir e conectar contas */

/**
 * Etapa 1: cola o token → lista TODAS as contas de anúncio que ele enxerga.
 *
 * O token não volta para o cliente por aqui — quem o mantém é o próprio campo
 * do formulário, que o usuário acabou de digitar. Nada é gravado nesta etapa.
 */
export async function discoverAccounts(
  _prev: DiscoverState,
  formData: FormData,
): Promise<DiscoverState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const token = String(formData.get("ads_token") ?? "").trim();
  if (!token) return { error: "Cole o token do System User." };

  const result = await discoverAdAccounts(token);
  if (!result.ok) return { error: result.error };

  return {
    accounts: result.accounts,
    ok: `${result.accounts.length} conta(s) encontrada(s).`,
  };
}

/**
 * Etapa 2: grava as contas marcadas, todas com o mesmo token (cifrado).
 *
 * Revalida o token contra a Meta antes de gravar e confirma que as contas
 * escolhidas realmente estão entre as que ele enxerga — não confiamos no que
 * voltou do formulário.
 */
export async function connectAccounts(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const token = String(formData.get("ads_token") ?? "").trim();
  const selected = formData.getAll("selected").map(String).filter(Boolean);

  if (!token) return { error: "Token ausente. Busque as contas novamente." };
  if (selected.length === 0) {
    return { error: "Marque ao menos uma conta para conectar." };
  }

  const result = await discoverAdAccounts(token);
  if (!result.ok) return { error: result.error };

  const byId = new Map(result.accounts.map((a) => [a.id, a]));
  const invalid = selected.filter((id) => !byId.has(id));
  if (invalid.length > 0) {
    return {
      error: `Este token não enxerga: ${invalid.join(", ")}. Busque as contas novamente.`,
    };
  }

  const encrypted = await encryptSecret(token);
  const admin = createAdminClient();

  // Uma linha por conta; o mesmo token cifrado se repete em cada uma.
  const rows = selected.map((id) => ({
    area_id: ctx.area.id,
    label: byId.get(id)?.name ?? id,
    ad_account_id: id,
    ads_token: encrypted,
    currency: byId.get(id)?.currency ?? null,
  }));

  // Remove as que já existiam para não duplicar ao reconectar.
  await admin
    .from("meta_ad_accounts")
    .delete()
    .eq("area_id", ctx.area.id)
    .in("ad_account_id", selected);

  const { error } = await admin.from("meta_ad_accounts").insert(rows);
  if (error) return { error: `Falha ao salvar: ${error.message}` };

  await audit(ctx.area.id, ctx.user.email, "config.meta_accounts_connect", {
    accounts: selected,
    count: selected.length,
  });

  revalidatePath("/integracoes");
  return {
    ok: `${selected.length} conta(s) conectada(s) e validada(s).`,
  };
}

/* ------------------------------------------------ contas de anúncio Meta */

const AccountSchema = z.object({
  label: z.string().trim().min(1, "Informe um rótulo."),
  ad_account_id: z
    .string()
    .trim()
    .regex(/^(act_)?\d{5,25}$/, "ID da conta inválido (ex.: act_1234567890)."),
  ads_token: z.string().trim().min(20, "Informe o token de System User."),
});

export async function saveAdAccount(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const parsed = AccountSchema.safeParse({
    label: formData.get("label"),
    ad_account_id: formData.get("ad_account_id"),
    ads_token: formData.get("ads_token"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }

  // Valida token e escopos ANTES de salvar.
  const test = await testAdAccountConnection(
    parsed.data.ads_token,
    parsed.data.ad_account_id,
  );
  if (!test.ok) {
    return { error: test.error ?? "Não foi possível validar a conexão." };
  }

  const admin = createAdminClient();
  const id = String(formData.get("id") ?? "");
  const encrypted = await encryptSecret(parsed.data.ads_token);

  const row = {
    area_id: ctx.area.id,
    label: parsed.data.label,
    ad_account_id: parsed.data.ad_account_id,
    ads_token: encrypted,
    currency: test.accountCurrency ?? null,
  };

  const { error } = id
    ? await admin.from("meta_ad_accounts").update(row).eq("id", id).eq("area_id", ctx.area.id)
    : await admin.from("meta_ad_accounts").insert(row);

  if (error) return { error: `Falha ao salvar: ${error.message}` };

  await audit(ctx.area.id, ctx.user.email, "config.meta_account", {
    label: parsed.data.label,
    account: parsed.data.ad_account_id,
    updated: Boolean(id),
  });

  revalidatePath("/integracoes");
  return {
    ok: `Conta “${test.accountName ?? parsed.data.label}” conectada e validada.`,
  };
}

export async function deleteAdAccount(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const id = String(formData.get("id") ?? "");
  if (!id) return { error: "Conta não informada." };

  const admin = createAdminClient();
  const { error } = await admin.from("meta_ad_accounts").delete().eq("id", id).eq("area_id", ctx.area.id);
  if (error) return { error: `Falha ao remover: ${error.message}` };

  await audit(ctx.area.id, ctx.user.email, "config.meta_account_delete", { id });

  revalidatePath("/integracoes");
  return { ok: "Conta removida." };
}

/**
 * Liga/desliga o alerta de WhatsApp de "conta desativada" pra UMA conta —
 * útil quando `account_status` da Meta fica piscando numa conta já
 * desativada há tempo e o aviso vira ruído em vez de novidade.
 */
export async function toggleAccountAlertMute(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const id = String(formData.get("id") ?? "");
  const muted = formData.get("muted") === "true";
  if (!id) return { error: "Conta não informada." };

  const admin = createAdminClient();
  const { error } = await admin
    .from("meta_ad_accounts")
    .update({ alerts_muted: muted })
    .eq("id", id)
    .eq("area_id", ctx.area.id);
  if (error) return { error: `Falha ao salvar: ${error.message}` };

  await audit(ctx.area.id, ctx.user.email, "config.meta_account_mute", { id, muted });

  revalidatePath("/integracoes");
  return { ok: muted ? "Alerta de status silenciado." : "Alerta de status reativado." };
}

/* ------------------------------------------------- Vturb: players monitorados */

/** Estado do fluxo "colar API key → listar vídeos → escolher". */
export type DiscoverVturbState = {
  error?: string;
  ok?: string;
  players?: DiscoveredPlayer[];
};

/**
 * Etapa 1: cola a API key → lista TODOS os vídeos que ela enxerga.
 * Nada é gravado nesta etapa; a chave só vive no campo do formulário.
 */
export async function discoverVturb(
  _prev: DiscoverVturbState,
  formData: FormData,
): Promise<DiscoverVturbState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const apiKey = String(formData.get("api_key") ?? "").trim();
  if (!apiKey) return { error: "Cole a API key da Vturb." };

  const result = await discoverVturbPlayers(ctx.area.id, apiKey);
  if (!result.ok) return { error: result.error };

  return { players: result.players, ok: `${result.players.length} vídeo(s) encontrado(s).` };
}

/**
 * Etapa 2: grava a API key (cifrada) e substitui a lista de players
 * monitorados pelos marcados — mesmo raciocínio da checklist da Meta.
 * Revalida a chave contra a Vturb antes de gravar.
 */
export async function connectVturb(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const apiKey = String(formData.get("api_key") ?? "").trim();
  const selected = formData.getAll("selected").map(String).filter(Boolean);

  if (!apiKey) return { error: "API key ausente. Busque os vídeos novamente." };
  if (selected.length === 0) {
    return { error: "Marque ao menos um vídeo para monitorar." };
  }

  const result = await discoverVturbPlayers(ctx.area.id, apiKey);
  if (!result.ok) return { error: result.error };

  const byId = new Map(result.players.map((p) => [p.id, p]));
  const invalid = selected.filter((id) => !byId.has(id));
  if (invalid.length > 0) {
    return {
      error: `Esta chave não enxerga: ${invalid.join(", ")}. Busque os vídeos novamente.`,
    };
  }

  const admin = createAdminClient();
  const encrypted = await encryptSecret(apiKey);

  const { error: integrationError } = await admin
    .from("vturb_integrations")
    .upsert(
      { area_id: ctx.area.id, api_key: encrypted, enabled: true },
      { onConflict: "area_id" },
    );
  if (integrationError) {
    return { error: `Falha ao salvar a chave: ${integrationError.message}` };
  }

  // A checklist marcada é a lista completa desejada — substitui a anterior.
  await admin.from("vturb_players").delete().eq("area_id", ctx.area.id);

  const rows = selected.map((id) => ({
    area_id: ctx.area.id,
    player_id: id,
    label: byId.get(id)?.name ?? id,
  }));

  const { error } = await admin.from("vturb_players").insert(rows);
  if (error) return { error: `Falha ao salvar: ${error.message}` };

  await audit(ctx.area.id, ctx.user.email, "config.vturb_connect", {
    players: selected,
    count: selected.length,
  });

  revalidatePath("/integracoes");
  return { ok: `${selected.length} vídeo(s) monitorado(s).` };
}

export async function deleteVturbPlayer(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const id = String(formData.get("id") ?? "");
  if (!id) return { error: "Vídeo não informado." };

  const admin = createAdminClient();
  const { error } = await admin
    .from("vturb_players")
    .delete()
    .eq("id", id)
    .eq("area_id", ctx.area.id);
  if (error) return { error: `Falha ao remover: ${error.message}` };

  await audit(ctx.area.id, ctx.user.email, "config.vturb_player_delete", { id });

  revalidatePath("/integracoes");
  return { ok: "Vídeo removido do monitoramento." };
}

/* -------------------------------------------------------------------- GA4 */

/**
 * Conexão do GA4 (página de destino, painel /ga4) — property ID (só número)
 * + JSON da service account (precisa ter a Analytics Data API ativada e
 * acesso de Leitor à propriedade). Testa antes de salvar, mesmo raciocínio
 * de saveAdAccount.
 */
export async function saveGa4Integration(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const propertyId = String(formData.get("property_id") ?? "").trim();
  const serviceAccountJson = String(formData.get("service_account_json") ?? "").trim();
  const admin = createAdminClient();

  if (!propertyId && !serviceAccountJson) {
    const { error } = await admin.from("ga4_integrations").delete().eq("area_id", ctx.area.id);
    if (error) return { error: `Falha ao remover: ${error.message}` };

    await audit(ctx.area.id, ctx.user.email, "config.ga4_disconnect", {});
    revalidatePath("/integracoes");
    return { ok: "GA4 desconectado." };
  }

  if (!/^\d+$/.test(propertyId)) {
    return { error: "ID da propriedade inválido — é só o número (sem o \"G-\")." };
  }
  if (!serviceAccountJson) {
    return { error: "Cole o JSON da service account." };
  }

  try {
    JSON.parse(serviceAccountJson);
  } catch {
    return { error: "JSON inválido — cole o arquivo da chave da service account inteiro." };
  }

  const test = await testGa4Connection(propertyId, serviceAccountJson);
  if (!test.ok) {
    return {
      error: `Não foi possível acessar a propriedade: ${test.error}. Confirme a Analytics Data API ativada e o e-mail da service account como Leitor em Admin → Gerenciamento de acesso à propriedade.`,
    };
  }

  const { error } = await admin.from("ga4_integrations").upsert(
    {
      area_id: ctx.area.id,
      property_id: propertyId,
      service_account_json: await encryptSecret(serviceAccountJson),
      enabled: true,
    },
    { onConflict: "area_id" },
  );
  if (error) return { error: `Falha ao salvar: ${error.message}` };

  await audit(ctx.area.id, ctx.user.email, "config.ga4_connect", { property_id: propertyId });

  revalidatePath("/integracoes");
  return { ok: "GA4 conectado." };
}

/** WhatsApp (Evolution API) — avisos de "sem venda há 1h" e "conta desativada". */
export async function saveWhatsappIntegration(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const baseUrl = String(formData.get("base_url") ?? "").trim();
  const instance = String(formData.get("instance") ?? "").trim();
  const apiKey = String(formData.get("api_key") ?? "").trim();
  const targetNumber = String(formData.get("target_number") ?? "").trim();
  const admin = createAdminClient();

  if (!baseUrl && !instance && !apiKey && !targetNumber) {
    const { error } = await admin.from("whatsapp_integrations").delete().eq("area_id", ctx.area.id);
    if (error) return { error: `Falha ao remover: ${error.message}` };

    await audit(ctx.area.id, ctx.user.email, "config.whatsapp_disconnect", {});
    revalidatePath("/integracoes");
    return { ok: "WhatsApp desconectado." };
  }

  if (!baseUrl || !instance || !targetNumber) {
    return { error: "Preencha URL base, instância e número de destino." };
  }
  if (!/^https?:\/\/.+/.test(baseUrl)) {
    return { error: "URL base inválida — precisa começar com http(s)://." };
  }

  // Reaproveita a api_key já salva quando o campo vem em branco (edição sem
  // recolar o segredo) — mesmo padrão do restante das integrações.
  let finalApiKey = apiKey;
  if (!finalApiKey) {
    const { data: existing } = await admin
      .from("whatsapp_integrations")
      .select("api_key")
      .eq("area_id", ctx.area.id)
      .maybeSingle();
    if (!existing?.api_key) return { error: "Informe a API key." };
    const { decryptSecret } = await import("@/lib/crypto");
    finalApiKey = await decryptSecret(existing.api_key as string);
  }

  const test = await testWhatsappConnection(baseUrl, instance, finalApiKey);
  if (!test.ok) {
    return { error: `Não foi possível conectar: ${test.error}` };
  }

  const { error } = await admin.from("whatsapp_integrations").upsert(
    {
      area_id: ctx.area.id,
      base_url: baseUrl,
      instance,
      api_key: await encryptSecret(finalApiKey),
      target_number: targetNumber,
      enabled: true,
    },
    { onConflict: "area_id" },
  );
  if (error) return { error: `Falha ao salvar: ${error.message}` };

  await audit(ctx.area.id, ctx.user.email, "config.whatsapp_connect", { instance });

  revalidatePath("/integracoes");
  return { ok: "WhatsApp conectado." };
}

/** Testa a conexão sem salvar (botão "Testar conexão"). */
export async function testConnection(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const token = String(formData.get("ads_token") ?? "").trim();
  const account = String(formData.get("ad_account_id") ?? "").trim();

  if (!token || !account) {
    return { error: "Informe o ID da conta e o token para testar." };
  }

  const test = await testAdAccountConnection(token, account);

  if (!test.ok) return { error: test.error ?? "Falha na conexão." };

  return {
    ok: `OK — ${test.accountName ?? account} (${test.accountCurrency ?? "?"}). Escopos: ${test.scopes?.join(", ")}`,
  };
}

/* --------------------------------------------- WhatsApp Cloud API (Meta) */

/** Valida e grava a credencial da API oficial da Meta (token cifrado). */
export async function saveMetaWaIntegration(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const accessToken = String(formData.get("access_token") ?? "").trim();
  const wabaId = String(formData.get("waba_id") ?? "").trim();
  const phoneNumberId = String(formData.get("phone_number_id") ?? "").trim();

  const admin = createAdminClient();

  // Tudo vazio = desconectar.
  if (!accessToken && !wabaId && !phoneNumberId) {
    const { error } = await admin.from("meta_wa_integrations").delete().eq("area_id", ctx.area.id);
    if (error) return { error: `Falha ao remover: ${error.message}` };

    await audit(ctx.area.id, ctx.user.email, "config.meta_wa_disconnect", {});
    revalidatePath("/integracoes");
    revalidatePath("/disparos");
    return { ok: "API oficial desconectada." };
  }

  if (!/^\d{5,30}$/.test(wabaId)) return { error: "WABA ID inválido (só números)." };
  if (!/^\d{5,30}$/.test(phoneNumberId)) return { error: "Phone Number ID inválido (só números)." };

  // Sem token novo, mantém o já salvo e só atualiza os IDs.
  if (!accessToken) {
    const { data: existing } = await admin
      .from("meta_wa_integrations")
      .select("area_id")
      .eq("area_id", ctx.area.id)
      .maybeSingle();
    if (!existing) return { error: "Cole o token de acesso permanente." };

    const { error } = await admin
      .from("meta_wa_integrations")
      .update({ waba_id: wabaId, phone_number_id: phoneNumberId })
      .eq("area_id", ctx.area.id);
    if (error) return { error: `Falha ao salvar: ${error.message}` };

    revalidatePath("/integracoes");
    revalidatePath("/disparos");
    return { ok: "IDs atualizados (token mantido)." };
  }

  const test = await testMetaWaConnection(accessToken, phoneNumberId);
  if (!test.ok) return { error: test.error };

  const { error } = await admin.from("meta_wa_integrations").upsert(
    {
      area_id: ctx.area.id,
      access_token: await encryptSecret(accessToken),
      waba_id: wabaId,
      phone_number_id: phoneNumberId,
      display_phone: test.displayPhone,
      enabled: true,
    },
    { onConflict: "area_id" },
  );
  if (error) return { error: `Falha ao salvar: ${error.message}` };

  await audit(ctx.area.id, ctx.user.email, "config.meta_wa_connect", {
    waba_id: wabaId,
    phone_number_id: phoneNumberId,
  });

  revalidatePath("/integracoes");
  revalidatePath("/disparos");
  return { ok: `API oficial conectada${test.displayPhone ? ` · ${test.displayPhone}` : ""}.` };
}

/* ------------------------------------------ API pública (disparo oficial) */

export type ApiCredentialsState = FormState & { apiKey?: string; apiSecret?: string };

/**
 * Gera (ou troca) o par x-api-key / x-api-secret da área. O segredo em claro
 * só existe nesta resposta: no banco fica o sha256. Trocar invalida o par
 * anterior na hora; a configuração do webhook é mantida.
 */
export async function generateApiCredentials(_prev: ApiCredentialsState): Promise<ApiCredentialsState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const { apiKey, apiSecret, secretHash } = newCredentials();
  const { error } = await createAdminClient()
    .from("api_credentials")
    .upsert({ area_id: ctx.area.id, api_key: apiKey, secret_hash: secretHash }, { onConflict: "area_id" });
  if (error) return { error: `Falha ao gerar: ${error.message}` };

  await audit(ctx.area.id, ctx.user.email, "config.api_credentials_generate", { api_key: apiKey });
  revalidatePath("/integracoes");
  return { ok: "Credenciais geradas. Copie o segredo agora — ele não aparece de novo.", apiKey, apiSecret };
}

/** Apaga as credenciais (e o webhook) da área: a API para de aceitar o par na hora. */
export async function revokeApiCredentials(_prev: FormState): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const { error } = await createAdminClient().from("api_credentials").delete().eq("area_id", ctx.area.id);
  if (error) return { error: `Falha ao revogar: ${error.message}` };

  await audit(ctx.area.id, ctx.user.email, "config.api_credentials_revoke", {});
  revalidatePath("/integracoes");
  return { ok: "Credenciais revogadas." };
}

/** Salva URL e eventos do webhook da API pública. */
export async function saveApiWebhook(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const url = String(formData.get("webhook_url") ?? "").trim();
  const events = formData.getAll("event").map(String);
  if (url && events.length === 0) return { error: "Marque pelo menos um evento." };

  const result = await saveWebhookConfig(ctx.area.id, {
    url: url || null,
    events: events.length > 0 ? events : undefined,
    rotateSecret: formData.get("rotate_secret") === "on",
  });
  if (!result.ok) return { error: result.error };

  await audit(ctx.area.id, ctx.user.email, "config.api_webhook", { url: url || null, events });
  revalidatePath("/integracoes");
  return { ok: url ? "Webhook salvo e ligado." : "Webhook removido." };
}

/** Entrega um evento webhook.test agora. */
export async function testApiWebhook(_prev: FormState): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const result = await sendTestEvent(ctx.area.id);
  if (result.ok) return { ok: `Entregue · HTTP ${result.status}.` };
  return { error: `Não entregou: ${result.error ?? "sem resposta"}.` };
}

/* -------------------------------------------- API de Conversões da Meta */

/**
 * Confere o token antes de salvar.
 *
 * O token gerado em Gerenciador de Eventos → API de Conversões só ENVIA
 * eventos: ler o pixel (GET /{pixel}) responde "(#100) Missing Permission"
 * mesmo com tudo certo. Então:
 * só GET /me, que valida o token em si (inválido/expirado → recusa). O
 * pixel não dá para conferir sem enviar evento: pixel errado com token certo
 * aparece como falha (com a mensagem da Meta) no registro do primeiro envio.
 */
async function checkToken(token: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const graph = (path: string) =>
    fetch(
      `https://graph.facebook.com/${META_API_VERSION}/${path}${path.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`,
      { signal: AbortSignal.timeout(10_000) },
    ).then(async (res) => ({ ok: res.ok, status: res.status, body: (await res.json().catch(() => null)) as { id?: string; error?: { code?: number; error_subcode?: number; message?: string } } | null }));
  try {
    const me = await graph("me?fields=id");
    if (!me.ok || !me.body?.id) {
      return { ok: false, error: `token inválido ou expirado (${me.body?.error?.message ?? `HTTP ${me.status}`})` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "erro de rede" };
  }
}

/**
 * Pixel, token, código de teste e espelho no navegador. Token em branco
 * mantém o atual; tudo em branco remove a configuração (e desliga o envio).
 */
export async function saveCapiSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const pixelId = String(formData.get("pixel_id") ?? "").trim();
  const token = String(formData.get("access_token") ?? "").trim();
  const testCode = String(formData.get("test_event_code") ?? "").trim();
  const mirror = formData.get("mirror_browser") === "on" ? 1 : 0;
  const db = await getDb();

  const current = (await db
    .prepare("SELECT enabled, access_token FROM meta_capi_settings WHERE area_id = ?")
    .bind(ctx.area.id)
    .first()) as { enabled: number; access_token: string | null } | null;

  if (!pixelId && !token && !testCode) {
    await db.prepare("DELETE FROM meta_capi_settings WHERE area_id = ?").bind(ctx.area.id).run();
    await audit(ctx.area.id, ctx.user.email, "config.capi_remove", {});
    revalidatePath("/integracoes");
    return { ok: "Configuração da API de Conversões removida. Nada é enviado à Meta." };
  }

  if (!/^\d{5,20}$/.test(pixelId)) return { error: "ID do pixel inválido — é só o número (Gerenciador de Eventos → Configurações)." };
  if (testCode && !/^[A-Za-z0-9]{3,32}$/.test(testCode)) return { error: "Código de teste inválido (ex.: TEST12345)." };
  if (!token && !current?.access_token) return { error: "Cole o token de acesso da API de Conversões." };

  let tokenCipher = current?.access_token ?? null;
  if (token) {
    const check = await checkToken(token);
    if (!check.ok) {
      return { error: `A Meta recusou: ${check.error}. Gere o token em Gerenciador de Eventos → pixel → Configurações → API de Conversões → Gerar token de acesso.` };
    }
    tokenCipher = await encryptSecret(token);
  }

  await db
    .prepare(
      `INSERT INTO meta_capi_settings (area_id, enabled, pixel_id, access_token, test_event_code, mirror_browser, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       ON CONFLICT (area_id) DO UPDATE SET
         pixel_id = excluded.pixel_id, access_token = excluded.access_token,
         test_event_code = excluded.test_event_code, mirror_browser = excluded.mirror_browser,
         updated_at = excluded.updated_at`,
    )
    .bind(ctx.area.id, current?.enabled ?? 0, pixelId, tokenCipher, testCode || null, mirror)
    .run();

  await audit(ctx.area.id, ctx.user.email, "config.capi_save", {
    pixel_id: pixelId,
    test_event_code: Boolean(testCode),
    mirror_browser: Boolean(mirror),
    token_changed: Boolean(token),
  });
  revalidatePath("/integracoes");
  return {
    ok: current?.enabled
      ? "Salvo. O envio para a Meta continua LIGADO."
      : "Salvo. O envio está DESLIGADO — ligue a chave quando quiser começar a mandar para a Meta.",
  };
}

/** Chave liga/desliga do envio para a Meta. O rastreio no painel não muda. */
export async function setCapiEnabled(enabled: boolean): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };
  const db = await getDb();

  const row = (await db
    .prepare("SELECT pixel_id, access_token FROM meta_capi_settings WHERE area_id = ?")
    .bind(ctx.area.id)
    .first()) as { pixel_id: string | null; access_token: string | null } | null;

  if (enabled && (!row?.pixel_id || !row.access_token)) {
    return { error: "Salve o pixel e o token antes de ligar o envio." };
  }
  if (row) {
    await db
      .prepare("UPDATE meta_capi_settings SET enabled = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE area_id = ?")
      .bind(enabled ? 1 : 0, ctx.area.id)
      .run();
  }

  await audit(ctx.area.id, ctx.user.email, enabled ? "config.capi_on" : "config.capi_off", {});
  revalidatePath("/integracoes");
  return { ok: enabled ? "Envio para a Meta LIGADO." : "Envio para a Meta DESLIGADO." };
}

/** Reenvia agora as falhas da área (o cron também tenta 1x por dia). */
export async function retryCapiFailures(_prev: FormState): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };
  try {
    const { retried, sent } = await retryFailedCapi(ctx.area.id);
    revalidatePath("/visitantes");
    if (retried === 0) return { ok: "Nenhuma falha para reenviar." };
    return { ok: `${sent} de ${retried} reenviado(s) com sucesso.` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Falha ao reenviar." };
  }
}

/* ------------------------------------- mensagem automática p/ leads da Meta */

const FRAGMENT_PREFIX = "frag:";

/**
 * Texto-base + frases por resposta. Os campos de frase chegam como
 * `frag:<pergunta>|<resposta>` (cada parte com encodeURIComponent).
 */
export async function saveLeadMessage(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const template = String(formData.get("template") ?? "").trim();
  if (!template) return { error: "Escreva o texto-base da mensagem." };
  if (template.length > 3000) return { error: "Texto-base longo demais (máx. 3000 caracteres)." };

  const fragments: Record<string, Record<string, string>> = {};
  for (const [name, value] of formData.entries()) {
    if (!name.startsWith(FRAGMENT_PREFIX) || typeof value !== "string") continue;
    const text = value.trim();
    if (!text) continue;
    const [q, a] = name.slice(FRAGMENT_PREFIX.length).split("|");
    if (q === undefined || a === undefined) continue;
    const question = decodeURIComponent(q);
    const answer = decodeURIComponent(a);
    (fragments[question] ??= {})[answer] = text.slice(0, 600);
  }

  const db = await getDb();
  await db
    .prepare(
      `INSERT INTO lead_message_settings (area_id, template, fragments, updated_at)
       VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       ON CONFLICT (area_id) DO UPDATE SET
         template = excluded.template, fragments = excluded.fragments, updated_at = excluded.updated_at`,
    )
    .bind(ctx.area.id, template, JSON.stringify(fragments))
    .run();

  await audit(ctx.area.id, ctx.user.email, "config.lead_message_save", {
    phrases: Object.values(fragments).reduce((n, a) => n + Object.keys(a).length, 0),
  });
  revalidatePath("/integracoes");
  return { ok: "Mensagem salva." };
}

/**
 * Liga/desliga o envio automático. Ao LIGAR, grava enabled_at = agora: só
 * leads que chegarem a partir daqui recebem mensagem.
 */
export async function setLeadMessageEnabled(enabled: boolean): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };
  const db = await getDb();

  if (enabled) {
    const row = (await db
      .prepare("SELECT template FROM lead_message_settings WHERE area_id = ?")
      .bind(ctx.area.id)
      .first()) as { template: string | null } | null;
    if (!row?.template?.trim()) return { error: "Salve o texto da mensagem antes de ligar." };
    const wa = await db
      .prepare("SELECT 1 FROM whatsapp_integrations WHERE area_id = ? AND enabled = 1 AND api_key IS NOT NULL")
      .bind(ctx.area.id)
      .first();
    if (!wa) return { error: "Conecte o WhatsApp (Evolution API) no card de avisos antes de ligar." };
    await db
      .prepare(
        `UPDATE lead_message_settings SET enabled = 1,
           enabled_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE area_id = ?`,
      )
      .bind(ctx.area.id)
      .run();
  } else {
    await db
      .prepare("UPDATE lead_message_settings SET enabled = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE area_id = ?")
      .bind(ctx.area.id)
      .run();
  }

  await audit(ctx.area.id, ctx.user.email, enabled ? "config.lead_message_on" : "config.lead_message_off", {});
  revalidatePath("/integracoes");
  return {
    ok: enabled
      ? "LIGADO. Cada lead novo (a partir de agora) recebe a mensagem no WhatsApp."
      : "DESLIGADO. Nenhuma mensagem automática sai.",
  };
}

/**
 * Webhook "leadgen" da Meta: guarda App ID + App Secret (cifrado), gera o
 * verify token, assina o app e instala o app nas Páginas.
 */
export async function connectLeadgenWebhook(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const appId = String(formData.get("app_id") ?? "").trim();
  const appSecret = String(formData.get("app_secret") ?? "").trim();
  const callbackBase = String(formData.get("callback_base") ?? "").trim();
  if (!/^\d{5,25}$/.test(appId)) return { error: "App ID inválido — é o número em developers.facebook.com → seu app." };
  if (appSecret && !/^[a-f0-9]{32}$/i.test(appSecret)) {
    return { error: "App Secret inválido — 32 caracteres, em Configurações → Básico do app." };
  }
  if (!/^https:\/\/[^\s/]+$/.test(callbackBase)) return { error: "O painel precisa estar em https para a Meta chamar o webhook." };

  const db = await getDb();
  const current = (await db
    .prepare("SELECT app_secret, verify_token FROM meta_leadgen_webhook WHERE area_id = ?")
    .bind(ctx.area.id)
    .first()) as { app_secret: string | null; verify_token: string | null } | null;
  if (!appSecret && !current?.app_secret) return { error: "Cole o App Secret." };

  const { decryptSecret } = await import("@/lib/crypto");
  const secretPlain = appSecret || (await decryptSecret(current!.app_secret!));
  const secretCipher = appSecret ? await encryptSecret(appSecret) : current!.app_secret!;
  const verifyToken = current?.verify_token ?? crypto.randomUUID().replace(/-/g, "");

  await db
    .prepare(
      `INSERT INTO meta_leadgen_webhook (area_id, app_id, app_secret, verify_token, updated_at)
       VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       ON CONFLICT (area_id) DO UPDATE SET
         app_id = excluded.app_id, app_secret = excluded.app_secret,
         verify_token = excluded.verify_token, updated_at = excluded.updated_at`,
    )
    .bind(ctx.area.id, appId, secretCipher, verifyToken)
    .run();

  const area = (await db
    .prepare("SELECT public_token FROM areas WHERE id = ?")
    .bind(ctx.area.id)
    .first()) as { public_token: string } | null;
  const callbackUrl = `${callbackBase}/api/webhook/meta-leads?a=${area?.public_token ?? ""}`;

  const { subscribeApp, subscribePages } = await import("@/lib/meta/leadgen-webhook");
  const app = await subscribeApp(appId, secretPlain, callbackUrl, verifyToken);
  const pages = app.ok ? await subscribePages(ctx.area.id) : { pages: [], error: null };

  await audit(ctx.area.id, ctx.user.email, "config.leadgen_webhook", {
    app_id: appId,
    secret_changed: Boolean(appSecret),
    app_ok: app.ok,
    pages: pages.pages.map((p) => ({ name: p.name, ok: p.ok })),
  });
  revalidatePath("/integracoes");

  if (!app.ok) {
    return { error: `Salvo, mas a Meta recusou a assinatura do app: ${app.error}. Confira App ID/Secret e se o app está publicado (Live).` };
  }
  if (pages.error) {
    return { error: `App assinado, mas nenhuma Página foi instalada: ${pages.error}. O token da conta precisa de pages_show_list e pages_manage_metadata.` };
  }
  const okPages = pages.pages.filter((p) => p.ok).map((p) => p.name);
  const failed = pages.pages.filter((p) => !p.ok).map((p) => `${p.name} (${p.error})`);
  return {
    ...(failed.length ? { error: `Falhou em: ${failed.join("; ")}` } : {}),
    ok: `Webhook conectado. Páginas recebendo leads na hora: ${okPages.join(", ") || "nenhuma"}.`,
  };
}

/** Payload de um envio da CAPI (só da área ativa), carregado ao abrir a linha. */
export async function getCapiPayload(id: string): Promise<CapiEventDetail | null> {
  if (typeof id !== "string" || id.length > 64) return null;
  const user = await getCurrentUser();
  if (!user) return null;
  const area = await getActiveArea();
  if (!area) return null;
  return getCapiEventDetail(area.id, id);
}
