"use client";

import Link from "next/link";
import { useState } from "react";

import type { AdEngagementRow } from "@/lib/heatmap/calc";
import { cn } from "@/lib/utils";

type Row = AdEngagementRow & { name: string | null; campaign: string | null; href: string };
type Key = "views" | "avgDepth" | "reachHalf" | "reachEnd" | "clicksPerView" | "avgSeconds" | "checkoutRate";

/** Abaixo disso a média engana: a linha vai para o fim e não concorre a "melhor". */
const MIN_VIEWS = 10;

const COLUMNS: { key: Key; label: string; hint: string; fmt: (r: Row) => string }[] = [
  { key: "views", label: "Visitas", hint: "Exibições da página vindas do anúncio", fmt: (r) => r.views.toLocaleString("pt-BR") },
  { key: "avgDepth", label: "Rolagem média", hint: "Até onde a pessoa desceu, em média", fmt: (r) => `${r.avgDepth.toLocaleString("pt-BR")}%` },
  { key: "reachHalf", label: "Chegou à metade", hint: "% das visitas que passaram de 50% da página", fmt: (r) => `${r.reachHalf.toLocaleString("pt-BR")}%` },
  { key: "reachEnd", label: "Chegou ao fim", hint: "% das visitas que passaram de 90% da página", fmt: (r) => `${r.reachEnd.toLocaleString("pt-BR")}%` },
  { key: "clicksPerView", label: "Cliques/visita", hint: "Cliques na página por visita", fmt: (r) => r.clicksPerView.toLocaleString("pt-BR") },
  { key: "avgSeconds", label: "Tempo médio", hint: "Segundos com a página na tela", fmt: (r) => `${r.avgSeconds.toLocaleString("pt-BR")} s` },
  { key: "checkoutRate", label: "Foi ao checkout", hint: "% das visitas que clicaram no link do checkout", fmt: (r) => `${r.checkoutRate.toLocaleString("pt-BR")}%` },
];

export function AdEngagementTable({ rows, selectedAd }: { rows: Row[]; selectedAd: string | null }) {
  const [sort, setSort] = useState<Key>("views");
  const sorted = [...rows].sort((a, b) => {
    const fewA = a.views < MIN_VIEWS ? 1 : 0;
    const fewB = b.views < MIN_VIEWS ? 1 : 0;
    return fewA - fewB || b[sort] - a[sort];
  });
  const eligible = rows.filter((r) => r.views >= MIN_VIEWS);
  const best = Object.fromEntries(
    COLUMNS.map((c) => [c.key, eligible.length > 1 ? Math.max(...eligible.map((r) => r[c.key])) : null]),
  ) as Record<Key, number | null>;

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left">
            <th className="micro-label px-3 py-2 font-normal">Anúncio</th>
            {COLUMNS.map((c) => (
              <th key={c.key} className="px-3 py-2 text-right font-normal">
                <button
                  type="button"
                  title={c.hint}
                  onClick={() => setSort(c.key)}
                  className={cn("micro-label hover:text-foreground", sort === c.key && "text-primary")}
                >
                  {c.label}
                  {sort === c.key ? " ↓" : ""}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-foreground/5">
          {sorted.map((r) => (
            <tr
              key={r.adId}
              className={cn(
                "hover:bg-muted/30",
                selectedAd === r.adId && "bg-primary/10",
                r.views < MIN_VIEWS && "text-muted-foreground",
              )}
            >
              <td className="max-w-[320px] px-3 py-2">
                <Link href={r.href} scroll={false} className="block hover:text-primary" title="Ver o mapa só deste anúncio">
                  <span className="block truncate">{r.name ?? `Anúncio ${r.adId}`}</span>
                  <span className="block truncate text-xs text-muted-foreground/70">
                    {r.campaign ?? r.adId}
                  </span>
                </Link>
              </td>
              {COLUMNS.map((c) => (
                <td
                  key={c.key}
                  className={cn(
                    "px-3 py-2 text-right tabular-nums",
                    r.views >= MIN_VIEWS && best[c.key] !== null && r[c.key] === best[c.key] && c.key !== "views"
                      ? "font-semibold text-emerald"
                      : "",
                  )}
                >
                  {c.fmt(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-muted-foreground/70">
        Clique num anúncio para ver o mapa só das visitas dele. Em verde, o melhor de cada coluna; anúncios com menos de{" "}
        {MIN_VIEWS} visitas ficam no fim, em cinza, porque a média ainda engana.
      </p>
    </div>
  );
}
