"use client";

import { Check, Copy, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";

import type { CapiEventDetail } from "@/lib/capi";

import { getCapiPayload } from "./actions";

/**
 * Corpo do POST /{pixel}/events como saiu, com o token escondido (ele não fica
 * gravado). Os dados pessoais em user_data já vão em SHA-256, como a Meta pede.
 */
export function CapiPayload({ id, colSpan }: { id: string; colSpan: number }) {
  const [detail, setDetail] = useState<CapiEventDetail | null | undefined>(undefined);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    getCapiPayload(id)
      .then((d) => alive && setDetail(d))
      .catch(() => alive && setDetail(null));
    return () => {
      alive = false;
    };
  }, [id]);

  const body =
    detail && detail.payload !== null
      ? JSON.stringify({ data: [detail.payload], access_token: "•••• (não fica gravado)" }, null, 2)
      : null;

  return (
    <tr className="bg-[hsl(var(--foreground)/0.02)]">
      <td colSpan={colSpan} className="px-2 py-3">
        {detail === undefined ? (
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <Loader2 className="size-3 animate-spin" /> carregando o payload…
          </span>
        ) : !detail || !body ? (
          <span className="text-muted-foreground">Payload não disponível para este envio.</span>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
              <span>
                event_id <span className="font-mono text-foreground">{detail.eventId}</span>
              </span>
              {detail.pixelId ? (
                <span>
                  pixel <span className="font-mono text-foreground">{detail.pixelId}</span>
                </span>
              ) : null}
              <span>tentativas {detail.attempts}</span>
              {detail.fbtraceId ? (
                <span>
                  fbtrace_id <span className="font-mono text-foreground">{detail.fbtraceId}</span>
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(body).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  });
                }}
                className="ml-auto inline-flex items-center gap-1 rounded-full border border-border px-3 py-1 hover:text-foreground"
              >
                {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                {copied ? "copiado" : "copiar"}
              </button>
            </div>
            {detail.error ? <p className="text-destructive">{detail.error}</p> : null}
            <pre className="max-h-96 overflow-auto rounded-lg border border-border bg-[hsl(var(--background)/0.6)] p-3 font-mono text-[11px] leading-relaxed text-foreground">
              {body}
            </pre>
            <p className="text-muted-foreground/70">
              É o corpo enviado para a Conversions API. E-mail, telefone, nome, cidade, estado, país e external_id vão
              em SHA-256; IP, user agent, fbp e fbc vão como estão, como a Meta exige. O test_event_code, quando
              configurado, também segue junto.
            </p>
          </div>
        )}
      </td>
    </tr>
  );
}
