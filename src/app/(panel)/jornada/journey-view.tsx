"use client";

import { ChevronDown, Clock, Layers, MousePointerClick, Route, ShoppingBag, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { KpiCard } from "@/components/panel/kpi-card";
import { Card, CardContent, CardHeader, CardLabel } from "@/components/ui/card";
import { formatCurrency, formatNumber } from "@/lib/format";
import type {
  CreativeContribution,
  CustomerJourney,
  CustomerJourneysResult,
  JourneyTouch,
  TouchRole,
} from "@/lib/journey";
import { cn } from "@/lib/utils";

const COLOR_SOLD = "hsl(var(--primary))";
const COLOR_ASSIST = "hsl(var(--primary) / 0.35)";
const CHART_TOP = 10;
const PAGE = 20;

const ROLE: Record<TouchRole, { label: string; className: string; dot: string }> = {
  last_click: {
    label: "Levou à compra",
    className: "bg-primary text-primary-foreground",
    dot: "bg-primary",
  },
  assist: {
    label: "Ajudou",
    className: "bg-[hsl(var(--primary)/0.15)] text-primary",
    dot: "bg-[hsl(var(--primary)/0.5)]",
  },
  repeat: {
    label: "Já tinha visto",
    className: "bg-[hsl(var(--foreground)/0.1)] text-foreground",
    dot: "bg-[hsl(var(--primary)/0.5)]",
  },
  none: {
    label: "Sem criativo",
    className: "bg-muted text-muted-foreground",
    dot: "bg-[hsl(var(--foreground)/0.25)]",
  },
};

const MATCH: Record<string, string> = {
  user_id: "SRC do rastreio (mesmo navegador)",
  email: "e-mail",
  telefone: "telefone",
};

const dayTime = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const weekday = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { weekday: "long" });

function hoursLabel(h: number | null) {
  if (h == null) return "—";
  if (h < 1) return "< 1 h";
  if (h < 48) return `${formatNumber(h, 1)} h`;
  return `${formatNumber(h / 24, 1)} dias`;
}

const roasLabel = (v: number | null) =>
  v == null ? "—" : `${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x`;

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function JourneyView({
  data,
  currency,
  lookbackDays,
}: {
  data: CustomerJourneysResult;
  currency: string;
  lookbackDays: number;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const money = (v: number) => formatCurrency(v, currency);

  const creativeMap = useMemo(
    () => new Map(data.creatives.map((c) => [c.key, c])),
    [data.creatives],
  );
  const journeys = useMemo(
    () => data.journeys.filter((j) => !selected || j.creatives.includes(selected)),
    [data.journeys, selected],
  );
  const s = data.summary;
  const selectedName = selected ? (creativeMap.get(selected)?.name ?? selected) : null;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Jornada do cliente</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Por quais criativos cada comprador passou até comprar, com dia e horário de cada acesso.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="Compradores rastreados"
          icon={ShoppingBag}
          accent="primary"
          value={formatNumber(s.trackedOrders)}
          sub={`de ${formatNumber(s.totalOrders)} vendas aprovadas · ${money(s.trackedRevenue)}`}
        />
        <KpiCard
          label="Acessos até comprar"
          icon={Route}
          sensitive={false}
          value={formatNumber(s.averageTouches, 1)}
          sub="média de acessos por comprador"
        />
        <KpiCard
          label="Mais de um criativo"
          icon={Layers}
          accent="purple"
          sensitive={false}
          value={formatNumber(s.multiCreativeOrders)}
          sub={
            s.ordersWithCreative > 0
              ? `${Math.round((s.multiCreativeOrders / s.ordersWithCreative) * 100)}% das vendas com criativo`
              : "nenhuma venda com criativo"
          }
        />
        <KpiCard
          label="Tempo até a compra"
          icon={Clock}
          accent="emerald"
          sensitive={false}
          value={hoursLabel(s.averageHoursToPurchase)}
          sub="do primeiro acesso à compra, em média"
        />
      </div>

      {s.totalOrders > 0 && s.trackedOrders === 0 ? (
        <Card className="border-dashed p-6 text-center text-sm text-muted-foreground">
          Nenhuma venda do período foi ligada a um visitante. Confira se o rastreamento
          está instalado na página de vendas e se o checkout devolve o SRC no webhook (
          <Link href="/integracoes" className="text-foreground underline">
            Integrações
          </Link>
          ).
        </Card>
      ) : null}

      {data.metaErrors.length > 0 ? (
        <p className="text-xs text-amber">
          Gasto da Meta incompleto: {data.metaErrors.join(" · ")}
        </p>
      ) : null}

      <CreativeContributionCard
        creatives={data.creatives}
        money={money}
        selected={selected}
        onSelect={setSelected}
      />

      <Card>
        <CardHeader className="flex-col gap-2 sm:flex-row sm:items-start">
          <div>
            <CardLabel>Jornadas</CardLabel>
            <p className="mt-1 text-xs text-muted-foreground">
              Cada acesso do comprador nos {lookbackDays} dias antes da compra. Acesso = visita
              sem pausa maior que 30 minutos. Clique para abrir.
            </p>
          </div>
          {selectedName ? (
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs hover:bg-muted"
            >
              <span className="truncate">Só com: {selectedName}</span>
              <X className="size-3.5 shrink-0" />
            </button>
          ) : null}
        </CardHeader>
        <CardContent>
          <JourneyList key={selected ?? "all"} journeys={journeys} creatives={creativeMap} money={money} />
        </CardContent>
      </Card>
    </div>
  );
}

function CreativeContributionCard({
  creatives,
  money,
  selected,
  onSelect,
}: {
  creatives: CreativeContribution[];
  money: (v: number) => string;
  selected: string | null;
  onSelect: (key: string | null) => void;
}) {
  const top = creatives
    .filter((c) => c.lastClickRevenue + c.assistedRevenue > 0)
    .slice()
    .sort((a, b) => b.lastClickRevenue + b.assistedRevenue - (a.lastClickRevenue + a.assistedRevenue))
    .slice(0, CHART_TOP)
    .map((c) => ({ ...c, label: truncate(c.name, 26) }));

  return (
    <Card>
      <CardHeader className="flex-col">
        <CardLabel>Contribuição dos criativos</CardLabel>
        <p className="text-xs leading-relaxed text-muted-foreground">
          <strong className="font-medium text-foreground">Vendeu</strong> é a venda em que o
          criativo foi o último clique antes da compra.{" "}
          <strong className="font-medium text-foreground">Ajudou</strong> é a venda de outro
          criativo em que este apareceu antes, na jornada da mesma pessoa.{" "}
          <strong className="font-medium text-foreground">ROAS total</strong> = (vendeu + ajudou) ÷
          gasto. A mesma venda conta para todos os criativos da jornada, então não some os ROAS
          totais. Clique numa linha para ver só as jornadas dele.
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        {creatives.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Nenhum comprador do período chegou por um criativo identificado (ad_id ou utm_content
            na URL).
          </p>
        ) : (
          <>
            {top.length > 0 ? (
              <div
                className="sensitive w-full text-muted-foreground"
                style={{ height: Math.max(160, top.length * 34 + 50) }}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={top}
                    layout="vertical"
                    margin={{ top: 0, right: 16, left: 0, bottom: 0 }}
                    barCategoryGap={8}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="currentColor"
                      strokeOpacity={0.12}
                      horizontal={false}
                    />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 11, fill: "currentColor" }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v: number) => money(v).replace(/,\d{2}$/, "")}
                    />
                    <YAxis
                      type="category"
                      dataKey="label"
                      width={170}
                      tick={{ fontSize: 11, fill: "currentColor" }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: "hsl(var(--foreground) / 0.05)" }}
                      contentStyle={{
                        background: "hsl(var(--card))",
                        border: "1px solid hsl(var(--border))",
                        borderRadius: "0.75rem",
                        fontSize: "0.78rem",
                      }}
                      labelStyle={{ color: "hsl(var(--foreground))", fontWeight: 500 }}
                      itemStyle={{ color: "hsl(var(--foreground))" }}
                      labelFormatter={(_, p) =>
                        (p?.[0]?.payload as CreativeContribution | undefined)?.name ?? ""
                      }
                      formatter={(v, name, item) => {
                        const r = item.payload as CreativeContribution;
                        return name === "lastClickRevenue"
                          ? [`${money(Number(v))} · ${formatNumber(r.lastClickSales)} vendas`, "Vendeu (last click)"]
                          : [`${money(Number(v))} · ${formatNumber(r.assistedSales)} vendas`, "Ajudou a vender"];
                      }}
                    />
                    <Legend
                      formatter={(v: string) =>
                        v === "lastClickRevenue" ? "Vendeu (last click)" : "Ajudou a vender"
                      }
                      wrapperStyle={{ fontSize: 12 }}
                    />
                    <Bar dataKey="lastClickRevenue" stackId="c" fill={COLOR_SOLD} />
                    <Bar
                      dataKey="assistedRevenue"
                      stackId="c"
                      fill={COLOR_ASSIST}
                      radius={[0, 4, 4, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : null}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[56rem] text-sm">
                <thead>
                  <tr className="border-b border-border text-left">
                    {[
                      ["Criativo", ""],
                      ["Impressões", ""],
                      ["Gasto", ""],
                      ["Vendeu (last click)", ""],
                      ["Ajudou a vender", ""],
                      ["Vendas na Meta", "Compras que o pixel da Meta atribuiu ao anúncio no período"],
                      ["ROAS last click", "Receita do last click ÷ gasto"],
                      ["ROAS total", "(Receita do last click + receita das vendas em que ajudou) ÷ gasto"],
                    ].map(([label, title], i) => (
                      <th
                        key={label}
                        title={title || undefined}
                        className={cn("whitespace-nowrap px-3 py-2 micro-label", i > 0 && "text-right")}
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {creatives.map((c) => (
                    <tr
                      key={c.key}
                      onClick={() => onSelect(selected === c.key ? null : c.key)}
                      aria-selected={selected === c.key}
                      className={cn(
                        "cursor-pointer transition-colors hover:bg-[hsl(var(--foreground)/0.03)]",
                        selected === c.key && "bg-[hsl(var(--primary)/0.1)] hover:bg-[hsl(var(--primary)/0.1)]",
                      )}
                    >
                      <td className="max-w-[18rem] px-3 py-2">
                        <p className="truncate font-medium" title={c.name}>
                          {c.name}
                        </p>
                        {c.campaignName ? (
                          <p className="truncate text-xs text-muted-foreground" title={c.campaignName}>
                            {c.campaignName}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {c.impressions > 0 ? formatNumber(c.impressions) : "—"}
                      </td>
                      <td className="sensitive px-3 py-2 text-right tabular-nums">
                        {c.spend > 0 ? money(c.spend) : "—"}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        <p className="sensitive">{money(c.lastClickRevenue)}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatNumber(c.lastClickSales)} {c.lastClickSales === 1 ? "venda" : "vendas"}
                        </p>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        <p className="sensitive">{money(c.assistedRevenue)}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatNumber(c.assistedSales)} {c.assistedSales === 1 ? "venda" : "vendas"} de outros
                        </p>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {c.spend > 0 || c.metaPurchases > 0 ? formatNumber(c.metaPurchases) : "—"}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{roasLabel(c.roasLastClick)}</td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">
                        {roasLabel(c.roasTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function TouchItem({
  touch,
  creative,
  money,
}: {
  touch: JourneyTouch;
  creative: CreativeContribution | undefined;
  money: (v: number) => string;
}) {
  const role = ROLE[touch.role];
  return (
    <li className="relative pb-4 last:pb-0">
      <span
        className={cn(
          "absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-background",
          role.dot,
        )}
        aria-hidden
      />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-medium tabular-nums">{dayTime(touch.startedAt)}</span>
        <span className="text-xs capitalize text-muted-foreground">{weekday(touch.startedAt)}</span>
        <span className={cn("rounded-full px-2 py-0.5 text-[0.68rem] font-medium", role.className)}>
          {role.label}
        </span>
      </div>
      <p className="mt-1 text-sm">
        {touch.creativeName ? (
          <>
            <span className="font-medium">{touch.creativeName}</span>
            {touch.campaignName ? (
              <span className="text-muted-foreground"> · {touch.campaignName}</span>
            ) : null}
          </>
        ) : (
          <span className="text-muted-foreground">{touch.source}</span>
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {touch.creativeName ? `${touch.source} · ` : ""}
        {touch.landingPage ?? ""}
        {touch.pageViews > 1 ? ` · ${touch.pageViews} páginas` : ""}
        {touch.hadCheckout ? (
          <span className="ml-1 inline-flex items-center gap-1 text-foreground">
            · <MousePointerClick className="size-3" /> iniciou o checkout
          </span>
        ) : null}
      </p>
      {creative ? (
        <p className="mt-1 text-xs text-muted-foreground">
          Este criativo no período: vendeu{" "}
          <span className="sensitive tabular-nums text-foreground">
            {formatNumber(creative.lastClickSales)} ({money(creative.lastClickRevenue)})
          </span>{" "}
          por last click e ajudou em{" "}
          <span className="sensitive tabular-nums text-foreground">
            {formatNumber(creative.assistedSales)} ({money(creative.assistedRevenue)})
          </span>{" "}
          vendas de outros criativos.
        </p>
      ) : null}
    </li>
  );
}

function JourneyRow({
  journey,
  creatives,
  money,
}: {
  journey: CustomerJourney;
  creatives: Map<string, CreativeContribution>;
  money: (v: number) => string;
}) {
  const [open, setOpen] = useState(false);
  const bought = journey.lastClickCreative ? creatives.get(journey.lastClickCreative) : undefined;
  const n = journey.touches.length;

  return (
    <div className="rounded-lg border border-border">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-start gap-3 rounded-lg p-3 text-left hover:bg-[hsl(var(--foreground)/0.03)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="sensitive font-medium">{journey.email ?? "Comprador"}</span>
            <span className="text-xs text-muted-foreground">comprou em {dayTime(journey.soldAt)}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {journey.productName ?? "Produto"} · {n} {n === 1 ? "acesso" : "acessos"}
            {journey.hoursToPurchase != null
              ? ` · ${hoursLabel(journey.hoursToPurchase)} do primeiro acesso à compra`
              : ""}
          </p>
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {journey.creatives.length === 0 ? (
              <span className="text-xs text-muted-foreground">Nenhum criativo identificado</span>
            ) : (
              journey.creatives.map((key, i) => (
                <span key={key} className="flex items-center gap-1">
                  {i > 0 ? <span className="text-xs text-muted-foreground/60">→</span> : null}
                  <span
                    title={creatives.get(key)?.name ?? key}
                    className={cn(
                      "max-w-[220px] truncate rounded-md px-1.5 py-0.5 text-[0.68rem]",
                      key === journey.lastClickCreative
                        ? "bg-primary text-primary-foreground"
                        : "bg-[hsl(var(--primary)/0.15)] text-primary",
                    )}
                  >
                    {creatives.get(key)?.name ?? key}
                  </span>
                </span>
              ))
            )}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <p className="sensitive font-medium tabular-nums">{money(journey.amount)}</p>
          {bought ? (
            <p className="max-w-[160px] truncate text-xs text-muted-foreground">via {bought.name}</p>
          ) : null}
        </div>
        <ChevronDown
          className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
        />
      </button>
      {open ? (
        <div className="border-t border-border px-4 py-4">
          {n === 0 ? (
            <p className="mb-3 text-xs text-muted-foreground">
              Nenhum acesso registrado nos dias antes da compra (o rastreio pode ter sido
              bloqueado ou a pessoa comprou em outro aparelho).
            </p>
          ) : null}
          <ol className="relative ml-1 border-l border-border pl-4">
            {journey.touches.map((t) => (
              <TouchItem
                key={t.id}
                touch={t}
                creative={t.creativeKey ? creatives.get(t.creativeKey) : undefined}
                money={money}
              />
            ))}
            <li className="relative">
              <span
                className="absolute -left-[23px] top-0.5 flex size-3.5 items-center justify-center rounded-full bg-primary"
                aria-hidden
              >
                <ShoppingBag className="size-2 text-primary-foreground" />
              </span>
              <div className="flex flex-wrap items-center gap-x-2">
                <span className="text-sm font-medium tabular-nums">{dayTime(journey.soldAt)}</span>
                <span className="text-xs capitalize text-muted-foreground">{weekday(journey.soldAt)}</span>
              </div>
              <p className="mt-1 text-sm">
                Comprou <span className="sensitive font-medium tabular-nums">{money(journey.amount)}</span>
                {bought ? (
                  <span className="text-muted-foreground"> — venda creditada a {bought.name} (last click)</span>
                ) : null}
              </p>
              {journey.matchMethod ? (
                <p className="text-xs text-muted-foreground">
                  Pessoa identificada por: {MATCH[journey.matchMethod] ?? journey.matchMethod}
                </p>
              ) : null}
            </li>
          </ol>
        </div>
      ) : null}
    </div>
  );
}

function JourneyList({
  journeys,
  creatives,
  money,
}: {
  journeys: CustomerJourney[];
  creatives: Map<string, CreativeContribution>;
  money: (v: number) => string;
}) {
  const [shown, setShown] = useState(PAGE);

  if (journeys.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Nenhuma jornada no período.</p>;
  }

  return (
    <div className="space-y-2">
      {journeys.slice(0, shown).map((j) => (
        <JourneyRow key={j.orderKey} journey={j} creatives={creatives} money={money} />
      ))}
      {journeys.length > shown ? (
        <div className="pt-2 text-center">
          <button
            type="button"
            onClick={() => setShown((v) => v + PAGE)}
            className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted"
          >
            Mostrar mais ({journeys.length - shown} restantes)
          </button>
        </div>
      ) : null}
    </div>
  );
}
