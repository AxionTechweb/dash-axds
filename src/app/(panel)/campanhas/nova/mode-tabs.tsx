"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export type Mode = "criar" | "duplicar" | "parametros";

const MODES: { id: Mode; label: string }[] = [
  { id: "criar", label: "Criar do zero" },
  { id: "duplicar", label: "Duplicar existente" },
  { id: "parametros", label: "Parâmetros de URL" },
];

/**
 * Abas de /campanhas/nova. Trocar de aba NÃO navega: os três formulários ficam
 * montados e só o da aba ativa aparece, então o que foi preenchido (textos,
 * arquivos escolhidos) continua lá ao voltar. A URL acompanha via replaceState.
 */
export function ModeTabs({
  initialMode,
  accountId,
  accounts,
  accountLabel,
  notice,
  panels,
}: {
  initialMode: Mode;
  accountId: string;
  accounts: { id: string; label: string }[];
  accountLabel: string;
  /** Aviso entre as abas e o formulário (ex.: erro da Meta ao listar a conta). */
  notice?: ReactNode;
  panels: Record<Mode, ReactNode>;
}) {
  const [mode, setMode] = useState<Mode>(initialMode);
  // Cada aba monta na 1ª visita e não desmonta mais (a de parâmetros consulta a
  // Meta ao montar; não precisa rodar enquanto ninguém abriu a aba).
  const [visited, setVisited] = useState<Set<Mode>>(() => new Set([initialMode]));

  const href = (next: { account?: string; mode?: Mode }) =>
    `/campanhas/nova?${new URLSearchParams({ account: next.account ?? accountId, mode: next.mode ?? mode })}`;

  const select = (next: Mode) => {
    setMode(next);
    setVisited((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
    window.history.replaceState(window.history.state, "", href({ mode: next }));
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="flex gap-1 rounded-lg border border-border bg-[hsl(var(--muted)/0.4)] p-1">
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => select(item.id)}
              aria-pressed={mode === item.id}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm transition-colors",
                mode === item.id
                  ? "bg-[hsl(var(--primary)/0.15)] font-medium text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {accounts.length > 1 ? (
          <nav className="flex flex-wrap gap-1">
            {accounts.map((a) => (
              <Link
                key={a.id}
                href={href({ account: a.id })}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-sm",
                  a.id === accountId
                    ? "border-[hsl(var(--primary)/0.5)] text-primary"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {a.label}
              </Link>
            ))}
          </nav>
        ) : (
          <span className="micro-label">{accountLabel}</span>
        )}
      </div>

      {notice}

      {MODES.filter((item) => visited.has(item.id)).map((item) => (
        <div key={item.id} hidden={mode !== item.id}>
          {panels[item.id]}
        </div>
      ))}
    </>
  );
}
