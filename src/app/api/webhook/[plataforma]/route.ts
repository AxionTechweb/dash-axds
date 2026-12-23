import { createHmac } from "node:crypto";

import { after } from "next/server";

import { json } from "@/lib/capture";
import { applySaleAccess } from "@/lib/billing/product-access";
import {
  getPlatform,
  mapStatus,
  type CheckoutPlatform,
} from "@/lib/checkout/platforms";
import { enqueueEmail, processEmailQueue } from "@/lib/email/automation";
import { suggestEmailTypoFix } from "@/lib/email-typo";
import type { DispatchTrigger } from "@/lib/meta-wa/constants";
import { enqueueDispatch, processDispatchQueue } from "@/lib/meta-wa/dispatch";
import { rateLimit } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  extractAdId,
  firstNumber,
  firstString,
  get,
  normalizeCountry,
  normalizePaymentMethod,
  pickAdId,
  resolveWebhookArea,
  safeEqual,
  savePurchase,
} from "@/lib/webhooks/common";
import { notifyPurchaseChange } from "@/lib/push-events";
import { sendPurchase } from "@/lib/capi";
import { fetchAsaasCustomer } from "@/lib/checkout/asaas-customer";
import { notifyArea } from "@/lib/whatsapp/client";

/**
 * POST /api/webhook/<plataforma>?a=<public_token_da_area>
 *
 * Rota ÚNICA para todas as plataformas de checkout. Tudo que varia — como
 * autenticar, onde estão os campos, como traduzir o status — vem do registro em
 * `src/lib/checkout/platforms.ts`. Adicionar plataforma não exige código novo.
 *
 * Autenticação: sempre pelo mecanismo NATIVO da plataforma. O token na URL só
 * ROTEIA para a área — nunca autoriza nada.
 *
 * NADA é enviado para Meta/GA4 aqui — apenas gravamos a compra.
 */

export const dynamic = "force-dynamic";

/* ------------------------------------------------------------ autenticação */

/**
 * Confere a prova de autenticidade conforme o modo declarado pela plataforma.
 * Todas as comparações são em tempo constante.
 */
/** HMAC-SHA256 de "<timestamp>.<corpo bruto>", assinatura "<prefixo><hex>" (ex.: Cakto "v1="). */
function verifyTimestampedHmac(
  cfg: NonNullable<CheckoutPlatform["auth"]["timestampedHmac"]>,
  secret: string,
  request: Request,
  rawBody: string,
): boolean {
  const signature = request.headers.get(cfg.signatureHeader);
  const timestamp = request.headers.get(cfg.timestampHeader);
  if (!signature || !timestamp) return false;
  const provided = signature
    .split(",")
    .map((part) => part.trim())
    .find((part) => part.startsWith(cfg.prefix))
    ?.slice(cfg.prefix.length)
    .toLowerCase();
  if (!provided) return false;
  const digest = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  return safeEqual(digest, provided);
}

/**
 * Diagnóstico de falha SEM valores: se o campo de segredo veio no corpo e o
 * tamanho dele contra o do segredo salvo, e se veio header de assinatura.
 */
function authDiagnostics(platform: CheckoutPlatform, secret: string, request: Request, payload: unknown): string {
  const parts: string[] = [];
  if (platform.auth.mode === "body-token") {
    const provided = firstString(payload, platform.auth.bodyPaths ?? []);
    parts.push(
      provided
        ? `campo do corpo presente (${provided.length} caracteres; salvo no painel: ${secret.length})`
        : "campo do corpo AUSENTE",
    );
  }
  const ts = platform.auth.timestampedHmac;
  if (ts) {
    parts.push(
      `assinatura ${request.headers.get(ts.signatureHeader) ? "presente" : "ausente"}, timestamp ${request.headers.get(ts.timestampHeader) ? "presente" : "ausente"}`,
    );
  }
  return parts.join("; ");
}

function authenticate(
  platform: CheckoutPlatform,
  secret: string,
  request: Request,
  url: URL,
  rawBody: string,
  payload: unknown,
): boolean {
  const { auth } = platform;

  if (auth.timestampedHmac && verifyTimestampedHmac(auth.timestampedHmac, secret, request, rawBody)) {
    return true;
  }

  if (auth.mode === "header-token") {
    return (auth.headers ?? []).some((name) => {
      const value = request.headers.get(name);
      if (!value) return false;
      // Aceita "Bearer <token>" além do valor cru (comum em `authorization`).
      const bare = value.replace(/^Bearer\s+/i, "").trim();
      return safeEqual(bare, secret);
    });
  }

  if (auth.mode === "body-token") {
    const provided = firstString(payload, auth.bodyPaths ?? []);
    return provided ? safeEqual(provided, secret) : false;
  }

  if (auth.mode === "query-token") {
    return (auth.queryParams ?? []).some((name) => {
      const value = url.searchParams.get(name);
      return value ? safeEqual(value, secret) : false;
    });
  }

  // hmac: assinatura do CORPO BRUTO, em header ou query string.
  const candidates = [
    ...(auth.headers ?? []).map((h) => request.headers.get(h)),
    ...(auth.queryParams ?? []).map((q) => url.searchParams.get(q)),
  ].filter((v): v is string => Boolean(v));

  if (candidates.length === 0) return false;

  const algorithms = auth.algorithms ?? ["sha256"];

  return candidates.some((provided) => {
    // Alguns provedores prefixam o algoritmo: "sha256=<hex>".
    const clean = provided.includes("=")
      ? provided.slice(provided.indexOf("=") + 1)
      : provided;

    return algorithms.some((algo) => {
      const digest = createHmac(algo, secret).update(rawBody).digest("hex");
      return safeEqual(digest, clean.trim().toLowerCase());
    });
  });
}

/* --------------------------------------------------------------- extração */

/**
 * Valor monetário. Só divide por 100 quando a plataforma DECLARA centavos.
 * Quando é `"unknown"`, usamos como está — de propósito: gravar um valor 100×
 * menor passaria despercebido, enquanto o valor cru é conferível contra a
 * venda real e o `raw_webhook` fica salvo de qualquer jeito.
 */
function normalizeAmount(
  platform: CheckoutPlatform,
  value: number | null,
  source?: unknown,
): number | null {
  if (value === null) return null;
  const reais =
    platform.centsUnless !== undefined &&
    new RegExp(platform.centsUnless.pattern).test(firstString(source, [platform.centsUnless.path]) ?? "");
  if (platform.amountInCents === true && !reais && Number.isInteger(value)) {
    return value / 100;
  }
  return value;
}

/** O payload casa com algum grupo de `acceptOnly`? (sem diferenciar maiúsculas) */
function accepted(groups: Record<string, string[]>[], source: unknown): boolean {
  return groups.some((group) =>
    Object.entries(group).every(([path, values]) => {
      const got = firstString(source, [path])?.trim().toLowerCase();
      return got !== undefined && values.some((v) => v.toLowerCase() === got);
    }),
  );
}

/** Desempacota "ig|social|bio|null|null" na ordem declarada pela plataforma. */
function unpackPiped(
  platform: CheckoutPlatform,
  packed: string | null,
): Partial<Record<"source" | "medium" | "campaign" | "term" | "content", string>> {
  const order = platform.pipedTrackingOrder;
  if (!order || !packed || !packed.includes("|")) return {};

  const parts = packed.split("|");
  const out: Record<string, string> = {};

  order.forEach((key, index) => {
    const raw = parts[index]?.trim();
    // Rastreadores escrevem "null"/"undefined" literalmente quando não têm valor.
    if (raw && !/^(null|undefined|-)$/i.test(raw)) out[key] = raw;
  });

  return out;
}

/**
 * Achata um array de rastreio `[{chave, valor}]` (ex.: `saleMetas` da Greenn)
 * num objeto exposto em `_meta`, para que os caminhos possam referenciar
 * `_meta.utm_content`. Devolve o payload como está quando a plataforma não
 * declara `metaArray` ou o array não existe.
 */
function withMeta(platform: CheckoutPlatform, payload: unknown): unknown {
  const cfg = platform.metaArray;
  if (!cfg || typeof payload !== "object" || payload === null) return payload;

  const arr = get(payload, cfg.path);
  if (!Array.isArray(arr)) return payload;

  const meta: Record<string, unknown> = {};
  for (const item of arr) {
    if (item && typeof item === "object") {
      const k = (item as Record<string, unknown>)[cfg.keyField];
      const v = (item as Record<string, unknown>)[cfg.valueField];
      if (typeof k === "string") meta[k] = v;
    }
  }

  return { ...(payload as Record<string, unknown>), _meta: meta };
}

/**
 * Desmonta o campo de rastreio em texto livre (`refQuery`) em `_ref.<chave>`:
 * aceita query string (`utm_content=123&sck=abc`) ou só o ad_id (dígitos).
 * Qualquer outra coisa (ex.: um código de pedido) é ignorada — tirar dígitos
 * de "pedido_12345678" daria um ad_id falso.
 */
function withRef(platform: CheckoutPlatform, payload: unknown): unknown {
  if (!platform.refQuery || typeof payload !== "object" || payload === null) {
    return payload;
  }
  const raw = get(payload, platform.refQuery);
  if (typeof raw !== "string" || !raw.trim()) return payload;
  const value = raw.trim();

  const ref: Record<string, string> = {};
  if (/^\d{5,25}$/.test(value)) {
    ref.ad_id = value;
  } else if (value.includes("=")) {
    for (const [k, v] of new URLSearchParams(value.replace(/^\?/, ""))) {
      if (v.trim()) ref[k.trim().toLowerCase()] = v.trim();
    }
  }
  return { ...(payload as Record<string, unknown>), _ref: ref };
}

/** Busca o cliente na API da plataforma e expõe em `_customer`. */
async function withCustomer(
  platform: CheckoutPlatform,
  payload: unknown,
  apiKey: string | null | undefined,
): Promise<unknown> {
  if (platform.enrichCustomer !== "asaas" || !apiKey) return payload;
  if (typeof payload !== "object" || payload === null) return payload;
  const customerId = get(payload, "payment.customer");
  if (typeof customerId !== "string") return payload;
  const customer = await fetchAsaasCustomer(apiKey, customerId);
  return customer
    ? { ...(payload as Record<string, unknown>), _customer: customer }
    : payload;
}

/** Trata os valores-sentinela da plataforma ("Não Informado") como vazio. */
function deplaceholder(
  platform: CheckoutPlatform,
  value: string | null,
): string | null {
  if (!value || !platform.placeholders) return value;
  const v = value.trim().toLowerCase();
  return platform.placeholders.some((p) => p.trim().toLowerCase() === v)
    ? null
    : value;
}

/* ------------------------------------------------------- disparo (Meta) */

function purchaseTrigger(status: string): DispatchTrigger | null {
  if (status === "approved") return "approved";
  if (status === "waiting_payment" || status === "pending") return "waiting_payment";
  if (status === "abandoned") return "abandoned";
  return null;
}

/**
 * Nome do comprador no próprio payload: irmão do campo de e-mail da
 * plataforma (customer.email → customer.name / full_name / nome…).
 */
function payloadName(source: unknown, emailPaths: string[]): string | null {
  const keys = ["name", "full_name", "fullName", "nome", "Name", "FullName", "nome_completo"];
  for (const path of emailPaths) {
    const parent = path.includes(".") ? path.slice(0, path.lastIndexOf(".")) : "";
    const prefix = parent ? `${parent}.` : "";
    const direct = firstString(source, keys.map((k) => prefix + k));
    if (direct) return direct;
    const first = firstString(source, [`${prefix}first_name`, `${prefix}firstName`]);
    if (first) {
      const last = firstString(source, [`${prefix}last_name`, `${prefix}lastName`]);
      return last ? `${first} ${last}` : first;
    }
  }
  return null;
}

/** Nome do comprador, quando o visitante já foi identificado pela captura. */
async function visitorName(
  areaId: string,
  userId: string | null,
  email: string | null,
  telefone: string | null,
): Promise<string | null> {
  try {
    // Uma consulta .eq por campo, em ordem de confiança. Nada de .or() com
    // interpolação: sck/e-mail vêm do comprador e virariam filtro PostgREST.
    const admin = createAdminClient();
    const lookups: [string, string | null][] = [
      ["user_id", userId],
      ["email", email],
      ["telefone", telefone],
    ];
    for (const [column, value] of lookups) {
      if (!value) continue;
      const { data } = await admin
        .from("visitors")
        .select("nome")
        .eq("area_id", areaId)
        .eq(column, value)
        .not("nome", "is", null)
        .limit(1)
        .maybeSingle();
      if (data?.nome) return data.nome as string;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Corrige sozinho um e-mail com erro de digitação no domínio (ex.:
 * "a996205238@gmai.com" → "...@gmail.com") ANTES de gravar a compra — pedido
 * do usuário depois de um caso real em que o acesso foi negado por causa
 * disso. Mesma heurística (distância de edição <= 2 contra provedores
 * comuns) já usada pelo agente de suporte pra SUGERIR, só que aqui aplica
 * direto, sem esperar confirmação — por isso toda correção é registrada no
 * audit_log E avisada no WhatsApp da equipe, pra dar pra auditar depois (não
 * é uma automação "silenciosa").
 */
async function correctEmailTypo(
  areaId: string,
  platformId: string,
  transactionId: string,
  email: string | null,
): Promise<string | null> {
  if (!email) return email;

  const normalized = email.trim().toLowerCase();
  const corrected = suggestEmailTypoFix(normalized);
  if (!corrected || corrected === normalized) return email;

  try {
    const admin = createAdminClient();
    await admin.from("audit_log").insert({
      area_id: areaId,
      actor_email: null,
      action: "webhook.email_typo_corrected",
      target_type: "purchase",
      details: {
        plataforma: platformId,
        transaction_id: transactionId,
        original_email: normalized,
        corrected_email: corrected,
      },
    });
  } catch (err) {
    console.error("[webhook] falha ao registrar correção de e-mail:", err);
  }

  await notifyArea(
    areaId,
    `✏️ E-mail corrigido automaticamente num webhook de compra (${platformId}).\nOriginal: ${normalized}\nCorrigido: ${corrected}\nTransação: ${transactionId}`,
  );

  return corrected;
}

/* ------------------------------------------------------------------ rota */

export async function POST(
  request: Request,
  { params }: { params: Promise<{ plataforma: string }> },
) {
  const { plataforma } = await params;

  const platform = getPlatform(plataforma);
  if (!platform) return json({ error: "unknown_platform" }, 404);

  const url = new URL(request.url);
  const token = url.searchParams.get("a") ?? "";
  if (!token) return json({ error: "missing_area_token" }, 400);

  // Rate limit generoso: não pode derrubar rajadas legítimas da plataforma.
  if (!(await rateLimit(`webhook:${platform.id}:${token}`, 600, 60))) {
    return json({ error: "rate_limited" }, 429);
  }

  const area = await resolveWebhookArea(token, platform.id);
  if (!area) return json({ error: "area_not_found" }, 404);
  if (!area.secret) return json({ error: "secret_not_configured" }, 503);

  // Corpo BRUTO primeiro: o HMAC precisa dos bytes exatos, antes do parse.
  const rawBody = await request.text();

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  if (!authenticate(platform, area.secret, request, url, rawBody, payload)) {
    /**
     * Ajuda de diagnóstico para plataformas ainda não confirmadas: registra os
     * NOMES dos headers recebidos (nunca os valores) para descobrir qual delas
     * a plataforma realmente usa. Nome de header não é segredo.
     */
    if (!platform.confirmed) {
      console.warn(
        `[webhook/${platform.id}] autenticação falhou. Headers recebidos: ${[...request.headers.keys()].join(", ")}. ${authDiagnostics(platform, area.secret, request, payload)}`,
      );
    }
    return json({ error: "invalid_signature" }, 401);
  }

  // Achata arrays de rastreio (ex.: `saleMetas` da Greenn) em `_meta.<chave>`.
  // `_ref` (rastreio em texto livre) e `_customer` (cliente buscado na API).
  const source = await withCustomer(
    platform,
    withRef(platform, withMeta(platform, payload)),
    area.apiKey,
  );
  const { paths } = platform;

  // Leitura de texto tratando os valores-sentinela da plataforma como vazio.
  const pick = (candidates: string[] | undefined) =>
    deplaceholder(platform, firstString(source, candidates ?? []));

  // Plataforma que manda outros eventos no mesmo webhook (ex.: débito no BTG).
  if (platform.acceptOnly && !accepted(platform.acceptOnly, source)) {
    return json({ ok: true, ignored: "event_not_tracked" }, 200);
  }

  const rawStatus = firstString(source, paths.status);
  const rawEvent = firstString(source, paths.event ?? []);

  const transactionId = firstString(source, paths.transaction);
  if (!transactionId) {
    // Cancelamento de assinatura não tem transação, mas corta o acesso ao painel
    // de quem comprou pelo checkout (Admin › Cobrança › Acesso por venda).
    if (/SUBSCRIPTION_CANCEL/i.test(`${rawStatus ?? ""} ${rawEvent ?? ""}`)) {
      const email = pick(paths.email);
      const produto = pick(paths.product);
      after(() =>
        applySaleAccess({
          areaId: area.areaId, plataforma: platform.id, status: "canceled", rawStatus, rawEvent,
          produto, email, nome: null, telefone: null, valor: null, metodo: null, transactionId: null,
        }),
      );
      return json({ ok: true, handled: "subscription_cancel" }, 200);
    }
    // Sem chave de idempotência não dá para gravar; 200 evita reenvio infinito.
    console.warn(`[webhook/${platform.id}] payload sem transaction id`);
    return json({ ok: true, ignored: "missing_transaction" }, 200);
  }

  const status = mapStatus(platform, rawStatus, rawEvent);

  const rawUserId = pick(paths.userId);
  const piped = unpackPiped(platform, rawUserId);

  /**
   * UTMs: o que veio em campo próprio ganha; o pacote por pipe entra como
   * complemento. É o que faz a atribuição funcionar sem captura própria.
   */
  const utm = {
    source: pick(paths.utmSource) ?? piped.source ?? null,
    medium: pick(paths.utmMedium) ?? piped.medium ?? null,
    campaign: pick(paths.utmCampaign) ?? piped.campaign ?? null,
    term: pick(paths.utmTerm) ?? piped.term ?? null,
    content: pick(paths.utmContent) ?? piped.content ?? null,
  };

  /**
   * ad_id, em ordem de precedência: campos nativos da plataforma → utm_content
   * → última posição do pacote por pipe.
   *
   * `pickAdId` percorre TODOS os caminhos candidatos até achar um id válido —
   * um campo preenchido com lixo (ex.: `src=organico`) não bloqueia os
   * seguintes. E `extractAdId` desmonta campos compostos (o `xcod` da Hotmart
   * chega como "<algo>_<ad_id>"), respeitando o `adIdSegment` da plataforma.
   */
  const segment = platform.adIdSegment;
  const adId =
    pickAdId(source, paths.adId, segment) ??
    extractAdId(utm.content, segment) ??
    extractAdId(piped.content ?? null, segment);

  const geo = {
    country: normalizeCountry(pick(paths.geoCountry)),
    region: pick(paths.geoRegion),
    city: pick(paths.geoCity),
  };

  const email = await correctEmailTypo(
    area.areaId,
    platform.id,
    transactionId,
    pick(paths.email),
  );
  const telefone = pick(paths.phone);
  const produto = pick(paths.product);
  const valor = normalizeAmount(platform, firstNumber(source, paths.value), source);
  const liquido = normalizeAmount(
    platform,
    firstNumber(source, paths.netValue ?? []),
    source,
  );
  const taxaPlataforma =
    normalizeAmount(platform, firstNumber(source, paths.fee ?? []), source) ??
    (valor !== null && liquido !== null && valor >= liquido
      ? Math.round((valor - liquido) * 100) / 100
      : null);
  const moeda = pick(paths.currency);

  // Status anterior desta transação: a notificação push só sai quando o
  // status MUDA (webhook reenviado com o mesmo status não notifica de novo).
  const { data: previous } = await createAdminClient()
    .from("purchases")
    .select("status")
    .eq("area_id", area.areaId)
    .eq("transaction_id", transactionId)
    .maybeSingle();
  const previousStatus = (previous?.status as string | undefined) ?? null;

  try {
    await savePurchase({
      areaId: area.areaId,
      transactionId,
      plataforma: platform.id,
      status,
      // Se o `sck` era um pacote de UTMs, ele NÃO é um id de visitante.
      userId: piped.source ? null : rawUserId,
      email,
      telefone,
      produto,
      valor,
      taxaPlataforma,
      moeda,
      paymentMethod: normalizePaymentMethod(pick(paths.paymentMethod) ?? platform.fixedPaymentMethod ?? null),
      adId,
      // raw_webhook = payload ORIGINAL (sem o _meta sintético).
      raw: payload,
      utm,
      geo,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[webhook/${platform.id}] falha ao gravar compra:`, err);

    // Payload inválido é erro PERMANENTE: responder 2xx evita reenvio infinito
    // pela plataforma. Falha de infraestrutura devolve 500 para haver retry.
    if (message.startsWith("Payload de compra inválido")) {
      return json({ ok: true, ignored: "invalid_payload" }, 200);
    }
    return json({ error: "storage_error" }, 500);
  }

  // Disparo pela API oficial da Meta: só ENFILEIRA (regra desligada = no-op);
  // o envio roda depois da resposta e nunca afeta o retorno ao checkout.
  const trigger = purchaseTrigger(status);
  const buyerName = payloadName(source, paths.email);
  if (trigger) {
    after(async () => {
      const nome = buyerName ?? (await visitorName(area.areaId, rawUserId, email, telefone));
      const queued = await enqueueEmail({
        areaId: area.areaId,
        trigger,
        sourceRef: transactionId,
        email,
        context: { nome, email, telefone, produto, valor, moeda },
      });
      if (queued) await processEmailQueue({ areaId: area.areaId, limit: 10, maxMs: 15_000 });
      const ready = await enqueueDispatch({
        areaId: area.areaId,
        trigger,
        sourceRef: transactionId,
        telefone,
        context: { nome, email, produto, valor, moeda },
      });
      if (ready) await processDispatchQueue({ areaId: area.areaId, limit: 20, maxMs: 20_000 });
    });
  }

  // API de Conversões da Meta: Purchase quando a venda VIRA aprovada (chave
  // desligada ou sem pixel = no-op; reentrega não duplica — event_id fixo).
  if (status === "approved" && previousStatus !== "approved" && !platform.skipConversionsApi) {
    after(() => sendPurchase(area.areaId, transactionId, buyerName));
  }

  // Acesso ao painel por venda (regras em Admin › Cobrança; sem regra = nada).
  const paymentLabel = pick(paths.paymentMethod) ?? platform.fixedPaymentMethod ?? null;
  after(() =>
    applySaleAccess({
      areaId: area.areaId, plataforma: platform.id, status, rawStatus, rawEvent, produto, email,
      nome: buyerName, telefone, valor, metodo: paymentLabel, transactionId,
    }),
  );

  // Push no celular: venda aprovada, reembolso, chargeback (+ meta do mês).
  after(() =>
    notifyPurchaseChange({ areaId: area.areaId, previousStatus, status, valor, moeda, produto }),
  );

  return json({ ok: true }, 200);
}
