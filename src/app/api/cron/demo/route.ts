import { timingSafeEqual } from "node:crypto";

import { json } from "@/lib/capture";
import { refreshDemoAreas } from "@/lib/demo/refresh";

/**
 * GET /api/cron/demo — uma vez por dia (06:10 de Brasília): completa os dados fictícios das áreas
 * de demonstração até agora e apaga o que passou da janela (src/lib/demo/refresh.ts).
 * Mesma proteção dos outros crons: Bearer $CRON_SECRET em tempo constante,
 * falha fechada sem o segredo no env.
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
    return json({ ok: true, results: await refreshDemoAreas() }, 200);
  } catch (err) {
    console.error("[cron/demo] falha:", err);
    return json({ error: "execution_failed" }, 500);
  }
}
