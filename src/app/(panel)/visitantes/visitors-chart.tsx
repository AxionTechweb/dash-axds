"use client";

import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/** Visitantes e cliques no checkout (linhas, eixo esquerdo) e vendas (barras, eixo direito). */
const COLOR_VISITORS = "hsl(var(--primary))";
const COLOR_CHECKOUT = "hsl(var(--accent-purple))";
const COLOR_SALES = "hsl(var(--accent-emerald))";

function shortDate(value: string): string {
  const [, month, day] = value.split("-");
  return `${day}/${month}`;
}

export function VisitorsChart({
  data,
}: {
  data: { date: string; visitors: number; checkouts: number; sales: number }[];
}) {
  const tick = { fontSize: 11, fill: "currentColor" };
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-muted-foreground/15" vertical={false} />
          <XAxis dataKey="date" tickFormatter={shortDate} tickLine={false} axisLine={false} minTickGap={24} tick={tick} className="text-muted-foreground" />
          <YAxis yAxisId="left" tickLine={false} axisLine={false} width={44} allowDecimals={false} tick={tick} className="text-muted-foreground" />
          <YAxis yAxisId="right" orientation="right" tickLine={false} axisLine={false} width={32} allowDecimals={false} tick={tick} className="text-muted-foreground" />
          <Tooltip
            cursor={{ stroke: "hsl(var(--foreground) / 0.15)" }}
            contentStyle={{
              background: "hsl(var(--card))",
              border: "1px solid hsl(var(--border))",
              borderRadius: "0.75rem",
              fontSize: "0.78rem",
            }}
            labelStyle={{ color: "hsl(var(--muted-foreground))" }}
            itemStyle={{ color: "hsl(var(--foreground))" }}
            labelFormatter={(label) => (typeof label === "string" ? shortDate(label) : String(label ?? ""))}
            formatter={(value, name) => [Number(value).toLocaleString("pt-BR"), String(name ?? "")]}
          />
          <Legend wrapperStyle={{ fontSize: "0.72rem", paddingTop: 8 }} iconType="circle" />
          <Bar yAxisId="right" dataKey="sales" name="Vendas" fill={COLOR_SALES} fillOpacity={0.5} radius={[4, 4, 0, 0]} maxBarSize={18} />
          <Line yAxisId="left" type="monotone" dataKey="visitors" name="Visitantes" stroke={COLOR_VISITORS} strokeWidth={2} dot={false} />
          <Line yAxisId="left" type="monotone" dataKey="checkouts" name="Clicaram no checkout" stroke={COLOR_CHECKOUT} strokeWidth={2} dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
