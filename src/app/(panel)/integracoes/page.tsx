import { Check, CircleDashed } from "lucide-react";
import type { Metadata } from "next";
import { headers } from "next/headers";

import { Card, CardHeader, CardLabel } from "@/components/ui/card";
import { getAccess } from "@/lib/access";
import { getActiveArea } from "@/lib/areas";
import { getPlatform } from "@/lib/checkout/platforms";
import { WEBHOOK_EVENTS } from "@/lib/public-api/events";
import { readWebhookConfig } from "@/lib/public-api/webhook-config";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

import { getCapiSettings } from "@/lib/capi";
import {
  getLatestLeadForPreview,
  getLeadMessageSettings,
  getLeadQuestionCatalog,
  listLeadMessageLog,
} from "@/lib/meta/lead-autosend";
import { getLeadgenWebhook } from "@/lib/meta/leadgen-webhook";
import { getTrackerPublic } from "@/lib/tracker/settings";

import { ApiPublicConnect } from "./api-public-connect";
import { CapiConnect } from "./capi-connect";
import { CheckoutConnect } from "./checkout-connect";
import { Ga4Connect } from "./ga4-connect";
import { LeadMessageConnect } from "./lead-message-connect";
import { CopyBox } from "./integration-forms";
import { MetaConnect, type AccountRow } from "./meta-connect";
import { MetaWaConnect } from "./meta-wa-connect";
import { TrackerConnect } from "./tracker-connect";
import { VturbConnect, type VturbPlayerRow } from "./vturb-connect";
import { WhatsappConnect } from "./whatsapp-connect";

export const metadata: Metadata = { title: "Integrações" };
export const dynamic = "force-dynamic";

/** Base pública da instância (para montar as URLs de webhook). */
async function getBaseUrl(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto =
    h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export default async function IntegracoesPage() {
  const activeArea = await getActiveArea();
  if (!activeArea) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">
          Crie uma área para configurar as integrações.
        </p>
      </Card>
    );
  }

  const supabase = await createClient();
  const baseUrl = await getBaseUrl();
  const [access, tracker] = await Promise.all([getAccess(), getTrackerPublic()]);

  const [
    { data: accountsData },
    { data: areaRow },
    { data: integrations },
    { data: vturbPlayersData },
    { data: ga4Row },
    { data: whatsappRow },
    { data: metaWaRow },
  ] = await Promise.all([
    supabase
      .from("meta_ad_accounts")
      .select("id, label, ad_account_id, ads_token, alerts_muted")
      .eq("area_id", activeArea.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("areas")
      .select("public_token")
      .eq("id", activeArea.id)
      .maybeSingle(),
    supabase
      .from("checkout_integrations")
      .select("plataforma, secret, enabled")
      .eq("area_id", activeArea.id),
    supabase
      .from("vturb_players")
      .select("id, player_id, label")
      .eq("area_id", activeArea.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("ga4_integrations")
      .select("property_id, service_account_json, enabled")
      .eq("area_id", activeArea.id)
      .maybeSingle(),
    supabase
      .from("whatsapp_integrations")
      .select("base_url, instance, api_key, target_number, enabled")
      .eq("area_id", activeArea.id)
      .maybeSingle(),
    supabase
      .from("meta_wa_integrations")
      .select("access_token, waba_id, phone_number_id, display_phone, enabled")
      .eq("area_id", activeArea.id)
      .maybeSingle(),
  ]);

  const accounts: AccountRow[] = (accountsData ?? []).map((row) => ({
    id: row.id as string,
    label: row.label as string,
    ad_account_id: row.ad_account_id as string,
    // Nunca expomos o ciphertext: só se existe ou não.
    hasToken: Boolean(row.ads_token),
    alertsMuted: Boolean(row.alerts_muted),
  }));

  const publicToken = (areaRow?.public_token as string) ?? "";

  const configured = (integrations ?? [])
    .filter((row) => row.secret && row.enabled !== false)
    .map((row) => row.plataforma as string);

  const vturbPlayers: VturbPlayerRow[] = (vturbPlayersData ?? []).map((row) => ({
    id: row.id as string,
    playerId: row.player_id as string,
    label: row.label as string,
  }));

  const ga4On = Boolean(ga4Row?.service_account_json && ga4Row?.enabled !== false);
  const whatsappOn = Boolean(whatsappRow?.api_key && whatsappRow?.enabled !== false);
  const metaWaOn = Boolean(metaWaRow?.access_token && metaWaRow?.enabled !== false);

  // Credenciais da API pública: sem policy para o browser, lidas pelo servidor.
  const [{ data: apiCred }, apiWebhook] = metaWaOn
    ? await Promise.all([
        createAdminClient()
          .from("api_credentials")
          .select("api_key, last_used_at")
          .eq("area_id", activeArea.id)
          .maybeSingle(),
        readWebhookConfig(activeArea.id),
      ])
    : [{ data: null }, null];

  const [leadMsg, leadQuestions, leadPreview, leadLog, leadgenHook] = await Promise.all([
    getLeadMessageSettings(activeArea.id),
    getLeadQuestionCatalog(activeArea.id),
    getLatestLeadForPreview(activeArea.id),
    listLeadMessageLog(activeArea.id),
    getLeadgenWebhook(activeArea.id),
  ]);
  const capi = await getCapiSettings(activeArea.id);

  const metaOn = accounts.some((a) => a.hasToken);
  const checkoutOn = configured.length > 0;
  const vturbOn = vturbPlayers.length > 0;

  const connectedLabels = configured
    .map((id) => getPlatform(id)?.label ?? id)
    .join(", ");

  const status = [
    {
      label: metaOn
        ? `Meta conectada · ${accounts.length} conta(s)`
        : "Conectar conta de anúncios da Meta",
      done: metaOn,
    },
    {
      label: checkoutOn
        ? `Checkout conectado · ${connectedLabels}`
        : "Conectar a plataforma de checkout",
      done: checkoutOn,
    },
    {
      label: capi.enabled
        ? `API de Conversões da Meta ligada · pixel ${capi.pixelId}`
        : "API de Conversões da Meta desligada (opcional)",
      done: capi.enabled,
    },
    {
      label: vturbOn
        ? `Vturb conectada · ${vturbPlayers.length} vídeo(s)`
        : "Conectar a Vturb (opcional, pro relatório semanal)",
      done: vturbOn,
    },
    {
      label: ga4On
        ? "GA4 conectado · página /ga4 no painel"
        : "Conectar o GA4 (opcional, pra página /ga4 no painel)",
      done: ga4On,
    },
    {
      label: whatsappOn
        ? "WhatsApp conectado · avisos de venda/conta/regras"
        : "Conectar o WhatsApp (opcional, pros avisos automáticos)",
      done: whatsappOn,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="display-title text-3xl text-foreground md:text-4xl">
          Integrações
        </h2>
        <p className="mt-2 max-w-xl text-sm text-muted-foreground">
          Duas conexões e o painel funciona: a{" "}
          <strong className="text-foreground">Meta</strong> traz o gasto dos
          anúncios, o <strong className="text-foreground">checkout</strong> traz
          as vendas. Tudo vale para a área{" "}
          <strong className="text-foreground">{activeArea.nome}</strong>, e os
          segredos são cifrados antes de ir para o banco.
        </p>
      </div>

      {/* Status enxuto — duas linhas, nada mais */}
      <Card className="p-5">
        <ul className="space-y-2.5">
          {status.map((item) => (
            <li key={item.label} className="flex items-center gap-2.5 text-sm">
              {item.done ? (
                <Check className="size-4 shrink-0 text-primary" />
              ) : (
                <CircleDashed className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span className={cn(item.done && "text-muted-foreground")}>
                {item.label}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      {/* 1 — Meta Ads */}
      <Card>
        <CardHeader>
          <CardLabel>Meta Ads</CardLabel>
          <span className="micro-label">leitura de insights</span>
        </CardHeader>
        <MetaConnect accounts={accounts} />
      </Card>

      {/* 2 — Checkout */}
      <Card>
        <CardHeader>
          <CardLabel>Checkout</CardLabel>
          <span className="micro-label">webhooks de compra</span>
        </CardHeader>
        <CheckoutConnect
          baseUrl={baseUrl}
          publicToken={publicToken}
          configured={configured}
        />
      </Card>

      {/* Tracker (chat com IA) — da instância, só admin configura */}
      {access?.isAdmin ? (
        <Card id="tracker">
          <CardHeader>
            <CardLabel>Tracker · chat com IA</CardLabel>
            <span className="micro-label">OpenAI · {tracker.enabled && tracker.configured ? "ativo" : "desligado"}</span>
          </CardHeader>
          <TrackerConnect enabled={tracker.enabled} model={tracker.model} keyHint={tracker.keyHint} avatar={tracker.avatar} />
        </Card>
      ) : null}

      {/* 3 — Rastreamento próprio (opcional) — vira a aba "Eventos" de /vendas */}
      <Card>
        <CardHeader>
          <CardLabel>Implementar o SCRIPT abaixo na primeira linha do HEAD</CardLabel>
          <span className="micro-label">page view · checkout · aba Eventos em /vendas</span>
        </CardHeader>
        <div className="space-y-4 p-5">
          <p className="text-sm text-muted-foreground">
            Sem captura própria, a aba <strong>Eventos</strong> de{" "}
            <strong>Vendas</strong> fica vazia — não tem como saber quantas
            vezes um visitante entrou na página nem juntar isso com a compra.
            Se o rastreamento é feito pelo GTM, adicione uma tag do tipo{" "}
            <strong>HTML personalizado</strong>, gatilho{" "}
            <strong>Todas as páginas</strong>, com o conteúdo abaixo — ele gera
            o identificador anônimo do visitante (o &quot;SRC&quot; da jornada),
            registra os acessos e decora automaticamente o link de checkout
            (Hotmart/Kiwify) para a compra casar com esse mesmo visitante.
          </p>
          <div className="rounded-lg border border-[hsl(var(--accent-amber)/0.25)] bg-[hsl(var(--accent-amber)/0.06)] p-3">
            <p className="text-xs text-muted-foreground">
              <strong className="text-foreground">
                Seu GTM já gera um ID de visitante próprio (cookie/localStorage)?
              </strong>{" "}
              Não instale a tag abaixo como está — ela criaria um SEGUNDO
              identificador, diferente do que você já usa, e os dois não vão
              casar (page views de um lado, compra do outro). Nesse caso, o
              ajuste certo é reaproveitar o ID que seu script já gera, não
              instalar este aqui por cima.
            </p>
          </div>
          <CopyBox
            label="Tag HTML personalizado — GTM (sem gerador de ID próprio)"
            value={
              `<script src="${baseUrl}/track.js" data-area="${publicToken}" defer>` +
              "</script>"
            }
          />
          <p className="text-xs text-muted-foreground">
            Eventos extras (ex.: ViewContent, Lead) podem ser disparados nos
            gatilhos que o GTM já tem, chamando{" "}
            <code className="font-mono text-foreground">
              window.tracker.track(&quot;nome_do_evento&quot;)
            </code>{" "}
            numa tag de HTML personalizado.
          </p>
        </div>
      </Card>

      {/* 3b — API de Conversões da Meta (opcional, chave liga/desliga) */}
      <Card>
        <CardHeader>
          <CardLabel>API de Conversões da Meta</CardLabel>
          <span className="micro-label">CAPI · PageView · InitiateCheckout · Purchase</span>
        </CardHeader>
        <CapiConnect
          enabled={capi.enabled}
          pixelId={capi.pixelId}
          hasToken={capi.hasToken}
          testEventCode={capi.testEventCode}
          mirrorBrowser={capi.mirrorBrowser}
        />
      </Card>

      {/* 4 — Vturb (opcional) */}
      <Card>
        <CardHeader>
          <CardLabel>Vturb</CardLabel>
          <span className="micro-label">métricas de VSL · relatório semanal</span>
        </CardHeader>
        <VturbConnect players={vturbPlayers} />
      </Card>

      {/* 5 — GA4 (opcional) */}
      <Card>
        <CardHeader>
          <CardLabel>GA4</CardLabel>
          <span className="micro-label">página de destino · painel /ga4</span>
        </CardHeader>
        <Ga4Connect
          connected={ga4On}
          propertyId={(ga4Row?.property_id as string) ?? null}
        />
      </Card>

      {/* 6 — WhatsApp (opcional) */}
      <Card>
        <CardHeader>
          <CardLabel>WhatsApp — avisos</CardLabel>
          <span className="micro-label">Evolution API · vendas · contas · regras</span>
        </CardHeader>
        <WhatsappConnect
          connected={whatsappOn}
          baseUrl={(whatsappRow?.base_url as string) ?? null}
          instance={(whatsappRow?.instance as string) ?? null}
          targetNumber={(whatsappRow?.target_number as string) ?? null}
        />
      </Card>

      {/* 6b — Mensagem automática para leads de formulário da Meta (opcional) */}
      <Card>
        <CardHeader>
          <CardLabel>Mensagem automática para leads</CardLabel>
          <span className="micro-label">Formulário da Meta · WhatsApp · frases por resposta</span>
        </CardHeader>
        <LeadMessageConnect
          enabled={leadMsg.enabled}
          enabledAt={leadMsg.enabledAt}
          template={leadMsg.template}
          fragments={leadMsg.fragments}
          questions={leadQuestions}
          preview={leadPreview}
          log={leadLog}
          webhook={{
            appId: leadgenHook.appId,
            hasSecret: leadgenHook.hasSecret,
            lastEventAt: leadgenHook.lastEventAt,
            lastError: leadgenHook.lastError,
          }}
          callbackBase={baseUrl}
          publicToken={publicToken}
          whatsappOn={whatsappOn}
        />
      </Card>

      {/* 7 — API oficial da Meta / WhatsApp Cloud API (opcional) */}
      <Card>
        <CardHeader>
          <CardLabel>API oficial do WhatsApp (Meta)</CardLabel>
          <span className="micro-label">Cloud API · templates · disparos automáticos</span>
        </CardHeader>
        <MetaWaConnect
          connected={metaWaOn}
          wabaId={(metaWaRow?.waba_id as string) ?? null}
          phoneNumberId={(metaWaRow?.phone_number_id as string) ?? null}
          displayPhone={(metaWaRow?.display_phone as string) ?? null}
        />
        {metaWaOn ? (
          <ApiPublicConnect
            apiKey={(apiCred?.api_key as string) ?? null}
            lastUsedAt={(apiCred?.last_used_at as string) ?? null}
            webhook={
              apiWebhook
                ? {
                    url: apiWebhook.url,
                    events: apiWebhook.events,
                    enabled: apiWebhook.enabled,
                    secret: apiWebhook.secret,
                    failures: apiWebhook.consecutive_failures,
                  }
                : null
            }
            events={WEBHOOK_EVENTS.map((e) => ({ id: e.id, label: e.label }))}
            baseUrl={baseUrl}
          />
        ) : null}
      </Card>
    </div>
  );
}
