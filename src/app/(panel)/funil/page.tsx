import type { Metadata } from "next";

import { Card, SectionHeading } from "@/components/ui/card";
import { getActiveArea } from "@/lib/areas";
import { getFunnel, getFunnelStats, listFunnels } from "@/lib/funnels";
import { resolvePeriod } from "@/lib/period";

import { FunnelEditor } from "./funnel-editor";
import { FunnelPicker } from "./funnel-picker";

export const metadata: Metadata = { title: "Funil da oferta" };
export const dynamic = "force-dynamic";

type SearchParams = { period?: string; from?: string; to?: string; f?: string };

export default async function FunilPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const period = resolvePeriod(params);
  const area = await getActiveArea();
  if (!area) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">Crie uma área para desenhar os funis.</p>
      </Card>
    );
  }

  const funnels = await listFunnels(area.id);
  const currentId = funnels.find((f) => f.id === params.f)?.id ?? funnels[0]?.id ?? null;
  const [funnel, numbers] = currentId
    ? await Promise.all([getFunnel(area.id, currentId), getFunnelStats(area.id, period.from, period.to)])
    : [null, null];

  const query = new URLSearchParams();
  for (const k of ["period", "from", "to"] as const) if (params[k]) query.set(k, params[k]!);

  return (
    <div className="space-y-4">
      <SectionHeading
        title="Funil da oferta"
        description="Desenhe o caminho da oferta (anúncio, página, checkout, upsells, área de membros...) e veja em cada etapa as vendas e os visitantes reais do período."
      />
      <FunnelPicker
        funnels={funnels.map((f) => ({ id: f.id, name: f.name }))}
        currentId={currentId}
        query={query.toString()}
      />
      {funnel && numbers ? (
        <FunnelEditor
          key={funnel.id}
          funnelId={funnel.id}
          initialName={funnel.name}
          initialData={funnel.data}
          stats={numbers.stats}
          productNames={numbers.productNames}
          pageUrls={numbers.pageUrls}
          periodLabel={period.label}
        />
      ) : (
        <Card className="p-6 text-sm text-muted-foreground">
          Nenhum funil ainda. &quot;Novo funil&quot; começa com um modelo (anúncio → página → checkout → upsell/downsell
          → obrigado) para você ajustar; &quot;Em branco&quot; começa do zero.
        </Card>
      )}
    </div>
  );
}
