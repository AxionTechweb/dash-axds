"use server";

import { revalidatePath } from "next/cache";

import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import { createFunnel, deleteFunnel, saveFunnel } from "@/lib/funnels";
import { EMPTY_FUNNEL, FunnelDataSchema, starterFunnel } from "@/lib/funnels/model";
import { createAdminClient } from "@/lib/supabase/admin";

export type SaveResult = { ok: true; savedAt: string } | { ok: false; error: string };

async function ctx() {
  const user = await getCurrentUser();
  if (!user) return null;
  const area = await getActiveArea();
  if (!area) return null;
  return { user, area };
}

async function audit(areaId: string, email: string | undefined, action: string, details: Record<string, unknown>) {
  try {
    await createAdminClient().from("audit_log").insert({
      area_id: areaId,
      actor_email: email ?? null,
      action,
      target_type: "funnel",
      details,
    });
  } catch {
    // auditoria não derruba a operação
  }
}

const cleanName = (v: unknown) =>
  (typeof v === "string" ? v : "").replace(/\s+/g, " ").trim().slice(0, 80) || "Funil sem nome";

/** Cria um funil (vazio ou com o modelo inicial) e devolve o id. */
export async function createFunnelAction(name: string, starter: boolean): Promise<{ id?: string; error?: string }> {
  const c = await ctx();
  if (!c) return { error: "Não autenticado." };
  const id = await createFunnel(c.area.id, cleanName(name), starter ? starterFunnel() : EMPTY_FUNNEL);
  if (!id) return { error: "Limite de funis desta área atingido." };
  await audit(c.area.id, c.user.email, "funnel.create", { id });
  revalidatePath("/funil");
  return { id };
}

/** Salva o desenho inteiro (validado: tipos, tamanhos, setas órfãs saem). */
export async function saveFunnelAction(id: string, name: string, data: unknown): Promise<SaveResult> {
  const c = await ctx();
  if (!c) return { ok: false, error: "Não autenticado." };
  if (typeof id !== "string" || !/^[a-f0-9]{16}$/.test(id)) return { ok: false, error: "Funil inválido." };
  const parsed = FunnelDataSchema.safeParse(data);
  if (!parsed.success) return { ok: false, error: "O desenho tem um campo inválido; recarregue a página." };
  const ok = await saveFunnel(c.area.id, id, cleanName(name), parsed.data);
  if (!ok) return { ok: false, error: "Funil não encontrado nesta área." };
  return { ok: true, savedAt: new Date().toISOString() };
}

export async function deleteFunnelAction(id: string): Promise<{ error?: string }> {
  const c = await ctx();
  if (!c) return { error: "Não autenticado." };
  if (typeof id !== "string" || !/^[a-f0-9]{16}$/.test(id)) return { error: "Funil inválido." };
  if (!(await deleteFunnel(c.area.id, id))) return { error: "Funil não encontrado nesta área." };
  await audit(c.area.id, c.user.email, "funnel.delete", { id });
  revalidatePath("/funil");
  return {};
}
