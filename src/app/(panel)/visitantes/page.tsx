import type { Metadata } from "next";

import { KpiCard } from "@/components/panel/kpi-card";
import { Card, SectionHeading } from "@/components/ui/card";
import { getActiveArea } from "@/lib/areas";
import { getCapiSettings, listCapiEvents } from "@/lib/capi";
import { formatCurrency, formatNumber, formatPercent } from "@/lib/format";
import { resolvePeriod } from "@/lib/period";
import { DEFAULT_SETTINGS, getSettings } from "@/lib/settings";
import type { BreakdownRow } from "@/lib/visitors/calc";
import { getVisitorsReport } from "@/lib/visitors";

import { CapiLog } from "./capi-log";
import { VisitorsChart } from "./visitors-chart";

export const metadata: Metadata = { title: "Visitantes" };
export const dynamic = "force-dynamic";

type SearchParams = { period?: string; from?: string; to?: string };

function prettyUrl(url: string) {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return url;
  }
}

function FunnelStep({ label, value, base, note }: { label: string; value: number; base: number; note?: string }) {
  const p = base > 0 ? (value / base) * 100 : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-foreground">{label}</span>
        <span className="sensitive text-sm tabular-nums text-foreground">
          {formatNumber(value)} <span className="text-xs text-muted-foreground">· {formatPercent(p)}</span>
        </span>
      </div>
      <div className="h-2.5 w-full rounded-full bg-foreground/5">
        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(p, value > 0 ? 1 : 0)}%` }} />
      </div>
      {note ? <p className="text-xs text-muted-foreground/70">{note}</p> : null}
    </div>
  );
}

function BreakdownTable({
  title,
  description,
  keyLabel,
  rows,
  isUrl,
  currency,
}: {
  title: string;
  description: string;
  keyLabel: string;
  rows: BreakdownRow[];
  isUrl?: boolean;
  currency: string;
}) {
  return (
    <Card className="space-y-4 p-6">
      <div>
        <p className="micro-label">{title}</p>
        <p className="mt-1 text-sm text-muted-foreground/80">{description}</p>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nada no período.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="micro-label px-3 py-2 font-normal">{keyLabel}</th>
                <th className="micro-label px-3 py-2 text-right font-normal">Visitantes</th>
                <th className="micro-label px-3 py-2 text-right font-normal">Páginas/visitante</th>
                <th className="micro-label px-3 py-2 text-right font-normal">Checkout</th>
                <th className="micro-label px-3 py-2 text-right font-normal">Compraram</th>
                <th className="micro-label px-3 py-2 text-right font-normal">Conversão</th>
                <th className="micro-label px-3 py-2 text-right font-normal">Receita</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-foreground/5">
              {rows.map((r) => (
                <tr key={r.key} className="hover:bg-muted/30">
                  <td className="max-w-[360px] px-3 py-2">
                    {isUrl ? (
                      <a href={r.key} target="_blank" rel="noopener noreferrer" className="block truncate hover:text-primary" title={r.key}>
                        {prettyUrl(r.key)}
                      </a>
                    ) : (
                      <span className="block truncate" title={r.key}>
                        {r.key}
                      </span>
                    )}
                    {r.hint ? <span className="block truncate text-xs text-muted-foreground/70">{r.hint}</span> : null}
                  </td>
                  <td className="sensitive px-3 py-2 text-right tabular-nums">{formatNumber(r.visitors)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatNumber(r.pagesPerVisitor, 1)}</td>
                  <td className="sensitive px-3 py-2 text-right tabular-nums">
                    {formatNumber(r.checkoutVisitors)}{" "}
                    <span className="text-xs text-muted-foreground">{formatPercent(r.checkoutRate)}</span>
                  </td>
                  <td className="sensitive px-3 py-2 text-right tabular-nums">{formatNumber(r.buyers)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatPercent(r.conversionRate)}</td>
                  <td className="sensitive px-3 py-2 text-right tabular-nums">
                    {r.revenue > 0 ? formatCurrency(r.revenue, currency) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export default async function VisitantesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const period = resolvePeriod(params);
  const area = await getActiveArea();
  if (!area) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">Crie uma área para ver os visitantes.</p>
      </Card>
    );
  }

  const [report, settings, capi, capiLog] = await Promise.all([
    getVisitorsReport(area.id, period.from, period.to),
    getSettings(area.id),
    getCapiSettings(area.id),
    listCapiEvents(area.id),
  ]);
  const capiReady = Boolean(capi.pixelId && capi.hasToken);
  const currency = settings?.currency ?? DEFAULT_SETTINGS.currency;
  const s = report.summary;
  const change =
    s.visitorsChange === null
      ? "sem visitas no período anterior"
      : `${s.visitorsChange >= 0 ? "+" : ""}${formatPercent(s.visitorsChange)} vs. período anterior`;

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Visitantes"
        description={`Quem chegou nas páginas com o track.js, quem clicou para o checkout e quem comprou. Período: ${period.label}. Cada pessoa conta uma vez (ID anônimo do visitante).`}
      />

      {s.visitors === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">
          Nenhuma visita registrada no período. As visitas vêm do track.js instalado nas páginas (evento page_view); sem
          ele, esta página fica vazia, e as vendas continuam sendo atribuídas pelo webhook normalmente.
        </Card>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Visitantes únicos" value={formatNumber(s.visitors)} sub={change} series={report.daily.map((d) => d.visitors)} accent="primary" />
        <KpiCard
          label="Páginas vistas"
          value={formatNumber(s.pageviews)}
          sub={`${formatNumber(s.pagesPerVisitor, 1)} por visitante · ${formatNumber(s.returning)} viram 2+`}
        />
        <KpiCard
          label="Clicaram no checkout"
          value={formatNumber(s.checkoutVisitors)}
          sub={`${formatPercent(s.checkoutRate)} dos visitantes`}
          accent="purple"
        />
        <KpiCard
          label="Conversão da visita"
          value={formatPercent(s.conversionRate)}
          sub={`${formatNumber(s.buyers)} visitantes compraram`}
          accent="emerald"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
        <Card className="space-y-5 p-6">
          <p className="micro-label">Funil</p>
          <FunnelStep label="Visitaram" value={s.visitors} base={s.visitors} />
          <FunnelStep label="Clicaram no checkout" value={s.checkoutVisitors} base={s.visitors} />
          <FunnelStep label="Compraram" value={s.buyers} base={s.visitors} />
          <p className="text-xs text-muted-foreground/70">
            {formatNumber(s.matchedSales)} de {formatNumber(s.sales)} vendas aprovadas do período foram ligadas a uma visita
            deste período (pelo ID do visitante que vai no checkout). As outras vieram sem ID ou de visitas mais antigas.
          </p>
        </Card>
        <Card className="space-y-3 p-6">
          <p className="micro-label">Por dia (UTC)</p>
          <VisitorsChart data={report.daily} />
        </Card>
      </div>

      <BreakdownTable
        title="Páginas de entrada"
        description="Onde a visita começou no período (sem a query string). Vendas e receita são só as ligadas a uma visita."
        keyLabel="Página"
        rows={report.landing}
        isUrl
        currency={currency}
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <BreakdownTable
          title="Origens"
          description="utm_source da 1ª visita; sem UTM, o site de onde a pessoa veio; sem nenhum, Direto."
          keyLabel="Origem"
          rows={report.sources}
          currency={currency}
        />
        <BreakdownTable
          title="Campanhas"
          description="utm_campaign da 1ª visita do período."
          keyLabel="Campanha"
          rows={report.campaigns}
          currency={currency}
        />
      </div>

      {capiReady ? (
        <Card className="space-y-4 p-6">
          <div>
            <p className="micro-label">API de Conversões da Meta · registro de envios</p>
            <p className="mt-1 text-sm text-muted-foreground/80">
              Cada visita e clique para o checkout que saiu para a Meta, com a origem do visitante. Não segue o período do
              topo: são os últimos envios e a contagem das últimas 24 h. Visitas de robôs (revisão da Meta, centros de
              dados) não entram. Configuração em Integrações.
            </p>
          </div>
          <CapiLog
            enabled={capi.enabled}
            summary={Object.entries(capiLog.summary).map(([event, c]) => ({ event, ...c }))}
            events={capiLog.events.map((e) => ({
              id: e.id,
              eventName: e.event_name,
              status: e.status,
              error: e.error,
              transactionId: e.transaction_id,
              createdAt: e.created_at,
              pageUrl: e.page_url,
              utm: {
                source: e.utm_source,
                medium: e.utm_medium,
                campaign: e.utm_campaign,
                content: e.utm_content,
              },
              referrer: e.referrer,
              cameFrom: e.event_referrer,
            }))}
          />
        </Card>
      ) : null}
    </div>
  );
}
