"use client";

import { Bot, Check, Loader2 } from "lucide-react";
import { useActionState, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

import { listTrackerModelsAction, saveTrackerAction, type TrackerFormState } from "./tracker-actions";

export function TrackerConnect({
  enabled,
  model,
  keyHint,
  avatar,
}: {
  enabled: boolean;
  model: string | null;
  keyHint: string | null;
  avatar: string | null;
}) {
  const [state, action, pending] = useActionState<TrackerFormState, FormData>(saveTrackerAction, {});
  const keyRef = useRef<HTMLInputElement>(null);
  const [modelValue, setModelValue] = useState(model ?? "");
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<string[] | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);

  /** Busca os modelos da conta (uma vez por chave digitada). */
  async function loadModels() {
    setOpen(true);
    const typed = keyRef.current?.value.trim() ?? "";
    if (loading || loadedFor === typed) return;
    setLoading(true);
    setModelsError(null);
    const r = await listTrackerModelsAction(typed);
    setLoading(false);
    setLoadedFor(typed);
    setModels(r.models ?? null);
    setModelsError(r.error ?? null);
  }

  const needle = modelValue.trim().toLowerCase();
  const shown = (models ?? []).filter((m) => !needle || m.toLowerCase().includes(needle) || m === model).slice(0, 80);

  return (
    <form action={action} className="space-y-4 p-5">
      <div className="flex items-center gap-3">
        {avatar ? (
          // eslint-disable-next-line @next/next/no-img-element -- data URL do avatar
          <img src={avatar} alt="Avatar do Tracker" className="size-12 rounded-full object-cover" />
        ) : (
          <span className="flex size-12 items-center justify-center rounded-full bg-[hsl(var(--primary)/0.12)] text-primary">
            <Bot className="size-5" />
          </span>
        )}
        <p className="text-sm text-muted-foreground">
          Chat com IA (OpenAI) em Operação › Tracker, para perguntar sobre os dados da área ativa. Vale para a
          instância inteira; cada pessoa só vê as áreas a que tem acesso. A IA recebe números e contatos mascarados,
          nunca dados pessoais em claro.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="tracker_key">Chave da API da OpenAI</Label>
          <Input
            ref={keyRef}
            id="tracker_key"
            name="api_key"
            type="password"
            autoComplete="off"
            placeholder={keyHint ? `guardada (…${keyHint}) — vazio mantém` : "sk-..."}
            className="font-mono"
          />
        </div>
        <div>
          <Label htmlFor="tracker_model">Modelo</Label>
          <div className="relative">
            <Input
              id="tracker_model"
              name="model"
              value={modelValue}
              onChange={(e) => {
                setModelValue(e.target.value);
                setOpen(true);
              }}
              onFocus={() => void loadModels()}
              onClick={() => void loadModels()}
              onBlur={() => window.setTimeout(() => setOpen(false), 150)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setOpen(false);
              }}
              placeholder="clique para ver os modelos da sua conta"
              autoComplete="off"
              className="font-mono"
              required
            />
            {open ? (
              <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-border bg-[hsl(var(--background))] p-1 shadow-xl">
                {loading ? (
                  <p className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" /> Buscando os modelos na OpenAI…
                  </p>
                ) : modelsError ? (
                  <p className="px-3 py-2 text-xs text-destructive">{modelsError}</p>
                ) : shown.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    {models?.length ? "Nenhum modelo com esse nome." : "Nenhum modelo de chat nesta conta."}
                  </p>
                ) : (
                  shown.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setModelValue(m);
                        setOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left font-mono text-xs hover:bg-[hsl(var(--primary)/0.1)]"
                    >
                      {m}
                      {m === modelValue ? <Check className="size-3.5 text-primary" /> : null}
                    </button>
                  ))
                )}
              </div>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-muted-foreground/70">
            A lista vem da sua conta OpenAI (mais novos primeiro), com a chave colada ao lado ou a já guardada.
          </p>
        </div>
        <div>
          <Label htmlFor="tracker_avatar">Avatar (PNG, JPG ou WebP, até 300 KB)</Label>
          <Input id="tracker_avatar" name="avatar" type="file" accept="image/png,image/jpeg,image/webp" />
          {avatar ? (
            <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" name="remove_avatar" className="size-4" /> Remover o avatar atual
            </label>
          ) : null}
        </div>
        <label className="flex items-center gap-2 self-end text-sm">
          <input type="checkbox" name="enabled" defaultChecked={enabled} className="size-4 accent-[hsl(var(--primary))]" />
          Tracker ativo
        </label>
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Ao salvar, o dash confere na OpenAI se a chave tem acesso ao modelo. O uso é cobrado na sua conta OpenAI.
        </p>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
          Salvar
        </Button>
      </div>
      {state.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
      {state.ok ? (
        <p className="flex items-center gap-1.5 text-sm text-[hsl(var(--primary))]">
          <Check className="size-4" /> {state.ok}
        </p>
      ) : null}
    </form>
  );
}
