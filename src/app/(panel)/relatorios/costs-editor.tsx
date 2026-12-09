"use client";

import { Trash2 } from "lucide-react";
import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCurrency } from "@/lib/format";
import { formatMonth } from "@/lib/reports/calc";

import {
  deleteOperationCost,
  saveOperationCost,
  saveReportGoals,
  type CostFormState,
} from "./actions";

function Feedback({ state }: { state: CostFormState }) {
  if (state.error) return <p role="alert" className="text-xs text-destructive">{state.error}</p>;
  if (state.ok) return <p className="text-xs text-primary">{state.ok}</p>;
  return null;
}

export function CostsEditor({
  costs,
  months,
  currency,
  cpaGoal,
  roasGoal,
  unavailable,
}: {
  costs: { month: string; category: string; amount: number }[];
  /** Meses que o período cobre (o formulário sugere o mais recente). */
  months: string[];
  currency: string;
  cpaGoal: number | null;
  roasGoal: number | null;
  unavailable: boolean;
}) {
  const [costState, costAction, costPending] = useActionState(saveOperationCost, {});
  const [goalState, goalAction, goalPending] = useActionState(saveReportGoals, {});
  const lastMonth = months[months.length - 1] ?? "";

  if (unavailable) {
    return (
      <p className="p-5 text-sm text-muted-foreground">
        O cadastro de custos e metas ainda não está disponível neste banco (migration <code>0009_reports</code> pendente).
      </p>
    );
  }

  return (
    <div className="grid gap-6 p-5 lg:grid-cols-2">
      <div className="space-y-3">
        <p className="micro-label">Custos operacionais por mês</p>
        <p className="text-xs text-muted-foreground">
          Equipe, ferramentas, produto, frete… Cada mês do período precisa de pelo menos uma linha — mesmo que seja{" "}
          <strong>0</strong> — para o relatório mostrar o <strong>lucro</strong>. Mês sem nenhuma linha é tratado como{" "}
          <em>sem informação</em> e o resultado vira “saldo após mídia”. O valor do mês é rateado pelos dias do período.
        </p>
        <form action={costAction} className="grid grid-cols-[7.5rem_1fr_8rem_auto] items-end gap-2">
          <div>
            <label className="text-[0.7rem] text-muted-foreground" htmlFor="cost-month">Mês</label>
            <Input id="cost-month" name="month" type="month" defaultValue={lastMonth} required />
          </div>
          <div>
            <label className="text-[0.7rem] text-muted-foreground" htmlFor="cost-cat">Categoria</label>
            <Input id="cost-cat" name="category" placeholder="Ex.: Equipe" required maxLength={60} />
          </div>
          <div>
            <label className="text-[0.7rem] text-muted-foreground" htmlFor="cost-amount">Valor do mês</label>
            <Input id="cost-amount" name="amount" inputMode="decimal" placeholder="0,00" required />
          </div>
          <Button type="submit" variant="primary" size="sm" disabled={costPending}>
            {costPending ? "Salvando…" : "Salvar"}
          </Button>
        </form>
        <Feedback state={costState} />
        {costs.length > 0 ? (
          <ul className="divide-y divide-border rounded-xl border border-border text-xs">
            {costs.map((c) => (
              <li key={`${c.month}|${c.category}`} className="flex items-center justify-between gap-3 px-3 py-2">
                <span>
                  <span className="font-mono text-muted-foreground">{formatMonth(c.month)}</span> · {c.category}
                </span>
                <span className="flex items-center gap-3">
                  <span className="sensitive font-mono tabular">{formatCurrency(c.amount, currency)}</span>
                  <form action={deleteOperationCost}>
                    <input type="hidden" name="month" value={c.month} />
                    <input type="hidden" name="category" value={c.category} />
                    <button type="submit" aria-label={`Remover ${c.category}`} className="text-muted-foreground hover:text-destructive">
                      <Trash2 className="size-3.5" />
                    </button>
                  </form>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">Nenhum custo cadastrado ainda.</p>
        )}
      </div>

      <div className="space-y-3">
        <p className="micro-label">Metas de mídia</p>
        <p className="text-xs text-muted-foreground">
          Usadas nos pontos de atenção do Gestor de Tráfego. Em branco = sem meta: o relatório mostra o valor observado
          sem classificar como bom ou ruim.
        </p>
        <form action={goalAction} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
          <div>
            <label className="text-[0.7rem] text-muted-foreground" htmlFor="cpa-goal">CPA máximo ({currency})</label>
            <Input id="cpa-goal" name="cpa_goal" inputMode="decimal" defaultValue={cpaGoal ?? ""} placeholder="sem meta" />
          </div>
          <div>
            <label className="text-[0.7rem] text-muted-foreground" htmlFor="roas-goal">ROAS mínimo (x)</label>
            <Input id="roas-goal" name="roas_goal" inputMode="decimal" defaultValue={roasGoal ?? ""} placeholder="sem meta" />
          </div>
          <Button type="submit" variant="primary" size="sm" disabled={goalPending}>
            {goalPending ? "Salvando…" : "Salvar metas"}
          </Button>
        </form>
        <Feedback state={goalState} />
      </div>
    </div>
  );
}
