"use client";

import { ArrowDown, ArrowUp, ChevronRight, Layers } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";

import { PillGroup, PillItem } from "@/components/ui/button";
import { formatCurrency, formatNumber, formatPercent, formatRoas } from "@/lib/format";
import {
  aggregatePerformance,
  rankWinners,
  UNKNOWN_AD,
  type AdInput,
  type Attributed,
  type PerfLevel,
  type PerfRow,
  type WinnerCriterion,
} from "@/lib/reports/calc";
import { cn } from "@/lib/utils";

import { MetricHelp } from "./charts";

const LEVELS: { key: PerfLevel; label: string }[] = [
  { key: "campaign", label: "Campanhas" },
  { key: "adset", label: "Conjuntos" },
  { key: "ad", label: "Anúncios" },
  { key: "creative", label: "Criativos" },
];

type SortKey =
  | "name"
  | "spend"
  | "impressions"
  | "linkClicks"
  | "ctr"
  | "cpc"
  | "cpm"
  | "purchases"
  | "cpa"
  | "revenue"
  | "roas";

const DASH = "—";

function Thumb({ url }: { url: string | null }) {
  if (!url) return <span className="inline-block size-9 shrink-0 rounded-md bg-muted" aria-hidden />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" className="size-9 shrink-0 rounded-md object-cover" loading="lazy" />;
}

/* ---------------------------------------------------- desempenho detalhado */

export function PerformanceTable({
  ads,
  attributed,
  currency,
  initialLevel,
  initialCampaign,
  initialFocus,
  help,
}: {
  ads: AdInput[];
  attributed: [string, Attributed][];
  currency: string;
  initialLevel: PerfLevel;
  initialCampaign: string | null;
  initialFocus: string | null;
  help: Record<string, string>;
}) {
  const [level, setLevel] = useState<PerfLevel>(initialLevel);
  const [campaign, setCampaign] = useState<string>(initialCampaign ?? "");
  const [adset, setAdset] = useState<string>("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "spend", dir: -1 });
  const [open, setOpen] = useState<string | null>(initialFocus);

  // Os links da página (pontos de atenção, vencedores) mudam a URL e a página
  // remonta a tabela (key) já no filtro certo; aqui só rola até ela.
  useEffect(() => {
    if (initialFocus || initialCampaign) {
      document.getElementById("desempenho")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [initialCampaign, initialFocus]);

  const money = (v: number) => formatCurrency(v, currency);
  const attMap = useMemo(() => new Map(attributed), [attributed]);
  // Só o que teve atividade no período (anúncio parado, sem gasto nem venda,
  // não entra — vinha sem nome, só com o ID).
  const active = useMemo(
    () => ads.filter((a) => a.spend > 0 || a.impressions > 0 || attMap.has(a.adId)),
    [ads, attMap],
  );

  const campaigns = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of active) if (a.campaignId) m.set(a.campaignId, a.campaignName ?? a.campaignId);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [active]);

  const rows = useMemo(() => {
    const filtered = active.filter(
      (a) => (!campaign || a.campaignId === campaign) && (!adset || a.adsetId === adset),
    );
    // Com filtro, só a atribuição dos anúncios filtrados entra (sem a linha
    // "não identificado", que não pertence a campanha nenhuma).
    const att = campaign || adset
      ? new Map([...attMap].filter(([id]) => filtered.some((a) => a.adId === id)))
      : attMap;
    const list = aggregatePerformance(filtered, att, level);
    const v = (r: PerfRow): number | string => {
      const x = r[sort.key];
      return x === null || x === undefined ? -Infinity : (x as number | string);
    };
    return list.sort((a, b) => {
      const x = v(a);
      const y = v(b);
      if (typeof x === "string" || typeof y === "string") return String(x).localeCompare(String(y)) * sort.dir;
      return ((x as number) - (y as number)) * sort.dir;
    });
  }, [active, attMap, campaign, adset, level, sort]);

  const drill = (r: PerfRow) => {
    if (r.key === UNKNOWN_AD) return;
    if (level === "campaign" && r.campaignId) {
      setCampaign(r.campaignId);
      setAdset("");
      setLevel("adset");
    } else if (level === "adset" && r.adsetId) {
      setAdset(r.adsetId);
      setLevel("ad");
    } else {
      setOpen(open === r.key ? null : r.key);
    }
  };

  const col = (key: SortKey, label: string, helpKey?: string) => (
    <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
      <span className="inline-flex items-center gap-1">
        <button
          type="button"
          onClick={() => setSort((s) => ({ key, dir: s.key === key ? ((-s.dir) as 1 | -1) : -1 }))}
          className="inline-flex items-center gap-1 hover:text-foreground"
        >
          {label}
          {sort.key === key ? sort.dir === -1 ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" /> : null}
        </button>
        {helpKey && help[helpKey] ? <MetricHelp text={help[helpKey]} /> : null}
      </span>
    </th>
  );

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-border/60 px-4 py-3">
        <PillGroup>
          {LEVELS.map((l) => (
            <PillItem key={l.key} active={level === l.key} onClick={() => setLevel(l.key)}>
              {l.label}
            </PillItem>
          ))}
        </PillGroup>
        <select
          aria-label="Canal"
          className="h-8 rounded-full border border-border bg-transparent px-3 text-xs"
          defaultValue="meta"
        >
          <option value="meta">Canal: Meta Ads</option>
        </select>
        <select
          aria-label="Campanha"
          value={campaign}
          onChange={(e) => {
            setCampaign(e.target.value);
            setAdset("");
          }}
          className="h-8 max-w-[16rem] rounded-full border border-border bg-transparent px-3 text-xs"
        >
          <option value="">Todas as campanhas</option>
          {campaigns.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        {campaign || adset ? (
          <button
            type="button"
            onClick={() => {
              setCampaign("");
              setAdset("");
            }}
            className="text-xs text-primary hover:underline"
          >
            Limpar filtro
          </button>
        ) : null}
        <span className="ml-auto text-[0.7rem] text-muted-foreground">
          Google Ads e outros canais pagos não estão integrados — só Meta Ads tem investimento.
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[1100px] text-xs">
          <thead className="text-muted-foreground">
            <tr className="border-b border-border/60">
              <th className="px-3 py-2 text-left font-medium">
                <button type="button" onClick={() => setSort((s) => ({ key: "name", dir: s.key === "name" ? ((-s.dir) as 1 | -1) : 1 }))}>
                  Nome
                </button>
              </th>
              {col("spend", "Investimento", "spend")}
              {col("impressions", "Impressões", "impressions")}
              {col("linkClicks", "Cliques no link", "linkClicks")}
              {col("ctr", "CTR link", "ctr")}
              {col("cpc", "CPC link", "cpc")}
              {col("cpm", "CPM", "cpm")}
              {col("purchases", "Compras", "purchases")}
              {col("cpa", "CPA", "cpa")}
              {col("revenue", "Receita atrib.", "revenue")}
              {col("roas", "ROAS", "roas")}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={11} className="p-6 text-center text-muted-foreground">
                  Nenhum dado de mídia no período.
                </td>
              </tr>
            ) : null}
            {rows.map((r) => (
              <Fragment key={r.key}>
                <tr
                  id={`row-${r.key}`}
                  className={cn(
                    "border-b border-border/40 hover:bg-[hsl(var(--foreground)/0.03)]",
                    open === r.key && "bg-[hsl(var(--primary)/0.06)]",
                  )}
                >
                  <td className="px-3 py-2">
                    <button type="button" onClick={() => drill(r)} className="flex items-center gap-2 text-left">
                      {level === "ad" || level === "creative" ? <Thumb url={r.thumbnailUrl} /> : null}
                      <span>
                        <span className="block max-w-[22rem] truncate font-medium text-foreground">{r.name}</span>
                        <span className="block text-[0.68rem] text-muted-foreground">
                          {r.channel}
                          {level !== "campaign" && r.campaignName ? ` · ${r.campaignName}` : ""}
                          {level === "creative" && r.ads.length > 1 ? ` · ${r.ads.length} anúncios` : ""}
                          {r.ungrouped ? " · sem id de criativo (não agrupado)" : ""}
                        </span>
                      </span>
                      {level === "campaign" || level === "adset" || (level === "creative" && r.ads.length > 1) ? (
                        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : null}
                    </button>
                  </td>
                  <td className="sensitive px-3 py-2 text-right tabular">{r.key === UNKNOWN_AD ? DASH : money(r.spend)}</td>
                  <td className="px-3 py-2 text-right tabular">{r.key === UNKNOWN_AD ? DASH : formatNumber(r.impressions)}</td>
                  <td className="px-3 py-2 text-right tabular">{r.linkClicks === null ? DASH : formatNumber(r.linkClicks)}</td>
                  <td className="px-3 py-2 text-right tabular">{r.ctr === null ? DASH : formatPercent(r.ctr, 2)}</td>
                  <td className="sensitive px-3 py-2 text-right tabular">{r.cpc === null ? DASH : money(r.cpc)}</td>
                  <td className="sensitive px-3 py-2 text-right tabular">{r.cpm === null ? DASH : money(r.cpm)}</td>
                  <td className="px-3 py-2 text-right tabular">{formatNumber(r.purchases)}</td>
                  <td className="sensitive px-3 py-2 text-right tabular">{r.cpa === null ? DASH : money(r.cpa)}</td>
                  <td className="sensitive px-3 py-2 text-right tabular">{money(r.revenue)}</td>
                  <td className="px-3 py-2 text-right tabular">{r.roas === null ? DASH : formatRoas(r.roas)}</td>
                </tr>
                {open === r.key && r.ads.length > 0 && level === "creative" ? (
                  <tr className="border-b border-border/40 bg-[hsl(var(--foreground)/0.02)]">
                    <td colSpan={11} className="px-6 py-3">
                      <p className="micro-label mb-2 flex items-center gap-1.5">
                        <Layers className="size-3" /> Composição do resultado ({r.ads.length} anúncio{r.ads.length === 1 ? "" : "s"} com o mesmo criativo)
                      </p>
                      <ul className="space-y-1">
                        {r.ads.map((a) => (
                          <li key={a.adId} className="flex flex-wrap justify-between gap-3">
                            <span className="truncate">
                              {a.adName} <span className="text-muted-foreground">· {a.campaignName ?? "—"}</span>
                            </span>
                            <span className="sensitive font-mono tabular text-muted-foreground">
                              {money(a.spend)} · {a.purchases} compra{a.purchases === 1 ? "" : "s"} · {money(a.revenue)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="px-4 py-3 text-[0.7rem] text-muted-foreground">
        Compras e receita: atribuição própria (último clique, pelo ID do anúncio que chegou no checkout). Investimento,
        impressões e cliques: Meta Ads. Clique em uma campanha para ver os conjuntos, e num conjunto para ver os anúncios.
      </p>
    </div>
  );
}

/* ---------------------------------------------------- criativos vencedores */

const CRITERIA: { key: WinnerCriterion; label: string }[] = [
  { key: "contribution", label: "Contribuição" },
  { key: "revenue", label: "Receita" },
  { key: "purchases", label: "Compras" },
  { key: "roas", label: "ROAS" },
  { key: "cpa", label: "Menor CPA" },
];

export function WinnersRanking({
  ads,
  attributed,
  costsByAd,
  currency,
  costsDescription,
}: {
  ads: AdInput[];
  attributed: [string, Attributed][];
  costsByAd: [string, number][] | null;
  currency: string;
  costsDescription: string;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [criterion, setCriterion] = useState<WinnerCriterion>(costsByAd ? "contribution" : "revenue");
  const [minPurchases, setMinPurchases] = useState(2);
  const [minSpend, setMinSpend] = useState(0);
  const money = (v: number) => formatCurrency(v, currency);

  const result = useMemo(() => {
    const rows = aggregatePerformance(ads, new Map(attributed), "creative");
    return rankWinners({
      rows,
      costsByAd: costsByAd ? new Map(costsByAd) : null,
      criterion,
      minPurchases,
      minSpend,
    });
  }, [ads, attributed, costsByAd, criterion, minPurchases, minSpend]);

  const hrefFor = (key: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("view", "gestor");
    p.set("level", "creative");
    p.set("focus", key);
    p.delete("campaign");
    return `${pathname}?${p.toString()}#desempenho`;
  };

  const criterionText: Record<WinnerCriterion, string> = {
    contribution: `Maior contribuição financeira: receita atribuída − investimento − custos atribuíveis (${costsDescription}).`,
    revenue: costsByAd
      ? "Maior receita atribuída (volume)."
      : "Maior receita atribuída — critério inicial porque a contribuição financeira está indisponível (salve as preferências da área com imposto e taxa de gateway).",
    purchases: "Mais compras atribuídas (volume).",
    roas: "Maior ROAS: receita atribuída ÷ investimento (retorno).",
    cpa: "Menor CPA: investimento ÷ compras (eficiência).",
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-border/60 px-4 py-3">
        <PillGroup>
          {CRITERIA.filter((c) => c.key !== "contribution" || costsByAd).map((c) => (
            <PillItem key={c.key} active={result.criterion === c.key} onClick={() => setCriterion(c.key)}>
              {c.label}
            </PillItem>
          ))}
        </PillGroup>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          Mín. compras
          <input
            type="number"
            min={1}
            value={minPurchases}
            onChange={(e) => setMinPurchases(Math.max(1, Number(e.target.value) || 1))}
            className="h-8 w-16 rounded-full border border-border bg-transparent px-3 text-xs text-foreground"
          />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          Mín. investimento
          <input
            type="number"
            min={0}
            step={10}
            value={minSpend}
            onChange={(e) => setMinSpend(Math.max(0, Number(e.target.value) || 0))}
            className="h-8 w-24 rounded-full border border-border bg-transparent px-3 text-xs text-foreground"
          />
        </label>
      </div>
      <p className="px-4 pt-3 text-xs text-muted-foreground">
        <strong className="text-foreground">Critério:</strong> {criterionText[result.criterion]} Concorrem só peças com pelo
        menos {minPurchases} compra{minPurchases === 1 ? "" : "s"}
        {minSpend > 0 ? ` e ${money(minSpend)} investidos` : ""}. Criativos são agrupados pelo ID do criativo da Meta.
      </p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-xs">
          <thead className="text-muted-foreground">
            <tr className="border-b border-border/60">
              <th className="px-3 py-2 text-left font-medium">#</th>
              <th className="px-3 py-2 text-left font-medium">Criativo</th>
              <th className="px-3 py-2 text-right font-medium">Investimento</th>
              <th className="px-3 py-2 text-right font-medium">Compras</th>
              <th className="px-3 py-2 text-right font-medium">Receita atrib.</th>
              <th className="px-3 py-2 text-right font-medium">CPA</th>
              <th className="px-3 py-2 text-right font-medium">ROAS</th>
              {costsByAd ? <th className="px-3 py-2 text-right font-medium">Contribuição estimada</th> : null}
            </tr>
          </thead>
          <tbody>
            {result.ranked.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-6 text-center text-muted-foreground">
                  Nenhum criativo atinge o mínimo escolhido no período.
                </td>
              </tr>
            ) : null}
            {result.ranked.map((r, i) => (
              <tr key={r.key} className="border-b border-border/40 hover:bg-[hsl(var(--foreground)/0.03)]">
                <td className="px-3 py-2 font-mono text-muted-foreground">{i + 1}</td>
                <td className="px-3 py-2">
                  <Link href={hrefFor(r.key)} className="flex items-center gap-2" scroll={false}>
                    <Thumb url={r.thumbnailUrl} />
                    <span>
                      <span className="block max-w-[20rem] truncate font-medium text-foreground hover:underline">{r.name}</span>
                      <span className="block text-[0.68rem] text-muted-foreground">
                        {r.channel} · {r.campaignName ?? "—"}
                        {r.ads.length > 1 ? ` · ${r.ads.length} anúncios` : ""}
                        {r.lowData ? " · poucos dados" : ""}
                      </span>
                    </span>
                  </Link>
                </td>
                <td className="sensitive px-3 py-2 text-right tabular">{money(r.spend)}</td>
                <td className="px-3 py-2 text-right tabular">{formatNumber(r.purchases)}</td>
                <td className="sensitive px-3 py-2 text-right tabular">{money(r.revenue)}</td>
                <td className="sensitive px-3 py-2 text-right tabular">{r.cpa === null ? DASH : money(r.cpa)}</td>
                <td className="px-3 py-2 text-right tabular">{r.roas === null ? DASH : formatRoas(r.roas)}</td>
                {costsByAd ? (
                  <td className={cn("sensitive px-3 py-2 text-right tabular", (r.contribution ?? 0) < 0 && "text-destructive")}>
                    {r.contribution === null ? DASH : money(r.contribution)}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {result.others.some((r) => r.purchases > 0) ? (
        <details className="border-t border-border/60">
          <summary className="cursor-pointer px-4 py-2.5 text-xs text-muted-foreground hover:text-foreground">
            Outras peças com venda, abaixo do mínimo ({result.others.filter((r) => r.purchases > 0).length})
          </summary>
          <ul className="space-y-1 px-4 pb-3 text-xs">
            {result.others
              .filter((r) => r.purchases > 0)
              .map((r) => (
                <li key={r.key} className="flex flex-wrap justify-between gap-3">
                  <Link href={hrefFor(r.key)} className="truncate hover:underline" scroll={false}>
                    {r.name} {r.lowData ? <span className="text-amber">· poucos dados</span> : null}
                  </Link>
                  <span className="sensitive font-mono tabular text-muted-foreground">
                    {r.purchases} compra{r.purchases === 1 ? "" : "s"} · {money(r.revenue)} ·{" "}
                    {r.roas === null ? DASH : formatRoas(r.roas)}
                  </span>
                </li>
              ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
