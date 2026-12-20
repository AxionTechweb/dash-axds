import type { Metadata } from "next";
import Link from "next/link";

import { Card, SectionHeading } from "@/components/ui/card";
import { getAccess } from "@/lib/access";
import { getActiveArea } from "@/lib/areas";
import { getTrackerPublic } from "@/lib/tracker/settings";

import { TrackerChat } from "./tracker-chat";

export const metadata: Metadata = { title: "Tracker" };
export const dynamic = "force-dynamic";

export default async function TrackerPage() {
  const [area, tracker, access] = await Promise.all([getActiveArea(), getTrackerPublic(), getAccess()]);
  if (!area) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">Crie uma área para conversar com o Tracker.</p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <SectionHeading
        title="Tracker"
        description="Pergunte em português sobre os dados do painel: vendas, campanhas, leads, visitas e webinários da área ativa."
      />
      {tracker.enabled && tracker.configured ? (
        <Card className="p-4 sm:p-6">
          <TrackerChat areaId={area.id} areaName={area.nome} avatar={tracker.avatar} />
          <p className="mt-3 text-[11px] text-muted-foreground/60">
            O Tracker só lê os dados e envia à OpenAI números e contatos mascarados. A conversa fica só neste navegador.
            Confira números importantes nas telas do painel.
          </p>
        </Card>
      ) : (
        <Card className="p-6 text-sm text-muted-foreground">
          O Tracker ainda não está ativo.{" "}
          {access?.isAdmin ? (
            <>
              Coloque a chave da API da OpenAI e o modelo em{" "}
              <Link href="/integracoes#tracker" className="text-foreground underline">
                Integrações › Tracker
              </Link>
              .
            </>
          ) : (
            "Peça a um admin da equipe para ativar em Integrações."
          )}
        </Card>
      )}
    </div>
  );
}
