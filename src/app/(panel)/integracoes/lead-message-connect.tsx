"use client";

import { AlertTriangle, Check, Link2, Loader2, Send } from "lucide-react";
import { useActionState, useMemo, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { prettyLeadText, type LeadField } from "@/lib/meta/lead-fields";
import { composeLeadMessage, type LeadFragments } from "@/lib/meta/lead-message";
import { cn } from "@/lib/utils";

import {
  connectLeadgenWebhook,
  saveLeadMessage,
  setLeadMessageEnabled,
  type FormState,
} from "./actions";

export type LeadQuestionView = { question: string; answers: { value: string; count: number }[] };
export type LeadPreviewView = {
  nome: string | null;
  campaign_name: string | null;
  adset_name: string | null;
  ad_name: string | null;
  lead_created_at: string;
  field_data: LeadField[];
} | null;
export type LeadMessageLogView = {
  leadId: string;
  nome: string | null;
  status: "sending" | "sent" | "failed" | "skipped";
  reason: string | null;
  createdAt: string;
};

const TIME = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Sao_Paulo",
});

function Feedback({ state }: { state: FormState }) {
  return (
    <>
      {state.error ? (
        <p role="alert" className="text-xs text-destructive">
          {state.error}
        </p>
      ) : null}
      {state.ok ? <p className="text-xs text-primary">{state.ok}</p> : null}
    </>
  );
}

function fragKey(question: string, answer: string) {
  return `frag:${encodeURIComponent(question)}|${encodeURIComponent(answer)}`;
}

function maskName(nome: string | null) {
  const first = (nome ?? "").trim().split(/\s+/)[0];
  return first ? `${first} ${"•".repeat(3)}` : "—";
}

function EnabledSwitch({ enabled, ready, enabledAt }: { enabled: boolean; ready: boolean; enabledAt: string | null }) {
  const [on, setOn] = useState(enabled);
  const [state, setState] = useState<FormState>({});
  const [pending, startTransition] = useTransition();

  function toggle() {
    const next = !on;
    if (next && !window.confirm("Ligar o envio automático? Cada lead NOVO de formulário recebe a mensagem no WhatsApp, a qualquer hora.")) {
      return;
    }
    startTransition(async () => {
      const result = await setLeadMessageEnabled(next);
      setState(result);
      if (!result.error) setOn(next);
    });
  }

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-4 rounded-lg border p-4",
        on ? "border-[hsl(var(--primary)/0.35)] bg-[hsl(var(--primary)/0.06)]" : "border-border bg-[hsl(var(--foreground)/0.02)]",
      )}
    >
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Mensagem automática para leads"
        disabled={pending || (!on && !ready)}
        onClick={toggle}
        className={cn(
          "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-50",
          on ? "border-primary bg-primary" : "border-border bg-muted",
        )}
      >
        <span className={cn("inline-block size-5 rounded-full bg-background shadow transition-transform", on ? "translate-x-6" : "translate-x-1")} />
      </button>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-medium tracking-tight">
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
          Mensagem automática:{" "}
          <span className={on ? "text-primary" : "text-muted-foreground"}>{on ? "LIGADA" : "DESLIGADA"}</span>
        </p>
        <p className="text-xs text-muted-foreground">
          {on
            ? `Leads que chegarem desde ${enabledAt ? TIME.format(new Date(enabledAt)) : "agora"} recebem a mensagem. Leads antigos nunca.`
            : ready
              ? "Nada é enviado. Confira a prévia abaixo antes de ligar."
              : "Salve o texto da mensagem para poder ligar."}
        </p>
        <Feedback state={state} />
      </div>
    </div>
  );
}

export function LeadMessageConnect({
  enabled,
  enabledAt,
  template,
  fragments,
  questions,
  preview,
  log,
  webhook,
  callbackBase,
  publicToken,
  whatsappOn,
}: {
  enabled: boolean;
  enabledAt: string | null;
  template: string;
  fragments: LeadFragments;
  questions: LeadQuestionView[];
  preview: LeadPreviewView;
  log: LeadMessageLogView[];
  webhook: { appId: string | null; hasSecret: boolean; lastEventAt: string | null; lastError: string | null };
  callbackBase: string;
  publicToken: string;
  whatsappOn: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveLeadMessage, {});
  const [hookState, hookAction, hooking] = useActionState<FormState, FormData>(connectLeadgenWebhook, {});
  const [draftTemplate, setDraftTemplate] = useState(template);
  const [draftFrags, setDraftFrags] = useState<LeadFragments>(fragments);

  const previewText = useMemo(
    () => (preview && draftTemplate.trim() ? composeLeadMessage(draftTemplate, draftFrags, preview) : ""),
    [preview, draftTemplate, draftFrags],
  );

  function setFrag(question: string, answer: string, text: string) {
    setDraftFrags((prev) => ({ ...prev, [question]: { ...(prev[question] ?? {}), [answer]: text } }));
  }

  return (
    <div className="space-y-4 p-5">
      <EnabledSwitch enabled={enabled} ready={Boolean(template.trim())} enabledAt={enabledAt} />

      {!whatsappOn ? (
        <p className="flex items-center gap-1.5 text-xs text-[hsl(var(--accent-amber))]">
          <AlertTriangle className="size-3.5" />
          Conecte o WhatsApp (Evolution API) no card de avisos — é por ele que a mensagem sai.
        </p>
      ) : null}

      <form action={action} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="lead_template">Texto-base</Label>
          <textarea
            id="lead_template"
            name="template"
            rows={6}
            value={draftTemplate}
            onChange={(e) => setDraftTemplate(e.target.value)}
            placeholder={"Oi {nome}, tudo bem? {respostas} …\n\nVocê veio da campanha *{campanha}*, conjunto *{conjunto}*, anúncio *{anuncio}*, em {data} às {hora}."}
            className="w-full rounded-lg border border-border bg-transparent p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          />
          <p className="text-xs text-muted-foreground">
            Variáveis: <code className="font-mono">{"{nome}"}</code> (primeiro nome),{" "}
            <code className="font-mono">{"{respostas}"}</code> (as frases abaixo, conforme o que o lead respondeu),{" "}
            <code className="font-mono">{"{campanha} {conjunto} {anuncio} {data} {hora}"}</code> (horário de Brasília).
            Uma linha com campanha/conjunto/anúncio/data/hora sem valor é removida. *texto* sai em negrito no WhatsApp.
          </p>
        </div>

        <div className="space-y-3">
          <p className="micro-label">Frase para cada resposta</p>
          {questions.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Nenhum lead de formulário copiado ainda — as perguntas aparecem aqui assim que o primeiro chegar.
            </p>
          ) : (
            questions.map((q) => (
              <div key={q.question} className="space-y-2 rounded-lg border border-border p-3">
                <p className="text-sm font-medium tracking-tight">{prettyLeadText(q.question)}</p>
                {q.answers.map((a) => (
                  <div key={a.value} className="space-y-1">
                    <Label htmlFor={fragKey(q.question, a.value)} className="text-xs text-muted-foreground">
                      “{prettyLeadText(a.value)}” · {a.count} lead(s)
                    </Label>
                    <textarea
                      id={fragKey(q.question, a.value)}
                      name={fragKey(q.question, a.value)}
                      rows={2}
                      value={draftFrags[q.question]?.[a.value] ?? ""}
                      onChange={(e) => setFrag(q.question, a.value, e.target.value)}
                      placeholder="Em branco = essa resposta não entra na mensagem"
                      className="w-full rounded-lg border border-border bg-transparent p-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                    />
                  </div>
                ))}
              </div>
            ))
          )}
        </div>

        {preview ? (
          <div className="space-y-1.5">
            <p className="micro-label">Prévia com o lead mais recente ({maskName(preview.nome)})</p>
            <pre className="whitespace-pre-wrap rounded-lg border border-border bg-[hsl(var(--foreground)/0.03)] p-3 font-sans text-sm">
              {previewText || "—"}
            </pre>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            Salvar mensagem
          </Button>
          <Feedback state={state} />
        </div>
      </form>

      <form action={hookAction} className="space-y-3 border-t border-border pt-4">
        <p className="micro-label">Tempo real — webhook da Meta</p>
        <p className="text-xs text-muted-foreground">
          Sem isto, os leads chegam pelo cron de hora em hora (a mensagem sai até 1 h depois). Com o webhook, sai em
          segundos. Use o app da Meta em developers.facebook.com: ele precisa estar <strong>publicado (Live)</strong>, e o
          token da conta de anúncio precisa de <code className="font-mono">leads_retrieval</code>,{" "}
          <code className="font-mono">pages_show_list</code> e <code className="font-mono">pages_manage_metadata</code>.
        </p>
        <input type="hidden" name="callback_base" value={callbackBase} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="leadgen_app_id">App ID</Label>
            <Input id="leadgen_app_id" name="app_id" inputMode="numeric" autoComplete="off" defaultValue={webhook.appId ?? ""} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="leadgen_app_secret">App Secret</Label>
            <Input
              id="leadgen_app_secret"
              name="app_secret"
              type="password"
              autoComplete="off"
              placeholder={webhook.hasSecret ? "•••••••• salvo — deixe em branco para manter" : "Configurações → Básico"}
            />
          </div>
        </div>
        <p className="break-all font-mono text-xs text-muted-foreground">
          URL: {callbackBase}/api/webhook/meta-leads?a={publicToken}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="ghost" disabled={hooking}>
            {hooking ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
            {webhook.hasSecret ? "Reconectar webhook" : "Conectar webhook"}
          </Button>
          <Feedback state={hookState} />
        </div>
        {webhook.lastEventAt ? (
          <p className="text-xs text-muted-foreground">
            Último aviso da Meta: {TIME.format(new Date(webhook.lastEventAt))}
            {webhook.lastError ? <span className="text-destructive"> · {webhook.lastError}</span> : null}
          </p>
        ) : webhook.hasSecret ? (
          <p className="text-xs text-muted-foreground">Nenhum aviso da Meta recebido ainda.</p>
        ) : null}
      </form>

      {log.length > 0 ? (
        <div className="space-y-2 border-t border-border pt-4">
          <p className="micro-label">Últimas mensagens automáticas</p>
          <ul className="space-y-1 text-xs">
            {log.map((r) => (
              <li key={r.leadId} className="flex flex-wrap items-center gap-2">
                <span className="tabular-nums text-muted-foreground">{TIME.format(new Date(r.createdAt))}</span>
                <span>{maskName(r.nome)}</span>
                {r.status === "sent" ? (
                  <span className="inline-flex items-center gap-1 text-primary">
                    <Send className="size-3" /> enviada
                  </span>
                ) : r.status === "failed" ? (
                  <span className="text-destructive">falhou{r.reason ? ` — ${r.reason}` : ""}</span>
                ) : r.status === "skipped" ? (
                  <span className="text-muted-foreground">pulada{r.reason ? ` — ${r.reason}` : ""}</span>
                ) : (
                  <span className="text-muted-foreground">enviando…</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
