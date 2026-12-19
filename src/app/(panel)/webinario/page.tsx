import { Plus, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { Card, SectionHeading } from "@/components/ui/card";
import { getActiveArea } from "@/lib/areas";
import { formatCurrency, formatNumber, formatPercent, formatRoas } from "@/lib/format";
import { DEFAULT_SETTINGS, getSettings } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { getWebinarAuto, listWebinars } from "@/lib/webinars";
import { buildWebinarMetrics, webinarWindow, type Metric } from "@/lib/webinars/model";

import { WebinarForm } from "./webinar-form";

export const metadata: Metadata = { title: "Webinário" };
export const dynamic = "force-dynamic";

type SearchParams = { w?: string; novo?: string };

function show(m: Metric, currency: string): string {
  if (m.value === null || !Number.isFinite(m.value)) return "—";
  switch (m.kind) {
    case "currency":
      return formatCurrency(m.value, currency);
    case "percent":
      return formatPercent(m.value);
    case "roas":
      return formatRoas(m.value);
    default:
      return formatNumber(m.value);
  }
}

const brt = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(
        new Date(iso),
      )
    : null;
const brtDate = (d: Date) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short" }).format(d);

export default async function WebinarioPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const area = await getActiveArea();
  if (!area) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">Crie uma área para cadastrar webinários.</p>
      </Card>
    );
  }

  const webinars = await listWebinars(area.id);
  const creating = params.novo === "1" || webinars.length === 0;
  const current = creating ? null : (webinars.find((w) => w.id === params.w) ?? webinars[0]);

  const [settings, auto] = await Promise.all([
    getSettings(area.id),
    current ? getWebinarAuto(area.id, current) : Promise.resolve(null),
  ]);
  const currency = settings?.currency ?? DEFAULT_SETTINGS.currency;
  const sections = current && auto ? buildWebinarMetrics(current, auto) : [];
  const span = current ? webinarWindow(current) : null;

  return (
    <div className="space-y-4">
      <SectionHeading
        title="Webinário"
        description="Do anúncio à venda: tráfego, página de captura, grupo, comparecimento, replay e conversão de cada webinário."
      />

      <div className="flex flex-wrap items-center gap-2">
        {webinars.map((w) => (
          <Link
            key={w.id}
            href={`/webinario?w=${w.id}`}
            className={cn(
              "rounded-full border px-3.5 py-1.5 text-sm transition-colors",
              current?.id === w.id
                ? "border-[hsl(var(--primary)/0.5)] bg-[hsl(var(--primary)/0.12)] text-foreground"
                : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            {w.name}
          </Link>
        ))}
        <Link
          href="/webinario?novo=1"
          className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-border px-3.5 py-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <Plus className="size-3.5" /> Novo webinário
        </Link>
      </div>

      {creating ? (
        <Card className="space-y-4 p-6">
          <div>
            <p className="micro-label">Novo webinário</p>
            <p className="mt-1 text-sm text-muted-foreground/80">
              O dash liga as campanhas, os leads e as vendas pela palavra do nome da campanha. Os números do grupo e do
              comparecimento você preenche depois, quando souber.
            </p>
          </div>
          <WebinarForm webinar={null} />
        </Card>
      ) : null}

      {current && auto && span ? (
        <>
          <Card className="space-y-2 p-6 text-sm text-muted-foreground">
            <p>
              <span className="text-foreground">Janela:</span> {brtDate(span.from)} até {brtDate(span.to)}
              {current.liveStart ? <> · ao vivo em {brt(current.liveStart)}</> : null}
              {current.pitchAt ? <> · pitch {brt(current.pitchAt)}</> : null}
            </p>
            <p>
              <span className="text-foreground">Campanhas com &quot;{current.campaignTerm}&quot; no nome:</span>{" "}
              {auto.campaigns.length ? auto.campaigns.join(" · ") : "nenhuma com gasto na janela."}
            </p>
            {!current.captureUrl ? (
              <p>Sem URL da página de captura: acessos e formulário do site ficam como &quot;—&quot;.</p>
            ) : null}
            {auto.errors.length ? (
              <p className="flex items-center gap-1.5 text-[hsl(var(--accent-amber))]">
                <TriangleAlert className="size-3.5" /> Meta: {auto.errors.join(" · ")}
              </p>
            ) : null}
            {!current.liveStart || !current.liveEnd ? (
              <p>Sem o início e o fim do ao vivo, as vendas não são separadas entre ao vivo e replay.</p>
            ) : null}
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            {sections.map((s) => (
              <Card key={s.title} className="p-6">
                <p className="micro-label mb-4">{s.title}</p>
                <dl className="divide-y divide-border">
                  {s.metrics.map((m) => (
                    <div key={m.label} className="flex items-baseline justify-between gap-4 py-2">
                      <dt className="text-sm text-muted-foreground">
                        {m.label}
                        {m.manual ? <span className="ml-1.5 text-[10px] uppercase tracking-wide text-muted-foreground/60">manual</span> : null}
                        {m.hint ? <span className="block text-xs text-muted-foreground/60">{m.hint}</span> : null}
                      </dt>
                      <dd className="stat-value shrink-0 text-lg text-foreground">{show(m, currency)}</dd>
                    </div>
                  ))}
                </dl>
              </Card>
            ))}
          </div>

          <Card className="p-6">
            <details>
              <summary className="micro-label cursor-pointer">Editar dados e números do webinário</summary>
              <div className="mt-5">
                <WebinarForm key={current.id} webinar={current} />
              </div>
            </details>
          </Card>
        </>
      ) : null}
    </div>
  );
}
