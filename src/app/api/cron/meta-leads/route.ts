import { timingSafeEqual } from "node:crypto";

import { json } from "@/lib/capture";
import { syncMetaLeadsAllAreas } from "@/lib/meta/leads";

/**
 * GET /api/cron/meta-leads — copia os leads novos de formulário instantâneo da
 * Meta (Lead Ads) para meta_leads, em todas as áreas. Cron Trigger da
 * Cloudflare de hora em hora, no minuto 15 ("15 * * * *" em wrangler.jsonc /
 * worker.ts).
 *
 * Mesma proteção dos outros crons: Authorization: Bearer $CRON_SECRET, em
 * tempo constante, falha fechada sem o segredo no env.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const a = Buffer.from(request.headers.get("authorization") ?? "");
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!authorized(request)) return json({ error: "unauthorized" }, 401);
  try {
    const results = await syncMetaLeadsAllAreas();
    return json(
      {
        ok: true,
        accounts: results.length,
        inserted: results.reduce((sum, r) => sum + r.inserted, 0),
        errors: results.filter((r) => r.error).map((r) => `${r.label}: ${r.error}`),
      },
      200,
    );
  } catch (err) {
    console.error("[cron/meta-leads] falha na execução:", err);
    return json({ error: "execution_failed" }, 500);
  }
}
