"use client";

import { useActionState, useState } from "react";

import { importSalesCsv, type CsvImportState } from "./actions";

/**
 * Exportar / importar CSV da aba Compras ou Leads.
 * `query` = filtros atuais da tela (o export sai com o mesmo recorte).
 */
export function CsvTools({ tab, query }: { tab: "compras" | "leads"; query: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<CsvImportState, FormData>(importSalesCsv, {});
  const exportHref = `/api/vendas/export?${query}`;
  const templateHref = `/api/vendas/export?tab=${tab}&modelo=1`;
  const btn = "inline-flex h-9 items-center rounded-md border border-border px-3 text-sm hover:bg-muted/40";

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <a href={exportHref} className={btn} download>
          Exportar CSV
        </a>
        <button type="button" className={btn} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          Importar CSV
        </button>
      </div>

      {open ? (
        <form
          action={action}
          className="flex flex-col gap-2 rounded-md border border-border bg-[hsl(var(--muted)/0.25)] p-3 text-sm"
        >
          <input type="hidden" name="tab" value={tab} />
          <p className="text-xs text-muted-foreground">
            Use o mesmo modelo da exportação (separador <code>;</code> ou <code>,</code>). A importação só
            acrescenta: {tab === "leads" ? "lead com o mesmo ID" : "compra com a mesma transação"} que já existe é
            pulad{tab === "leads" ? "o" : "a"}, nunca sobrescrita.{" "}
            {tab === "leads"
              ? "Leads importados não recebem a mensagem automática de WhatsApp."
              : "Compras importadas não enviam conversão, WhatsApp nem notificação."}{" "}
            Obrigatórias:{" "}
            {tab === "leads"
              ? "Data e E-mail ou Telefone."
              : "Data, Transação, Plataforma, Status e Valor."}{" "}
            Datas sem fuso = horário de Brasília. Até 5.000 linhas / 2 MB.{" "}
            <a href={templateHref} className="underline" download>
              Baixar modelo
            </a>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="file"
              name="file"
              accept=".csv,text/csv,text/plain"
              required
              className="text-xs file:mr-2 file:h-8 file:rounded-md file:border file:border-border file:bg-transparent file:px-3 file:text-sm"
            />
            <button
              type="submit"
              disabled={pending}
              className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-60"
            >
              {pending ? "Importando…" : "Importar"}
            </button>
          </div>
          {state.ok ? <p className="text-xs text-emerald">{state.ok}</p> : null}
          {state.error ? <p className="text-xs text-destructive">{state.error}</p> : null}
          {state.details?.length ? (
            <ul className="max-h-40 list-disc overflow-auto pl-5 text-xs text-muted-foreground">
              {state.details.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
