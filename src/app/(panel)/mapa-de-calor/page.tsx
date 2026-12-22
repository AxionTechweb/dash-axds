import type { Metadata } from "next";
import Link from "next/link";

import { Card, SectionHeading } from "@/components/ui/card";
import { getActiveArea } from "@/lib/areas";
import type { HeatDevice } from "@/lib/heatmap/calc";
import { getAdEngagement, getHeatmap, HEAT_RETENTION_DAYS, isHeatmapEnabled, listHeatPages } from "@/lib/heatmap";
import { getMetaEntities } from "@/lib/meta/campaigns";
import { resolvePeriod } from "@/lib/period";
import { cn } from "@/lib/utils";

import { toggleHeatmap } from "./actions";
import { AdEngagementTable } from "./ad-engagement-table";
import { HeatmapLegend, HeatmapView, type HeatMode } from "./heatmap-view";
import { PageSelect } from "./page-select";

export const metadata: Metadata = { title: "Mapa de Calor" };
export const dynamic = "force-dynamic";

type SearchParams = {
  period?: string;
  from?: string;
  to?: string;
  url?: string;
  device?: string;
  mode?: string;
  page?: string;
  ad?: string;
};

const MODES: { id: HeatMode; label: string }[] = [
  { id: "both", label: "Calor + cliques" },
  { id: "attention", label: "Só calor" },
  { id: "clicks", label: "Só cliques" },
];

function pageLabel(url: string) {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return url;
  }
}

function Pill({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={active ? "true" : undefined}
      className={cn(
        "rounded-full px-4 py-1.5 text-xs font-medium transition-all",
        active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </Link>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <p className="micro-label">{label}</p>
      <p className="stat-value mt-1 text-2xl text-foreground">{value}</p>
      {hint ? <p className="text-xs text-muted-foreground/70">{hint}</p> : null}
    </div>
  );
}

export default async function MapaDeCalorPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const period = resolvePeriod(params);
  const area = await getActiveArea();
  if (!area) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">Crie uma área para usar o Mapa de Calor.</p>
      </Card>
    );
  }

  const [enabled, pages] = await Promise.all([
    isHeatmapEnabled(area.id),
    listHeatPages(area.id, period.from, period.to).catch(() => []),
  ]);

  const url = pages.find((p) => p.url === params.url)?.url ?? pages[0]?.url ?? null;
  const current = pages.find((p) => p.url === url);
  const device: HeatDevice =
    params.device === "mobile" || params.device === "desktop"
      ? params.device
      : current && current.desktop > current.mobile
        ? "desktop"
        : "mobile";
  const mode: HeatMode = MODES.some((m) => m.id === params.mode) ? (params.mode as HeatMode) : "both";
  const showPage = params.page !== "0";
  const adId = params.ad && /^\d{5,25}$/.test(params.ad) ? params.ad : null;

  const [data, adRows, ads] = url
    ? await Promise.all([
        getHeatmap(area.id, { url, device, from: period.from, to: period.to, adId }),
        getAdEngagement(area.id, { url, from: period.from, to: period.to }),
        getMetaEntities(area.id, "ad", period.from, period.to).catch(() => null),
      ])
    : [null, [], null];

  // Query base: período + filtros atuais; cada link troca só o que muda.
  const base: Record<string, string> = {};
  for (const k of ["period", "from", "to"] as const) if (params[k]) base[k] = params[k]!;
  if (url) base.url = url;
  base.device = device;
  if (mode !== "both") base.mode = mode;
  if (!showPage) base.page = "0";
  if (adId) base.ad = adId;
  const href = (patch: Record<string, string | null>) => {
    const q = new URLSearchParams(base);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) q.delete(k);
      else q.set(k, v);
    }
    return `/mapa-de-calor?${q.toString()}`;
  };

  const adNames = new Map((ads?.rows ?? []).map((a) => [a.id, a]));
  const selectedAdName = adId ? (adNames.get(adId)?.name ?? `Anúncio ${adId}`) : null;
  const deviceCount = current ? (device === "mobile" ? current.mobile : current.desktop) : 0;

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Mapa de Calor"
        description={`Onde as pessoas clicam, até onde rolam e em que parte da página ficam mais tempo. Período: ${period.label}. As visitas ficam guardadas por ${HEAT_RETENTION_DAYS} dias.`}
        actions={
          <form action={toggleHeatmap}>
            <input type="hidden" name="enabled" value={enabled ? "0" : "1"} />
            <button
              type="submit"
              className={cn(
                "inline-flex h-9 items-center gap-2 rounded-full border px-4 text-sm",
                enabled ? "border-emerald/40 text-emerald hover:bg-emerald/10" : "border-border hover:bg-muted/40",
              )}
            >
              <span className={cn("h-2 w-2 rounded-full", enabled ? "bg-emerald" : "bg-muted-foreground/50")} />
              {enabled ? "Coleta ligada · desligar" : "Ligar coleta"}
            </button>
          </form>
        }
      />

      {!enabled ? (
        <Card className="p-6 text-sm text-muted-foreground">
          <p className="micro-label">Como funciona</p>
          <p className="mt-3">
            Com a coleta ligada, o <span className="text-foreground">track.js</span> já instalado nas suas páginas passa a
            medir cada visita: cliques (posição relativa na página), até onde a pessoa rolou e quanto tempo cada trecho
            ficou na tela. Não grava teclas, textos digitados nem gravação de tela. Nada é enviado para fora do painel.
          </p>
          <p className="mt-2">
            Cada visita grava 1 linha no banco (atualizada enquanto a pessoa está na página). Desligue quando não estiver
            analisando.
          </p>
        </Card>
      ) : null}

      {pages.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">
          {enabled
            ? "Nenhuma visita medida no período ainda. Abra uma página com o track.js e volte aqui em alguns minutos."
            : "Ainda não há visitas medidas."}
        </Card>
      ) : url && data ? (
        <>
          <Card className="space-y-4 p-6">
            <div className="flex flex-wrap items-center gap-3">
              <PageSelect
                value={url}
                baseQuery={new URLSearchParams(base).toString()}
                options={pages.map((p) => ({
                  url: p.url,
                  label: `${pageLabel(p.url)} · ${p.views.toLocaleString("pt-BR")} visitas`,
                }))}
              />
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                Abrir a página ↗
              </a>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center gap-1 rounded-full border border-border p-1">
                <Pill href={href({ device: "mobile" })} active={device === "mobile"}>
                  Celular · {current?.mobile.toLocaleString("pt-BR") ?? 0}
                </Pill>
                <Pill href={href({ device: "desktop" })} active={device === "desktop"}>
                  Computador · {current?.desktop.toLocaleString("pt-BR") ?? 0}
                </Pill>
              </div>
              <div className="inline-flex items-center gap-1 rounded-full border border-border p-1">
                {MODES.map((m) => (
                  <Pill key={m.id} href={href({ mode: m.id === "both" ? null : m.id })} active={mode === m.id}>
                    {m.label}
                  </Pill>
                ))}
              </div>
              <div className="inline-flex items-center gap-1 rounded-full border border-border p-1">
                <Pill href={href({ page: null })} active={showPage}>
                  Com a página
                </Pill>
                <Pill href={href({ page: "0" })} active={!showPage}>
                  Só o mapa
                </Pill>
              </div>
            </div>
            {selectedAdName ? (
              <p className="text-sm">
                Só as visitas do anúncio <span className="text-foreground">{selectedAdName}</span> ·{" "}
                <Link href={href({ ad: null })} scroll={false} className="text-primary hover:underline">
                  ver todas
                </Link>
              </p>
            ) : null}
          </Card>

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
            <Card className="space-y-4 p-6">
              {data.views === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhuma visita {device === "mobile" ? "no celular" : "no computador"} nesta página
                  {adId ? " vinda deste anúncio" : ""} no período.
                </p>
              ) : (
                <>
                  <HeatmapLegend mode={mode} />
                  <HeatmapView url={url} device={device} data={data} mode={mode} showPage={showPage} />
                  <p className="text-xs text-muted-foreground/70">
                    A página aparece como está hoje, sem scripts (a visita do painel não conta). Se ela mudou no período, o
                    mapa pode não bater com o layout; site que proíbe ser aberto dentro de outro aparece em branco, e aí use
                    &quot;Só o mapa&quot;.
                  </p>
                </>
              )}
            </Card>
            <Card className="space-y-5 p-6">
              <Stat label="Visitas medidas" value={data.views.toLocaleString("pt-BR")} hint={`de ${deviceCount.toLocaleString("pt-BR")} neste aparelho`} />
              <Stat label="Rolagem média" value={`${data.avgDepth}%`} hint="até onde a pessoa desceu" />
              <Stat label="Chegaram à metade" value={`${(data.reach[10] ?? 0).toLocaleString("pt-BR")}%`} />
              <Stat label="Chegaram ao fim" value={`${(data.reach[18] ?? 0).toLocaleString("pt-BR")}%`} hint="passaram de 90% da página" />
              <Stat
                label="Cliques medidos"
                value={data.clicks.reduce((s, c) => s + c[2], 0).toLocaleString("pt-BR")}
                hint="até 30 por visita"
              />
              <div>
                <p className="micro-label">Cliques nos botões de checkout e WhatsApp</p>
                {data.checkoutButtons.length === 0 ? (
                  <p className="mt-1 text-xs text-muted-foreground/70">
                    Nenhum clique em botão de checkout ou WhatsApp no período.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-3">
                    {data.checkoutButtons.map((b) => (
                      <li key={`${b.index}|${b.target}`}>
                        <p className="text-sm text-foreground">
                          {/^(wa\.me|api\.whatsapp\.com|web\.whatsapp\.com)/.test(b.target)
                            ? b.index ? `WhatsApp ${b.index}` : "WhatsApp"
                            : b.index ? `Botão ${b.index}` : "Botão"}
                          {b.label ? <span className="text-muted-foreground"> · {b.label}</span> : null}
                        </p>
                        <p className="stat-value text-xl text-foreground">
                          {b.clicks.toLocaleString("pt-BR")}{" "}
                          <span className="text-xs text-muted-foreground">
                            {b.clicks === 1 ? "clique" : "cliques"} · {b.rate.toLocaleString("pt-BR")}% das visitas
                            {b.position !== null ? ` · a ${b.position}% da página` : ""}
                          </span>
                        </p>
                        {b.target ? (
                          <p className="truncate font-mono text-[11px] text-muted-foreground/70" title={b.target}>
                            {b.target}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Card>
          </div>

          <Card className="space-y-4 p-6">
            <div>
              <p className="micro-label">Engajamento por anúncio</p>
              <p className="mt-1 text-sm text-muted-foreground/80">
                Visitas desta página que chegaram com o ID do anúncio em utm_content. Mostra qual anúncio traz gente que lê
                e clica, não só quem clica no anúncio.
              </p>
            </div>
            {adRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nenhuma visita com ID de anúncio nesta página no período.
              </p>
            ) : (
              <AdEngagementTable
                selectedAd={adId}
                rows={adRows.map((r) => ({
                  ...r,
                  name: adNames.get(r.adId)?.name ?? null,
                  campaign: adNames.get(r.adId)?.campaignName ?? null,
                  href: href({ ad: adId === r.adId ? null : r.adId }),
                }))}
              />
            )}
          </Card>
        </>
      ) : null}
    </div>
  );
}
