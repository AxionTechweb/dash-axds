"use client";

import { AlertTriangle, ChevronRight, Loader2, RotateCw, Send } from "lucide-react";
import { Fragment, useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { retryCapiFailures, type FormState } from "../integracoes/actions";
import { CapiPayload } from "../integracoes/capi-payload";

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
  /** Página de onde veio neste evento (document.referrer); null = sem referrer ou evento antigo. */
  cameFrom: string | null;
};

export type CapiSummaryView = { event: string; sent: number; failed: number; pending: number }[];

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

/** Registro dos envios para a API de Conversões (últimos eventos + contagem de 24 h). */
export function CapiLog({
  enabled,
  summary,
  events,
}: {
  enabled: boolean;
  summary: CapiSummaryView;
  events: CapiEventView[];
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [retryState, retryAction, retrying] = useActionState<FormState, FormData>(
    (prev) => retryCapiFailures(prev),
    {},
  );
  const failed = summary.reduce((n, s) => n + s.failed, 0);

  return (
<div className="space-y-3">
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
                <th className="py-1.5 pr-3 font-medium">Veio de</th>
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
                  <td className="max-w-[16rem] truncate py-1.5 pr-3" title={e.cameFrom ?? "Sem referrer: acesso direto, app ou link que esconde a origem"}>
                    {e.cameFrom ? shortPage(e.cameFrom) : <span className="text-muted-foreground">—</span>}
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
                {openId === e.id ? <CapiPayload id={e.id} colSpan={7} /> : null}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
