import type { Metadata } from "next";
import Link from "next/link";

import { Card, CardHeader, CardLabel } from "@/components/ui/card";
import { getActiveArea } from "@/lib/areas";
import { getAdAccounts } from "@/lib/meta/client";
import { loadAccountAssets } from "@/lib/meta/create";

import { CreateCampaignForm, DuplicateCampaignForm } from "./campaign-forms";
import { ModeTabs } from "./mode-tabs";
import { UrlTagsForm } from "./url-tags-form";

export const metadata: Metadata = { title: "Nova campanha" };
export const dynamic = "force-dynamic";

/** Muitos criativos = muitas chamadas à Meta numa criação só (2 por anúncio). */
export const maxDuration = 300;

type SearchParams = { account?: string; mode?: string };

export default async function NovaCampanhaPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const activeArea = await getActiveArea();
  if (!activeArea) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">Crie uma área para subir campanhas.</p>
      </Card>
    );
  }

  const accounts = (await getAdAccounts(activeArea.id)).filter((a) => a.ads_token);
  if (accounts.length === 0) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">
          Conecte uma conta de anúncio com token em{" "}
          <Link href="/integracoes" className="text-primary underline underline-offset-2">
            Integrações
          </Link>{" "}
          (precisa do escopo <span className="font-mono">ads_management</span>).
        </p>
      </Card>
    );
  }

  const account = accounts.find((a) => a.id === params.account) ?? accounts[0];
  const mode: "criar" | "duplicar" | "parametros" =
    params.mode === "duplicar" ? "duplicar" : params.mode === "parametros" ? "parametros" : "criar";
  const assets = await loadAccountAssets(activeArea.id, account.id);

  return (
    <div className="space-y-4">
      <ModeTabs
        initialMode={mode}
        accountId={account.id}
        accountLabel={account.label}
        accounts={accounts.map((a) => ({ id: a.id, label: a.label }))}
        notice={
          assets.error ? (
            <Card className="p-4">
              <p role="alert" className="text-sm text-destructive">
                A Meta devolveu um aviso ao listar os dados da conta: {assets.error}
              </p>
            </Card>
          ) : null
        }
        panels={{
          criar: (
            <Card>
              <CardHeader>
                <CardLabel>Nova campanha</CardLabel>
                <span className="micro-label">{account.label} · criada pausada por padrão</span>
              </CardHeader>
              <CreateCampaignForm
                accountId={account.id}
                currency={assets.currency}
                pages={assets.pages}
                pixels={assets.pixels}
              />
            </Card>
          ),
          duplicar: (
            <Card>
              <CardHeader>
                <CardLabel>Duplicar campanha</CardLabel>
                <span className="micro-label">{account.label} · criada pausada por padrão</span>
              </CardHeader>
              <DuplicateCampaignForm
                accountId={account.id}
                currency={assets.currency}
                campaigns={assets.campaigns}
              />
            </Card>
          ),
          parametros: (
            <Card>
              <CardHeader>
                <CardLabel>Parâmetros de URL nos anúncios existentes</CardLabel>
                <span className="micro-label">{account.label}</span>
              </CardHeader>
              <UrlTagsForm accountId={account.id} />
            </Card>
          ),
        }}
      />
    </div>
  );
}
