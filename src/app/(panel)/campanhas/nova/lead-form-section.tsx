"use client";

import { Check, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import type { LeadGoal } from "@/lib/meta/create-config";
import { LEAD_FORM_MAX_CUSTOM, LEAD_FORM_STD_QUESTIONS } from "@/lib/meta/create-config";
import type { LeadFormOption } from "@/lib/meta/create";

import { createLeadFormAction, listLeadFormsAction, type LeadFormDraft } from "./actions";

const SELECT =
  "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary)/0.4)]";
const AREA = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm";

const emptyDraft = (): LeadFormDraft => ({
  name: "",
  higherIntent: false,
  introTitle: "",
  introText: "",
  standard: ["FULL_NAME", "EMAIL", "PHONE"],
  custom: [],
  privacyUrl: "",
  privacyText: "Política de privacidade",
  thanksTitle: "Obrigado!",
  thanksBody: "Recebemos seus dados e vamos falar com você em breve.",
  thanksButton: "Visitar site",
  thanksUrl: "",
});

/**
 * Lead em formulário instantâneo: meta de desempenho + formulário da página
 * (escolher um ativo ou criar um novo aqui, direto na Meta).
 */
export function LeadFormSection({
  accountId,
  pageId,
  formId,
  onFormId,
}: {
  accountId: string;
  pageId: string;
  formId: string;
  onFormId: (id: string) => void;
}) {
  const [goal, setGoal] = useState<LeadGoal>("volume");
  const [forms, setForms] = useState<LeadFormOption[]>([]);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [building, setBuilding] = useState(false);
  const [draft, setDraft] = useState<LeadFormDraft>(emptyDraft);
  const [createError, setCreateError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [creating, startCreate] = useTransition();

  const key = `${pageId}:${reload}`;
  const loading = Boolean(pageId) && loadedFor !== key;

  useEffect(() => {
    if (!pageId) return;
    let alive = true;
    listLeadFormsAction(accountId, pageId).then((r) => {
      if (!alive) return;
      setForms(r.forms ?? []);
      setListError(r.error ?? null);
      setLoadedFor(key);
    });
    return () => {
      alive = false;
    };
  }, [accountId, pageId, key]);

  const set = (patch: Partial<LeadFormDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const toggleStd = (type: string, on: boolean) =>
    set({ standard: on ? [...draft.standard, type] : draft.standard.filter((t) => t !== type) });

  const create = () =>
    startCreate(async () => {
      setCreateError(null);
      const r = await createLeadFormAction(accountId, pageId, draft);
      if (r.error || !r.id) {
        setCreateError(r.error ?? "A Meta não criou o formulário.");
        return;
      }
      setForms((list) => [{ id: r.id!, name: r.name ?? draft.name, createdAt: new Date().toISOString() }, ...list]);
      onFormId(r.id);
      setCreated(r.name ?? draft.name);
      setBuilding(false);
      setDraft(emptyDraft());
    });

  return (
    <div className="space-y-4 rounded-xl border border-border p-4 sm:col-span-2">
      <input type="hidden" name="leadGoal" value={goal} />
      <input type="hidden" name="leadFormId" value={formId} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="c-lead-goal">Meta de desempenho</Label>
          <select id="c-lead-goal" className={SELECT} value={goal} onChange={(e) => setGoal(e.target.value as LeadGoal)}>
            <option value="volume">Maximizar o número de leads</option>
            <option value="quality">Maximizar o número de leads qualificados</option>
          </select>
          <p className="text-xs text-muted-foreground">
            {goal === "volume"
              ? "Alcança quem tem mais chance de enviar os dados de contato."
              : "Alcança quem tem mais chance de virar cliente depois do cadastro. A Meta só libera com a integração de CRM (conversão de leads) feita na conta; sem ela, a criação é recusada."}
          </p>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="c-lead-form">Formulário instantâneo</Label>
            {pageId ? (
              <button
                type="button"
                onClick={() => setReload((n) => n + 1)}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                <RefreshCw className="size-3" /> Atualizar
              </button>
            ) : null}
          </div>
          {!pageId ? (
            <p className="flex h-10 items-center text-xs text-muted-foreground">Escolha a página para ver os formulários dela.</p>
          ) : loading ? (
            <p className="flex h-10 items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Lendo os formulários da página…
            </p>
          ) : (
            <select id="c-lead-form" className={SELECT} value={formId} onChange={(e) => onFormId(e.target.value)}>
              <option value="">{forms.length ? "Escolha…" : "Nenhum formulário ativo nesta página"}</option>
              {forms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          )}
          {listError ? <p className="text-xs text-destructive">{listError}</p> : null}
          {created ? (
            <p className="flex items-center gap-1 text-xs text-primary">
              <Check className="size-3.5" /> {`Formulário "${created}" criado na Meta e escolhido.`}
            </p>
          ) : null}
        </div>
      </div>

      {pageId && !building ? (
        <Button type="button" size="sm" variant="secondary" onClick={() => setBuilding(true)}>
          <Plus className="size-3.5" /> Criar formulário novo
        </Button>
      ) : null}

      {pageId && building ? (
        <div className="space-y-4 rounded-xl border border-dashed border-border p-4">
          <div className="flex items-center justify-between">
            <p className="micro-label">Novo formulário instantâneo</p>
            <button type="button" onClick={() => setBuilding(false)} className="text-xs text-muted-foreground hover:text-foreground">
              Cancelar
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="lf-name">Nome do formulário</Label>
              <Input id="lf-name" maxLength={100} value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="Lead · Dezembro" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lf-type">Tipo</Label>
              <select
                id="lf-type"
                className={SELECT}
                value={draft.higherIntent ? "intent" : "volume"}
                onChange={(e) => set({ higherIntent: e.target.value === "intent" })}
              >
                <option value="volume">Mais volume (envio rápido)</option>
                <option value="intent">Maior intenção (revisa antes de enviar)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="lf-intro-title">Introdução: título (opcional)</Label>
              <Input id="lf-intro-title" maxLength={60} value={draft.introTitle} onChange={(e) => set({ introTitle: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lf-intro-text">Introdução: texto (opcional)</Label>
              <Input id="lf-intro-text" maxLength={500} value={draft.introText} onChange={(e) => set({ introText: e.target.value })} />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Perguntas prontas (a Meta já preenche com os dados do perfil)</Label>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {LEAD_FORM_STD_QUESTIONS.map((q) => (
                <label key={q.type} className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.standard.includes(q.type)}
                    onChange={(e) => toggleStd(q.type, e.target.checked)}
                    className="size-4 accent-[hsl(var(--primary))]"
                  />
                  {q.label}
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label>{`Perguntas personalizadas (até ${LEAD_FORM_MAX_CUSTOM})`}</Label>
            {draft.custom.map((q, i) => (
              <div key={i} className="grid grid-cols-1 gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_1fr_auto]">
                <Input
                  maxLength={300}
                  placeholder="Pergunta"
                  value={q.label}
                  onChange={(e) => set({ custom: draft.custom.map((c, j) => (j === i ? { ...c, label: e.target.value } : c)) })}
                />
                <Input
                  maxLength={600}
                  placeholder="Opções separadas por ; (vazio = resposta livre)"
                  value={q.options}
                  onChange={(e) => set({ custom: draft.custom.map((c, j) => (j === i ? { ...c, options: e.target.value } : c)) })}
                />
                <button
                  type="button"
                  aria-label="Remover pergunta"
                  onClick={() => set({ custom: draft.custom.filter((_, j) => j !== i) })}
                  className="inline-flex items-center justify-center px-2 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
            {draft.custom.length < LEAD_FORM_MAX_CUSTOM ? (
              <button
                type="button"
                onClick={() => set({ custom: [...draft.custom, { label: "", options: "" }] })}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                <Plus className="size-3.5" /> Adicionar pergunta
              </button>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="lf-privacy">Link da política de privacidade (obrigatório)</Label>
              <Input id="lf-privacy" type="url" placeholder="https://..." value={draft.privacyUrl} onChange={(e) => set({ privacyUrl: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lf-privacy-text">Texto do link</Label>
              <Input id="lf-privacy-text" maxLength={70} value={draft.privacyText} onChange={(e) => set({ privacyText: e.target.value })} />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Tela de conclusão</Label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input maxLength={60} placeholder="Título" value={draft.thanksTitle} onChange={(e) => set({ thanksTitle: e.target.value })} />
              <Input maxLength={30} placeholder="Texto do botão" value={draft.thanksButton} onChange={(e) => set({ thanksButton: e.target.value })} />
              <textarea
                rows={2}
                maxLength={160}
                placeholder="Mensagem"
                className={AREA}
                value={draft.thanksBody}
                onChange={(e) => set({ thanksBody: e.target.value })}
              />
              <Input type="url" placeholder="Link do botão (https://...)" value={draft.thanksUrl} onChange={(e) => set({ thanksUrl: e.target.value })} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" variant="primary" disabled={creating} onClick={create}>
              {creating ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              {creating ? "Criando na Meta…" : "Criar formulário na Meta"}
            </Button>
            {createError ? <p className="text-xs text-destructive">{createError}</p> : null}
          </div>
          <p className="text-xs text-muted-foreground">
            O formulário fica na página escolhida, em português, e só aparece para quem vê o anúncio. Os leads entram na aba Leads
            de Vendas sozinhos.
          </p>
        </div>
      ) : null}
    </div>
  );
}
