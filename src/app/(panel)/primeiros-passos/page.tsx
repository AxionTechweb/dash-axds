import type { Metadata } from "next";
import { headers } from "next/headers";

import { Card } from "@/components/ui/card";
import { getActiveArea } from "@/lib/areas";
import { getCapiSettings } from "@/lib/capi";
import { CHECKOUT_PLATFORMS } from "@/lib/checkout/platforms";
import { getOnboardingFacts, getProgress } from "@/lib/onboarding";
import { missionStates } from "@/lib/onboarding/model";
import { createClient } from "@/lib/supabase/server";

import type { AccountRow } from "../integracoes/meta-connect";
import { Journey } from "./journey";

export const metadata: Metadata = { title: "Primeiros passos" };
export const dynamic = "force-dynamic";

async function getBaseUrl(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export default async function PrimeirosPassosPage() {
  const area = await getActiveArea();
  if (!area) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">Crie uma área para começar a configuração.</p>
      </Card>
    );
  }

  const supabase = await createClient();
  const [facts, progress, capi, baseUrl, { data: accountsData }, { data: areaRow }] = await Promise.all([
    getOnboardingFacts(area.id),
    getProgress(area.id),
    getCapiSettings(area.id),
    getBaseUrl(),
    supabase
      .from("meta_ad_accounts")
      .select("id, label, ad_account_id, ads_token, alerts_muted")
      .eq("area_id", area.id)
      .order("created_at", { ascending: true }),
    supabase.from("areas").select("public_token").eq("id", area.id).maybeSingle(),
  ]);

  const accounts: AccountRow[] = (accountsData ?? []).map((row) => ({
    id: row.id as string,
    label: row.label as string,
    ad_account_id: row.ad_account_id as string,
    hasToken: Boolean(row.ads_token),
    alertsMuted: Boolean(row.alerts_muted),
  }));

  const states = missionStates(facts, progress.manual, progress.answers);

  return (
    <Journey
      areaName={area.nome}
      facts={facts}
      states={states}
      answers={progress.answers}
      manual={progress.manual}
      completed={Boolean(progress.completedAt)}
      accounts={accounts}
      baseUrl={baseUrl}
      publicToken={(areaRow?.public_token as string) ?? ""}
      platforms={CHECKOUT_PLATFORMS.map((p) => ({ id: p.id, label: p.label }))}
      capi={{
        enabled: capi.enabled,
        pixelId: capi.pixelId,
        hasToken: capi.hasToken,
        testEventCode: capi.testEventCode,
        mirrorBrowser: capi.mirrorBrowser,
      }}
    />
  );
}
