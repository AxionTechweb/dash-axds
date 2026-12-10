"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useState, useTransition } from "react";

import { customAnswers } from "@/lib/meta/lead-fields";
import type { LeadRow } from "@/lib/meta/leads";
import { formatCurrency, maskEmail, maskPhone } from "@/lib/format";

import { syncLeadsNow, type LeadSyncState } from "./actions";

/** Nome mascarado (LGPD): primeiro nome + inicial do sobrenome. */
function maskName(name: string | null): string {
  if (!name) return "—";
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function humanizeField(name: string): string {
  const clean = name.replace(/[_-]+/g, " ").trim();
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function SyncLeadsButton() {
  const [pending, start] = useTransition();
  const [state, setState] = useState<LeadSyncState>({});
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => start(async () => setState(await syncLeadsNow()))}
        className="h-9 rounded-md border border-border px-3 text-sm hover:bg-muted/40 disabled:opacity-60"
      >
        {pending ? "Buscando…" : "Buscar leads agora"}
      </button>
      {state.ok ? <span className="text-xs text-emerald">{state.ok}</span> : null}
      {state.error ? <span className="text-xs text-destructive">{state.error}</span> : null}
    </div>
  );
}

/** Exibição SEMPRE mascarada (LGPD). O valor em claro fica só no banco. */
export function LeadsTable({ rows }: { rows: LeadRow[] }) {
  const [selected, setSelected] = useState<LeadRow | null>(null);

  if (rows.length === 0) {
    return (
      <p className="p-6 text-center text-sm text-muted-foreground">
        Nenhum lead de formulário no período com os filtros selecionados.
      </p>
    );
  }

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[56rem] text-sm">
          <thead>
            <tr className="border-b border-border text-left">
              {["Data", "Nome", "E-mail", "Telefone", "Campanha", "Conjunto", "Anúncio", "Comprou?"].map(
                (label) => (
                  <th key={label} className="whitespace-nowrap px-3 py-2 micro-label">
                    {label}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr
                key={row.id}
                onClick={() => setSelected(row)}
                className="cursor-pointer hover:bg-muted/40"
              >
                <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-muted-foreground">
                  {formatDate(row.lead_created_at)}
                </td>
                <td className="whitespace-nowrap px-3 py-2">{maskName(row.nome)}</td>
                <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                  {maskEmail(row.email)}
                </td>
                <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                  {maskPhone(row.telefone)}
                </td>
                <td className="max-w-48 truncate px-3 py-2 text-xs">
                  {row.id.startsWith("site-") ? (
                    <span className="mr-1.5 rounded-full bg-[hsl(var(--primary)/0.15)] px-2 py-0.5 text-[0.65rem] font-medium text-primary">
                      Site
                    </span>
                  ) : null}
                  {row.campaign_name ?? (row.id.startsWith("site-") ? "Formulário do site" : "—")}
                </td>
                <td className="max-w-40 truncate px-3 py-2 text-xs text-muted-foreground">
                  {row.adset_name ?? "—"}
                </td>
                <td className="max-w-40 truncate px-3 py-2 text-xs text-muted-foreground">
                  {row.ad_name ?? row.ad_id ?? "—"}
                </td>
                <td className="px-3 py-2">
                  {row.purchase ? (
                    <span className="rounded-full bg-[hsl(var(--accent-emerald)/0.15)] px-2 py-0.5 text-[0.65rem] font-medium text-emerald">
                      Comprou
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <LeadDialog lead={selected} onClose={() => setSelected(null)} />
    </>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[0.62rem] font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </p>
      <p className="truncate font-mono text-xs">{value}</p>
    </div>
  );
}

function LeadDialog({ lead, onClose }: { lead: LeadRow | null; onClose: () => void }) {
  const answers = lead ? customAnswers(lead.field_data) : [];
  return (
    <Dialog.Root open={Boolean(lead)} onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[min(44rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-card p-5 shadow-2xl">
          <Dialog.Title className="text-base font-semibold">Detalhes do lead</Dialog.Title>
          <Dialog.Description className="mt-1 font-mono text-xs text-muted-foreground">
            {lead?.id}
          </Dialog.Description>

          {lead ? (
            <div className="mt-4 space-y-5">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                <Field label="Data" value={formatDate(lead.lead_created_at)} />
                <Field label="Nome" value={maskName(lead.nome)} />
                <Field label="E-mail" value={maskEmail(lead.email)} />
                <Field label="Telefone" value={maskPhone(lead.telefone)} />
                <Field label="Campanha" value={lead.campaign_name ?? "—"} />
                <Field label="Conjunto" value={lead.adset_name ?? "—"} />
                <Field label="Anúncio" value={lead.ad_name ?? "—"} />
                <Field label="ad_id" value={lead.ad_id ?? "—"} />
                <Field
                  label={lead.id.startsWith("site-") ? "Origem" : "Formulário (id)"}
                  value={lead.id.startsWith("site-") ? `Formulário do site (${(lead.form_id ?? "").replace(/^site:/, "")})` : (lead.form_id ?? "—")}
                />
              </div>

              <div>
                <p className="mb-2 text-[0.62rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  Compra
                </p>
                {lead.purchase ? (
                  <p className="text-sm">
                    Comprou <strong>{lead.purchase.produto ?? "produto sem nome"}</strong> em{" "}
                    {formatDate(lead.purchase.created_at)} —{" "}
                    <span className="sensitive">
                      {formatCurrency(Number(lead.purchase.valor) || 0, lead.purchase.moeda ?? "BRL")}
                    </span>
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Nenhuma compra aprovada com o mesmo e-mail ou telefone depois do lead.
                  </p>
                )}
              </div>

              <div>
                <p className="mb-2 text-[0.62rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  Respostas do formulário
                </p>
                {answers.length ? (
                  <dl className="space-y-2">
                    {answers.map((f) => (
                      <div key={f.name}>
                        <dt className="text-xs text-muted-foreground">{humanizeField(f.name)}</dt>
                        <dd className="text-sm">{f.values.join(", ") || "—"}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    O formulário só pediu os dados de contato.
                  </p>
                )}
              </div>
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
