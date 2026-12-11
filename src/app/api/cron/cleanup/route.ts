import { timingSafeEqual } from "node:crypto";

import { cleanupCapiEvents, retryFailedCapi } from "@/lib/capi";
import { json } from "@/lib/capture";
import { cleanupHeatViews } from "@/lib/heatmap";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/cron/cleanup — limpeza das janelas antigas do rate limit, reenvio
 * das falhas da API de Conversões da Meta e retenção do registro de envios.
 * Protegido pelo CRON_SECRET (falha fechada se não estiver configurado).
 */

export const dynamic = "force-dynamic";

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const header = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;

  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!authorized(request)) return json({ error: "unauthorized" }, 401);

  try {
    const admin = createAdminClient();
    const { error } = await admin.rpc("rate_limit_cleanup", {
      p_older_than_seconds: 3600,
    });
    if (error) throw error;

    // CAPI: falha aqui não derruba a limpeza (tabela pode não existir ainda).
    let capi: unknown = null;
    try {
      capi = await retryFailedCapi();
      await cleanupCapiEvents();
    } catch (err) {
      console.warn("[cron/cleanup] capi:", err);
    }

    // Mapa de calor: exibições com mais de 30 dias.
    const heatRemoved = await cleanupHeatViews();

    return json({ ok: true, capi, heatRemoved }, 200);
  } catch (err) {
    console.error("[cron/cleanup] falha:", err);
    return json({ error: "cleanup_failed" }, 500);
  }
}
