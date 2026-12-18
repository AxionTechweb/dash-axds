"use client";

import { AlertTriangle, Check, Loader2 } from "lucide-react";
import Link from "next/link";
import { useActionState, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import {
  saveCapiSettings,
  setCapiEnabled,
  type FormState,
} from "./actions";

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
}: {
  enabled: boolean;
  pixelId: string | null;
  hasToken: boolean;
  testEventCode: string | null;
  mirrorBrowser: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveCapiSettings, {});
  const ready = Boolean(pixelId && hasToken);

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
        <p className="border-t border-border pt-4 text-xs text-muted-foreground">
          O registro dos envios (o que saiu para a Meta, de onde veio cada visita e as falhas) fica em{" "}
          <Link href="/visitantes" className="text-primary underline underline-offset-2">
            Visitantes
          </Link>
          .
        </p>
      ) : null}
    </div>
  );
}
