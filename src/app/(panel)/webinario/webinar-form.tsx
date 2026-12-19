"use client";

import { Loader2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { isoToBrtLocal, type Webinar } from "@/lib/webinars/model";

import { deleteWebinarAction, saveWebinarAction, type WebinarFormState } from "./actions";

function Field({
  name,
  label,
  hint,
  type = "text",
  defaultValue,
  placeholder,
  required,
  numeric,
}: {
  name: string;
  label: string;
  hint?: string;
  type?: string;
  defaultValue?: string | number | null;
  placeholder?: string;
  required?: boolean;
  numeric?: boolean;
}) {
  return (
    <div>
      <Label htmlFor={`wf-${name}`}>{label}</Label>
      <Input
        id={`wf-${name}`}
        name={name}
        type={type}
        inputMode={numeric ? "numeric" : undefined}
        defaultValue={defaultValue ?? ""}
        placeholder={placeholder}
        required={required}
      />
      {hint ? <p className="mt-1 text-xs text-muted-foreground/70">{hint}</p> : null}
    </div>
  );
}

/** Cadastro/edição do webinário. Sem `webinar` = novo. */
export function WebinarForm({ webinar, onDone }: { webinar: Webinar | null; onDone?: () => void }) {
  const router = useRouter();
  const [state, action, saving] = useActionState<WebinarFormState, FormData>(saveWebinarAction, null);
  const [deleting, startDelete] = useTransition();
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (state?.ok && state.id) {
      if (!webinar) router.push(`/webinario?w=${state.id}`);
      onDone?.();
    }
  }, [state, webinar, router, onDone]);

  const remove = () => {
    if (!webinar) return;
    if (!window.confirm(`Apagar o webinário "${webinar.name}"? Os números digitados se perdem.`)) return;
    startDelete(async () => {
      setDeleteError(null);
      const r = await deleteWebinarAction(webinar.id);
      if (r.ok) router.push("/webinario");
      else setDeleteError(r.error ?? "Não foi possível apagar.");
    });
  };

  const count = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

  return (
    <form action={action} className="space-y-6">
      {webinar ? <input type="hidden" name="id" value={webinar.id} /> : null}

      <div className="grid gap-4 md:grid-cols-2">
        <Field name="name" label="Nome do webinário" defaultValue={webinar?.name} placeholder="Ex.: Webinário de janeiro" required />
        <Field
          name="campaignTerm"
          label="Palavra do nome da campanha"
          defaultValue={webinar?.campaignTerm}
          placeholder="Ex.: WEB-JAN"
          hint="Toda campanha da Meta cujo nome contém essa palavra entra no webinário (maiúsculas não importam)."
          required
        />
        <Field
          name="captureUrl"
          label="URL da página de captura"
          defaultValue={webinar?.captureUrl}
          placeholder="https://seusite.com.br/inscricao"
          hint="Precisa ter o script de rastreio do dash. Parâmetros depois do ? não importam."
        />
        <Field
          name="captureStart"
          label="Início da captação"
          type="date"
          defaultValue={webinar?.captureStart}
          required
          hint="A partir desse dia (Brasília) o dash soma investimento, visitas, leads e vendas."
        />
      </div>

      <div>
        <p className="micro-label mb-3">Horários (Brasília)</p>
        <div className="grid gap-4 md:grid-cols-4">
          <Field name="liveStart" label="Início do ao vivo" type="datetime-local" defaultValue={isoToBrtLocal(webinar?.liveStart)} />
          <Field name="pitchAt" label="Pitch" type="datetime-local" defaultValue={isoToBrtLocal(webinar?.pitchAt)} />
          <Field name="liveEnd" label="Fim do ao vivo" type="datetime-local" defaultValue={isoToBrtLocal(webinar?.liveEnd)} />
          <Field
            name="replayEnd"
            label="Fim do replay"
            type="datetime-local"
            defaultValue={isoToBrtLocal(webinar?.replayEnd)}
          />
        </div>
        <p className="mt-2 text-xs text-muted-foreground/70">
          Venda entre o início e o fim do ao vivo conta como &quot;ao vivo&quot;; depois disso, até o fim do replay, conta como
          &quot;replay&quot;.
        </p>
      </div>

      <div>
        <p className="micro-label mb-3">Números digitados pela equipe</p>
        <div className="grid gap-4 md:grid-cols-4">
          <Field name="groupJoined" numeric label="Entraram no grupo" defaultValue={count(webinar?.groupJoined)} />
          <Field name="groupOnDay" numeric label="No grupo no dia do webinário" defaultValue={count(webinar?.groupOnDay)} />
          <Field name="attendanceLive" numeric label="Compareceram ao vivo" defaultValue={count(webinar?.attendanceLive)} />
          <Field name="maxLive" numeric label="Máximo ao vivo" defaultValue={count(webinar?.maxLive)} />
          <Field name="liveAtPitch" numeric label="Ao vivo no pitch" defaultValue={count(webinar?.liveAtPitch)} />
          <Field name="attendanceReplay" numeric label="Assistiram ao replay" defaultValue={count(webinar?.attendanceReplay)} />
          <Field name="mql" numeric label="MQL" defaultValue={count(webinar?.mql)} hint="Se tiver time comercial." />
        </div>
        <p className="mt-2 text-xs text-muted-foreground/70">
          Deixe em branco o que ainda não sabe: o indicador aparece como &quot;—&quot;, nunca como zero.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={saving}>
          {saving ? <Loader2 className="size-4 animate-spin" /> : null}
          {webinar ? "Salvar" : "Criar webinário"}
        </Button>
        {webinar ? (
          <Button type="button" variant="destructive" size="sm" onClick={remove} disabled={deleting}>
            {deleting ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
            Apagar
          </Button>
        ) : null}
        {state?.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
        {state?.ok && webinar ? <p className="text-sm text-muted-foreground">Salvo.</p> : null}
        {deleteError ? <p className="text-sm text-destructive">{deleteError}</p> : null}
      </div>
    </form>
  );
}
