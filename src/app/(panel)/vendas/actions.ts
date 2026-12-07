"use server";

import { revalidatePath } from "next/cache";

import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import { syncMetaLeads } from "@/lib/meta/leads";

export type LeadSyncState = { ok?: string; error?: string };

/** Botão "Buscar leads agora" da aba Leads — mesma cópia da tarefa agendada, só da área ativa. */
export async function syncLeadsNow(): Promise<LeadSyncState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Não autenticado." };
  const area = await getActiveArea();
  if (!area) return { error: "Nenhuma área ativa." };

  const results = await syncMetaLeads(area.id);
  revalidatePath("/vendas");

  if (results.length === 0) return { error: "Nenhuma conta de anúncio configurada nesta área." };
  const inserted = results.reduce((sum, r) => sum + r.inserted, 0);
  const errors = results.filter((r) => r.error).map((r) => `${r.label}: ${r.error}`);
  if (errors.length) return { error: errors.join(" · ") };
  return { ok: inserted === 1 ? "1 lead novo." : `${inserted} leads novos.` };
}
