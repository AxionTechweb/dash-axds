"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

import { removeAsaasKey, saveAccessRule, saveAsaasKey, savePlan, type BillingState } from "./billing-actions";

function Msg({ state }: { state: BillingState }) {
  if (state.error) return <p className="text-xs text-destructive">{state.error}</p>;
  if (state.ok) return <p className="text-xs text-primary">{state.ok}</p>;
  return null;
}

export function AsaasKeyForm({ connected }: { connected: boolean }) {
  const [state, action, pending] = useActionState<BillingState, FormData>(saveAsaasKey, {});
  const [rmState, rmAction, rmPending] = useActionState<BillingState, FormData>(removeAsaasKey, {});
  return (
    <div className="space-y-3">
      <form action={action} className="flex flex-wrap items-end gap-2">
        <div className="min-w-64 flex-1">
          <Label htmlFor="asaas-chave">{connected ? "Trocar chave da API" : "Chave da API do Asaas"}</Label>
          <Input id="asaas-chave" name="chave" type="password" autoComplete="off" placeholder="$aact_prod_… ou $aact_hmlg_… (sandbox)" />
        </div>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Conferindo..." : connected ? "Trocar" : "Ligar"}
        </Button>
      </form>
      <Msg state={state} />
      {connected ? (
        <form action={rmAction}>
          <Button type="submit" size="sm" variant="ghost" disabled={rmPending} className="text-muted-foreground hover:text-destructive">
            Desligar Asaas
          </Button>
          <Msg state={rmState} />
        </form>
      ) : null}
      <p className="text-[0.7rem] text-muted-foreground">
        Asaas › Integrações › Chave de API. A chave fica
        cifrada e não aparece mais. Use uma chave de sandbox ($aact_hmlg_) para testar sem cobrar de verdade.
      </p>
    </div>
  );
}

export function PlanForm({
  plan,
}: {
  plan?: { id: string; nome: string; slug: string; valor: number; descricao: string | null };
}) {
  const [state, action, pending] = useActionState<BillingState, FormData>(savePlan, {});
  return (
    <form action={action} className="space-y-3">
      {plan ? <input type="hidden" name="id" value={plan.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label>Nome</Label>
          <Input name="nome" defaultValue={plan?.nome} required placeholder="Formação" />
        </div>
        <div>
          <Label>Endereço (final do link)</Label>
          <Input name="slug" defaultValue={plan?.slug} required placeholder="formacao" />
        </div>
        <div>
          <Label>Valor (R$)</Label>
          <Input name="valor" defaultValue={plan ? String(plan.valor).replace(".", ",") : ""} required inputMode="decimal" placeholder="197,00" />
        </div>
      </div>
      <div>
        <Label>Descrição (aparece na página)</Label>
        <textarea
          name="descricao"
          defaultValue={plan?.descricao ?? ""}
          rows={2}
          maxLength={600}
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
        />
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" variant={plan ? "secondary" : "primary"} disabled={pending}>
          {pending ? "Salvando..." : plan ? "Salvar" : "Criar produto"}
        </Button>
        <Msg state={state} />
      </div>
    </form>
  );
}

export function AccessRuleForm({
  rule,
  areas,
  platforms,
}: {
  rule?: { id: string; area_id: string; plataforma: string; produto: string; boas_vindas: string | null };
  areas: { id: string; nome: string }[];
  platforms: { id: string; label: string }[];
}) {
  const [state, action, pending] = useActionState<BillingState, FormData>(saveAccessRule, {});
  const select = "h-9 w-full rounded-xl border border-border bg-background px-3 text-sm";
  return (
    <form action={action} className="space-y-3">
      {rule ? <input type="hidden" name="id" value={rule.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label>Área que recebe o webhook</Label>
          <select name="area_id" defaultValue={rule?.area_id ?? ""} required className={select}>
            <option value="" disabled>Escolha…</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>{a.nome}</option>
            ))}
          </select>
        </div>
        <div>
          <Label>Plataforma</Label>
          <select name="plataforma" defaultValue={rule?.plataforma ?? "pagtrust"} required className={select}>
            {platforms.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </div>
        <div>
          <Label>Produto (nome ou trecho)</Label>
          <Input name="produto" defaultValue={rule?.produto} required placeholder="Plano Mensal" />
        </div>
      </div>
      <div>
        <Label>E-mail de boas-vindas (opcional, vai junto do convite)</Label>
        <textarea
          name="boas_vindas"
          defaultValue={rule?.boas_vindas ?? ""}
          rows={3}
          maxLength={2000}
          placeholder="Bem-vindo! Seu painel já está liberado. Conecte sua conta de anúncios e seu checkout em Integrações. Se preferir que a gente configure para você, responda este e-mail (serviço com taxa à parte)."
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
        />
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" variant={rule ? "secondary" : "primary"} disabled={pending}>
          {pending ? "Salvando..." : rule ? "Salvar" : "Criar regra"}
        </Button>
        <Msg state={state} />
      </div>
    </form>
  );
}
