import type { Metadata } from "next";

import { Card } from "@/components/ui/card";
import { getActiveArea } from "@/lib/areas";
import { getCustomerJourneys, LOOKBACK_DAYS } from "@/lib/journey";
import { resolvePeriod } from "@/lib/period";
import { DEFAULT_SETTINGS, getSettings } from "@/lib/settings";

import { JourneyView } from "./journey-view";

export const metadata: Metadata = { title: "Jornada do cliente" };
export const dynamic = "force-dynamic";

type SearchParams = { period?: string; from?: string; to?: string };

export default async function JornadaPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const period = resolvePeriod(params);

  const activeArea = await getActiveArea();
  if (!activeArea) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">
          Crie uma área para ver a jornada dos clientes.
        </p>
      </Card>
    );
  }

  const [data, settings] = await Promise.all([
    getCustomerJourneys(activeArea.id, period.from, period.to),
    getSettings(activeArea.id),
  ]);
  const currency = settings?.currency ?? DEFAULT_SETTINGS.currency;

  return <JourneyView data={data} currency={currency} lookbackDays={LOOKBACK_DAYS} />;
}
