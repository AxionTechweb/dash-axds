"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { formatCurrency } from "@/lib/format";
import type { ReceivableDay } from "@/lib/receivables/calc";

/** Cores dos tokens (acompanham tema e branding), nunca fixas. */
const COLOR_CARD = "hsl(var(--accent-azure))";
const COLOR_PIX = "hsl(var(--primary))";
const COLOR_OTHER = "hsl(var(--accent-emerald))";

function shortDate(value: string): string {
  const [, month, day] = value.split("-");
  return `${day}/${month}`;
}

/** Valor a receber por dia, empilhado por método (prazos em RECEIVABLE_RULES). */
export function ReceivablesChart({ data, currency }: { data: ReceivableDay[]; currency: string }) {
  const hasOther = data.some((d) => d.other > 0);
  const many = data.length > 20;
  return (
    <div className="h-72 w-full p-3">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="currentColor"
            className="text-muted-foreground/15"
            vertical={false}
          />
          <XAxis
            dataKey="date"
            tickFormatter={shortDate}
            tickLine={false}
            axisLine={false}
            interval={many ? 1 : 0}
            angle={-45}
            textAnchor="end"
            height={44}
            tick={{ fontSize: 10, fill: "currentColor" }}
            className="text-muted-foreground"
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={64}
            allowDecimals={false}
            tick={{ fontSize: 11, fill: "currentColor" }}
            className="text-muted-foreground"
            tickFormatter={(value: number) =>
              new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 }).format(value)
            }
          />
          <Tooltip
            cursor={{ fill: "hsl(var(--foreground) / 0.05)" }}
            contentStyle={{
              background: "hsl(var(--card))",
              border: "1px solid hsl(var(--border))",
              borderRadius: "0.75rem",
              fontSize: "0.78rem",
              boxShadow: "0 20px 40px -12px rgb(0 0 0 / 0.6)",
            }}
            labelStyle={{ color: "hsl(var(--muted-foreground))" }}
            itemStyle={{ color: "hsl(var(--foreground))" }}
            labelFormatter={(label) => (typeof label === "string" ? shortDate(label) : String(label ?? ""))}
            formatter={(value, name) => [formatCurrency(Number(value) || 0, currency), String(name ?? "")]}
          />
          <Legend wrapperStyle={{ fontSize: "0.72rem", paddingTop: 4 }} iconType="circle" />
          <Bar dataKey="card" name="Cartão" stackId="r" fill={COLOR_CARD} maxBarSize={22} />
          <Bar dataKey="pix" name="PIX" stackId="r" fill={COLOR_PIX} maxBarSize={22} />
          {hasOther ? (
            <Bar dataKey="other" name="Outros (boleto, PicPay)" stackId="r" fill={COLOR_OTHER} maxBarSize={22} />
          ) : null}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
