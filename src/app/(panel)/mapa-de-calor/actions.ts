"use server";

import { revalidatePath } from "next/cache";

import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import { setHeatmapEnabled } from "@/lib/heatmap";
import { createAdminClient } from "@/lib/supabase/admin";

/** Liga/desliga a coleta do Mapa de Calor na área ativa (o track.js passa a medir na próxima visita). */
export async function toggleHeatmap(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  if (!user) return;
  const area = await getActiveArea();
  if (!area) return;
  const enabled = formData.get("enabled") === "1";
  await setHeatmapEnabled(area.id, enabled);
  try {
    await createAdminClient().from("audit_log").insert({
      area_id: area.id,
      actor_email: user.email ?? null,
      action: enabled ? "heatmap.enable" : "heatmap.disable",
      target_type: "heatmap",
      details: {},
    });
  } catch {
    // auditoria não derruba a operação
  }
  revalidatePath("/mapa-de-calor");
}
