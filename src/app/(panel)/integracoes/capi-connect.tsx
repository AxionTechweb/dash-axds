"use client";

import { AlertTriangle, Check, ChevronRight, Loader2, RotateCw, Send } from "lucide-react";
import { Fragment, useActionState, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import {
  retryCapiFailures,
  saveCapiSettings,
  setCapiEnabled,
  type FormState,
} from "./actions";
import { CapiPayload } from "./capi-payload";

export type CapiEventView = {
  id: string;
  eventName: string;
  status: "pending" | "sent" | "failed";
  error: string | null;
  transactionId: string | null;
  createdAt: string;
  pageUrl: string | null;
  utm: { source: string | null; medium: string | null; campaign: string | null; content: string | null };
  referrer: string | null;
};

/** "www.site.com/pagina" — sem protocolo nem query, para caber na tabela. */
function shortPage(url: string | null): string {
  if (!url) return "—";
  try {
    const u = new URL(url);
    return `${u.host.replace(/^www\./, "")}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return url;
  }
}

/** Origem do visitante: UTMs quando houver; senão o referrer; senão direto. */
function origin(e: CapiEventView): { label: string; title: string } {
  const parts = [e.utm.source, e.utm.medium, e.utm.campaign, e.utm.content].filter(Boolean) as string[];
  if (parts.length) {
    return {
      label: parts.join(" / "),
      title: `utm_source=${e.utm.source ?? "—"} · utm_medium=${e.utm.medium ?? "—"} · utm_campaign=${e.utm.campaign ?? "—"} · utm_content=${e.utm.content ?? "—"}`,
    };
  }
  if (e.referrer) return { label: `ref: ${shortPage(e.referrer)}`, title: e.referrer };
  return { label: "direto / sem UTM", title: "Sem UTM e sem referrer" };
}

export type CapiSummaryView = { event: string; sent: number; failed: number; pending: number }[];

function Feedback({ state }: { state: FormState }) {
  if (state.error) {
    return (
      <p role="alert" className="text-xs text-destructive">
        {state.error}
      </p>
    );
  }
  if (state.ok) return <p className="text-xs text-primary">{state.ok}</p>;
  return null;
}

const TIME = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Sao_Paulo",
});

/** Chave liga/desliga do envio para a Meta. */
function SendSwitch({ enabled, ready }: { enabled: boolean; ready: boolean }) {
  const [on, setOn] = useState(enabled);
  const [state, setState] = useState<FormState>({});
  const [pending, startTransition] = useTransition();

  function toggle() {
    const next = !on;
    startTransition(async () => {
      const result = await setCapiEnabled(next);
      setState(result);
      if (!result.error) setOn(next);
    });
  }

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-4 rounded-lg border p-4",
        on
          ? "border-[hsl(var(--primary)/0.35)] bg-[hsl(var(--primary)/0.06)]"
          : "border-border bg-[hsl(var(--foreground)/0.02)]",
      )}
    >
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Enviar dados para a Meta"
        disabled={pending || (!on && !ready)}
        onClick={toggle}
        className={cn(
          "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-50",
          on ? "border-primary bg-primary" : "border-border bg-muted",
        )}
      >
        <span
          className={cn(
            "inline-block size-5 rounded-full bg-background shadow transition-transform",
            on ? "translate-x-6" : "translate-x-1",
          )}
        />
      </button>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-medium tracking-tight">
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
          Enviar dados para a Meta:{" "}
          <span className={on ? "text-primary" : "text-muted-foreground"}>
            {on ? "LIGADO" : "DESLIGADO"}
          </span>
        </p>
        <p className="text-xs text-muted-foreground">
          {on
            ? "PageView, InitiateCheckout e Purchase saem do servidor do painel para o pixel abaixo."
            : ready
              ? "Nada sai para a Meta. O rastreio continua gravando aqui no painel normalmente."
              : "Salve o pixel e o token abaixo para poder ligar."}
        </p>
        <Feedback state={state} />
      </div>
    </div>
  );
}

export function CapiConnect({
  enabled,
  pixelId,
  hasToken,
  testEventCode,
  mirrorBrowser,
  summary,
  events,
}: {
  enabled: boolean;
  pixelId: string | null;
  hasToken: boolean;
  testEventCode: string | null;
  mirrorBrowser: boolean;
  summary: CapiSummaryView;
  events: CapiEventView[];
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [state, action, pending] = useActionState<FormState, FormData>(saveCapiSettings, {});
  const [retryState, retryAction, retrying] = useActionState<FormState, FormData>(
    (prev) => retryCapiFailures(prev),
    {},
  );
  const ready = Boolean(pixelId && hasToken);
  const failed = summary.reduce((n, s) => n + s.failed, 0);

  return (
    <div className="space-y-4 p-5">
      <SendSwitch enabled={enabled} ready={ready} />

      <div className="rounded-lg border border-border bg-[hsl(var(--foreground)/0.02)] p-3">
        <p className="micro-label mb-1.5">Como funciona</p>
        <ol className="ml-4 list-decimal space-y-1 text-xs text-muted-foreground">
          <li>
            Usa o mesmo <strong>snippet de rastreamento</strong> do card acima — não precisa
            instalar outro script.
          </li>
          <li>
            <strong>PageView</strong> e <strong>InitiateCheckout</strong> (clique no checkout)
            vêm da página; o <strong>Purchase</strong> sai quando o webhook do checkout
            aprova a venda — um por transação, mesmo se o webhook chegar de novo.
          </li>
          <li>
            Vai para a Meta: e-mail, telefone, nome, estado e país em SHA-256; IP,
            navegador, <code className="font-mono">_fbp</code> e{" "}
            <code className="font-mono">_fbc</code> em claro; o ID do visitante como{" "}
            <code className="font-mono">external_id</code>.
          </li>
          <li>
            O token fica em Gerenciador de Eventos → seu pixel → Configurações →{" "}
            <strong>API de Conversões → Gerar token de acesso</strong>.
          </li>
        </ol>
      </div>

      <form action={action} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="capi_pixel_id">ID do pixel (conjunto de dados)</Label>
            <Input
              id="capi_pixel_id"
              name="pixel_id"
              inputMode="numeric"
              autoComplete="off"
              placeholder="ex.: 1234567890123456"
              defaultValue={pixelId ?? ""}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="capi_test_code">Código de teste (opcional)</Label>
            <Input
              id="capi_test_code"
              name="test_event_code"
              autoComplete="off"
              placeholder="ex.: TEST12345 — aparece em Eventos de teste"
              defaultValue={testEventCode ?? ""}
            />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="capi_token">Token de acesso da API de Conversões</Label>
          <Input
            id="capi_token"
            name="access_token"
            type="password"
            autoComplete="off"
            placeholder={hasToken ? "•••••••• salvo — deixe em branco para manter" : "EAAB..."}
          />
        </div>
        <label className="flex items-start gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            name="mirror_browser"
            defaultChecked={mirrorBrowser}
            className="mt-0.5 size-4 accent-[hsl(var(--primary))]"
          />
          <span>
            <strong className="text-foreground">Espelhar no pixel do navegador</strong> — o
            snippet também dispara o evento no pixel, com o mesmo{" "}
            <code className="font-mono">event_id</code>, e a Meta deduplica. Se marcar, tire o{" "}
            <code className="font-mono">fbq(&apos;track&apos;, &apos;PageView&apos;)</code> do código
            base do pixel na página, senão o PageView do navegador conta em dobro.
          </span>
        </label>
        {testEventCode ? (
          <p className="flex items-center gap-1.5 text-xs text-[hsl(var(--accent-amber))]">
            <AlertTriangle className="size-3.5" />
            Com código de teste, os eventos vão para &quot;Eventos de teste&quot; e não contam nas
            campanhas. Apague o código quando terminar de testar.
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            {ready ? "Atualizar" : "Salvar"}
          </Button>
          <Feedback state={state} />
        </div>
        <p className="text-xs text-muted-foreground">
          O token é validado na Meta e cifrado antes de ir para o banco. Se o pixel estiver errado, o primeiro envio aparece como falha no registro abaixo, com a mensagem da Meta. Deixe tudo em
          branco e salve para remover a configuração.
        </p>
      </form>

      {ready ? (
        <div className="space-y-3 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="micro-label">Envios nas últimas 24h</p>
            {failed > 0 ? (
              <form action={retryAction} className="flex items-center gap-2">
                <Feedback state={retryState} />
                <Button type="submit" variant="ghost" disabled={retrying}>
                  {retrying ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <RotateCw className="size-4" />
                  )}
                  Reenviar falhas
                </Button>
              </form>
            ) : null}
          </div>
          {summary.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Nenhum envio ainda{enabled ? " — chegam aqui assim que a página receber visitas." : "."}
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {summary.map((s) => (
                <li key={s.event} className="list-tile p-3">
                  <p className="text-sm font-medium tracking-tight">{s.event}</p>
                  <p className="micro-label">
                    {s.sent} enviado(s)
                    {s.failed ? ` · ${s.failed} falha(s)` : ""}
                    {s.pending ? ` · ${s.pending} na fila` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}

          {events.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1.5 pr-3 font-medium">Quando</th>
                    <th className="py-1.5 pr-3 font-medium">Evento</th>
                    <th className="py-1.5 pr-3 font-medium">Página</th>
                    <th className="py-1.5 pr-3 font-medium">Origem (UTMs)</th>
                    <th className="py-1.5 pr-3 font-medium">Status</th>
                    <th className="py-1.5 font-medium">Detalhe</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((e) => (
                    <Fragment key={e.id}>
                    <tr
                      className="cursor-pointer border-t border-border hover:bg-[hsl(var(--foreground)/0.03)]"
                      onClick={() => setOpenId(openId === e.id ? null : e.id)}
                      title="Clique para ver o payload enviado"
                    >
                      <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums">
                        <ChevronRight
                          className={cn("mr-1 inline size-3 transition-transform", openId === e.id && "rotate-90")}
                        />
                        {TIME.format(new Date(e.createdAt))}
                      </td>
                      <td className="py-1.5 pr-3">{e.eventName}</td>
                      <td className="max-w-[16rem] truncate py-1.5 pr-3" title={e.pageUrl ?? undefined}>
                        {shortPage(e.pageUrl)}
                      </td>
                      <td className="max-w-[18rem] truncate py-1.5 pr-3 text-muted-foreground" title={origin(e).title}>
                        {origin(e).label}
                      </td>
                      <td className="py-1.5 pr-3">
                        {e.status === "sent" ? (
                          <span className="inline-flex items-center gap-1 text-primary">
                            <Send className="size-3" /> enviado
                          </span>
                        ) : e.status === "failed" ? (
                          <span className="inline-flex items-center gap-1 text-destructive">
                            <AlertTriangle className="size-3" /> falhou
                          </span>
                        ) : (
                          <span className="text-muted-foreground">na fila</span>
                        )}
                      </td>
                      <td className="max-w-[22rem] truncate py-1.5 text-muted-foreground" title={e.error ?? undefined}>
                        {e.error ?? (e.transactionId ? `transação ${e.transactionId}` : "")}
                      </td>
                    </tr>
                    {openId === e.id ? <CapiPayload id={e.id} colSpan={6} /> : null}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
