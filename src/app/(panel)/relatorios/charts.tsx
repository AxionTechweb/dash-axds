"use client";

import { HelpCircle } from "lucide-react";
import { useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { PillGroup, PillItem } from "@/components/ui/button";
import { formatCurrency, formatNumber, formatRoas } from "@/lib/format";
import type { OwnerDay, TrafficDay } from "@/lib/reports/build";

/* ------------------------------------------------------------ ajuda */

/** Ícone "?" com definição e origem — abre no hover, no foco e no toque. */
export function MetricHelp({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex align-middle normal-case tracking-normal">
      <button
        type="button"
        aria-label="Definição e origem da métrica"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onBlur={() => setOpen(false)}
        className="text-muted-foreground transition-colors hover:text-foreground"
      >
        <HelpCircle className="size-3.5" />
      </button>
      {open ? (
        <span
          role="tooltip"
          className="absolute left-1/2 top-6 z-40 w-64 -translate-x-1/2 rounded-xl border border-border bg-[hsl(var(--card))] p-3 text-left font-sans text-xs font-normal leading-relaxed text-foreground shadow-[0_20px_40px_-12px_rgb(0_0_0/0.6)]"
        >
          {text}
        </span>
      ) : null}
    </span>
  );
}

/* ------------------------------------------------------------ comuns */

const C_PRIMARY = "hsl(var(--primary))";
const C_AZURE = "hsl(var(--accent-azure))";
const C_PURPLE = "hsl(var(--accent-purple))";

function fullDate(ymd: string): string {
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}/${y}`;
}
function shortDate(ymd: string): string {
  const [, m, d] = ymd.split("-");
  return `${d}/${m}`;
}
const compact = (v: number) =>
  new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 }).format(v);

const tooltipStyle = {
  contentStyle: {
    background: "hsl(var(--card))",
    border: "1px solid hsl(var(--border))",
    borderRadius: "0.75rem",
    fontSize: "0.78rem",
    boxShadow: "0 20px 40px -12px rgb(0 0 0 / 0.6)",
  },
  labelStyle: { color: "hsl(var(--muted-foreground))" },
  itemStyle: { color: "hsl(var(--foreground))" },
};

/* ------------------------------------------------- evolução (gestor) */

type TrendMode = "money" | "purchases" | "cpa" | "roas";

export function TrafficTrendChart({ data, currency }: { data: TrafficDay[]; currency: string }) {
  const [mode, setMode] = useState<TrendMode>("money");
  const money = (v: number) => formatCurrency(v, currency);

  const format = (key: string, v: number | null): string => {
    if (v === null || v === undefined) return "— (sem investimento no dia)";
    if (key === "purchases") return `${formatNumber(v)} compra${v === 1 ? "" : "s"}`;
    if (key === "roas") return `${formatRoas(v)} (receita ÷ investimento)`;
    if (key === "cpa") return `${money(v)} por compra`;
    return money(v);
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
        <PillGroup>
          {(
            [
              ["money", "Investimento × Receita"],
              ["purchases", "Compras"],
              ["cpa", "CPA"],
              ["roas", "ROAS"],
            ] as [TrendMode, string][]
          ).map(([k, label]) => (
            <PillItem key={k} active={mode === k} onClick={() => setMode(k)}>
              {label}
            </PillItem>
          ))}
        </PillGroup>
      </div>
      <div className="h-72 w-full p-3">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-muted-foreground/15" vertical={false} />
            <XAxis dataKey="day" tickFormatter={shortDate} tickLine={false} axisLine={false} minTickGap={24} tick={{ fontSize: 11, fill: "currentColor" }} className="text-muted-foreground" />
            <YAxis tickLine={false} axisLine={false} width={64} tick={{ fontSize: 11, fill: "currentColor" }} className="text-muted-foreground" tickFormatter={(v: number) => (mode === "roas" ? `${v.toFixed(1)}x` : compact(v))} />
            <Tooltip
              {...tooltipStyle}
              labelFormatter={(l) => (typeof l === "string" ? fullDate(l) : String(l ?? ""))}
              formatter={(value, name, item) => [
                format(String(item?.dataKey ?? ""), value === null || value === undefined ? null : Number(value)),
                String(name ?? ""),
              ]}
            />
            <Legend wrapperStyle={{ fontSize: "0.72rem", paddingTop: 8 }} iconType="circle" />
            {mode === "money" ? (
              <>
                <Line type="monotone" dataKey="revenue" name="Receita atribuída" stroke={C_PRIMARY} strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="spend" name="Investimento" stroke={C_AZURE} strokeWidth={2} dot={false} />
              </>
            ) : mode === "purchases" ? (
              <Bar dataKey="purchases" name="Compras atribuídas" fill={C_PRIMARY} radius={[4, 4, 0, 0]} />
            ) : mode === "cpa" ? (
              <Line type="monotone" dataKey="cpa" name="CPA" stroke={C_PURPLE} strokeWidth={2} connectNulls={false} />
            ) : (
              <Line type="monotone" dataKey="roas" name="ROAS" stroke={C_PRIMARY} strokeWidth={2} connectNulls={false} />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {mode === "cpa" || mode === "roas" ? (
        <p className="px-4 pb-3 text-xs text-muted-foreground">
          Dias sem compra (CPA) ou sem investimento (ROAS) ficam em branco — não há o que dividir.
        </p>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------- evolução (dono) */

export function OwnerTrendChart({
  data,
  currency,
  resultLabel,
}: {
  data: OwnerDay[];
  currency: string;
  resultLabel: string;
}) {
  const money = (v: number) => formatCurrency(v, currency);
  return (
    <div className="h-80 w-full p-3">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-muted-foreground/15" vertical={false} />
          <XAxis dataKey="day" tickFormatter={shortDate} tickLine={false} axisLine={false} minTickGap={24} tick={{ fontSize: 11, fill: "currentColor" }} className="text-muted-foreground" />
          <YAxis tickLine={false} axisLine={false} width={64} tick={{ fontSize: 11, fill: "currentColor" }} className="text-muted-foreground" tickFormatter={compact} />
          <ReferenceLine y={0} stroke="hsl(var(--foreground) / 0.35)" />
          <Tooltip
            {...tooltipStyle}
            labelFormatter={(l) => (typeof l === "string" ? fullDate(l) : String(l ?? ""))}
            formatter={(value, name) => [
              value === null || value === undefined ? "— (sem dado de mídia)" : money(Number(value)),
              String(name ?? ""),
            ]}
          />
          <Legend wrapperStyle={{ fontSize: "0.72rem", paddingTop: 8 }} iconType="circle" />
          {/* Barras: o resultado do dia — negativas ficam abaixo da linha do zero. */}
          <Bar dataKey="result" name={resultLabel} fill={C_PURPLE} radius={[4, 4, 0, 0]} />
          <Line type="monotone" dataKey="net" name="Receita líquida" stroke={C_PRIMARY} strokeWidth={2} dot={false} />
          <Line type="monotone" dataKey="media" name="Investimento em mídia" stroke={C_AZURE} strokeWidth={2} dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
