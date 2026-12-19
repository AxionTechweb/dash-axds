"use server";

import { revalidatePath } from "next/cache";

import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createWebinar, deleteWebinar, updateWebinar } from "@/lib/webinars";
import { WebinarFormSchema } from "@/lib/webinars/model";

export type WebinarFormState = { ok?: boolean; error?: string; id?: string } | null;

const FIELDS = [
  "name",
  "campaignTerm",
  "captureUrl",
  "captureStart",
  "liveStart",
  "pitchAt",
  "liveEnd",
  "replayEnd",
  "groupJoined",
  "groupOnDay",
  "attendanceLive",
  "maxLive",
  "liveAtPitch",
  "attendanceReplay",
  "mql",
] as const;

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
      target_type: "webinar",
      details,
    });
  } catch {
    // auditoria não derruba a operação
  }
}

const validId = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{16}$/.test(v);

/** Cria (sem id) ou atualiza (com id) — sempre na área ativa. */
export async function saveWebinarAction(_prev: WebinarFormState, formData: FormData): Promise<WebinarFormState> {
  const c = await ctx();
  if (!c) return { error: "Não autenticado." };

  const raw: Record<string, string> = {};
  for (const k of FIELDS) raw[k] = String(formData.get(k) ?? "");
  const parsed = WebinarFormSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os campos." };

  const id = formData.get("id");
  if (validId(id)) {
    const ok = await updateWebinar(c.area.id, id, parsed.data);
    if (!ok) return { error: "Webinário não encontrado nesta área." };
    await audit(c.area.id, c.user.email, "webinar.update", { id });
    revalidatePath("/webinario");
    return { ok: true, id };
  }

  const newId = await createWebinar(c.area.id, parsed.data);
  if (!newId) return { error: "Limite de webinários desta área atingido." };
  await audit(c.area.id, c.user.email, "webinar.create", { id: newId });
  revalidatePath("/webinario");
  return { ok: true, id: newId };
}

export async function deleteWebinarAction(id: string): Promise<{ ok?: boolean; error?: string }> {
  const c = await ctx();
  if (!c) return { error: "Não autenticado." };
  if (!validId(id)) return { error: "Webinário inválido." };
  const ok = await deleteWebinar(c.area.id, id);
  if (!ok) return { error: "Webinário não encontrado nesta área." };
  await audit(c.area.id, c.user.email, "webinar.delete", { id });
  revalidatePath("/webinario");
  return { ok: true };
}
