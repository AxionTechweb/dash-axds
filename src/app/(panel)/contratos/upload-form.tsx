"use client";

import { Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ACCEPT_ATTR, DOC_KIND_LABEL, DOC_KINDS, MAX_DOC_BYTES, type DocKind } from "@/lib/documents/model";

const SELECT =
  "h-10 w-full rounded-lg border border-input bg-[hsl(var(--card))] px-3 text-sm";

/** Formulário de envio: manda para /api/documentos (multipart, até 20 MB). */
export function UploadForm({ defaultKind }: { defaultKind: DocKind }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const file = data.get("file");
    if (!(file instanceof File) || file.size === 0) return setMsg({ error: "Escolha o arquivo." });
    if (file.size > MAX_DOC_BYTES) return setMsg({ error: "Arquivo acima de 20 MB." });

    setPending(true);
    setMsg({});
    try {
      const res = await fetch("/api/documentos", { method: "POST", body: data });
      const out = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setMsg({ error: out.error ?? `Falha ao enviar (${res.status}).` });
      } else {
        form.reset();
        setMsg({ ok: "Documento enviado." });
        router.refresh();
      }
    } catch {
      setMsg({ error: "Sem conexão. Tente de novo." });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 p-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <Label htmlFor="doc-kind">Tipo</Label>
          <select id="doc-kind" name="kind" defaultValue={defaultKind} className={SELECT}>
            {DOC_KINDS.map((k) => (
              <option key={k} value={k}>
                {DOC_KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-1 lg:col-span-2">
          <Label htmlFor="doc-title">Nome do documento</Label>
          <Input id="doc-title" name="title" required maxLength={120} placeholder="Ex.: Contrato de prestação de serviços" />
        </div>
        <div>
          <Label htmlFor="doc-number">Número (opcional)</Label>
          <Input id="doc-number" name="number" maxLength={40} placeholder="Ex.: NF 1234" />
        </div>
        <div>
          <Label htmlFor="doc-date">Data do documento (opcional)</Label>
          <Input id="doc-date" name="doc_date" type="date" />
        </div>
        <div>
          <Label htmlFor="doc-amount">Valor (opcional)</Label>
          <Input id="doc-amount" name="amount" inputMode="decimal" placeholder="Ex.: 1.497,00" />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="doc-notes">Observação (opcional)</Label>
          <Input id="doc-notes" name="notes" maxLength={500} />
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <Label htmlFor="doc-file">Arquivo</Label>
          <input
            id="doc-file"
            name="file"
            type="file"
            required
            accept={ACCEPT_ATTR}
            className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-full file:border file:border-border file:bg-muted file:px-3.5 file:py-1.5 file:text-xs file:text-foreground"
          />
          <p className="mt-1 text-[0.7rem] text-muted-foreground">PDF, XML da NF-e, PNG ou JPG · até 20 MB.</p>
        </div>
        <div className="flex items-center gap-3">
          {msg.error ? <p className="text-xs text-destructive">{msg.error}</p> : null}
          {msg.ok ? <p className="text-xs text-primary">{msg.ok}</p> : null}
          <Button type="submit" variant="primary" size="sm" disabled={pending}>
            <Upload className="size-3.5" />
            {pending ? "Enviando..." : "Enviar documento"}
          </Button>
        </div>
      </div>
    </form>
  );
}
