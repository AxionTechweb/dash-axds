import { z } from "zod";

import { botReason } from "@/lib/bots";

import { guardCapture, handlePreflight, json, norm, tokenFrom } from "@/lib/capture";
import { deviceOf, pageKey } from "@/lib/heatmap/calc";
import { isHeatmapEnabled, recordHeatView } from "@/lib/heatmap";
import { isValidVisitorId } from "@/lib/ids";

/**
 * POST /api/heat?a=<token> — resumo do Mapa de Calor de UMA exibição de página
 * (track.js, via sendBeacon ao esconder a aba / fechar a página).
 *
 * Público, como /api/event: token da área + CORS + rate limit. Só grava quando a
 * área LIGOU o mapa. Tudo é validado e cortado; nada sai daqui para fora.
 */

export const dynamic = "force-dynamic";

const num = (min: number, max: number) => z.number().finite().min(min).max(max);

const BodySchema = z.object({
  id: z.string().regex(/^[0-9A-Za-z-]{8,64}$/),
  userId: z.string().max(64).optional().nullable(),
  url: z.string().max(2048),
  w: num(0, 10_000),
  h: num(0, 200_000),
  d: num(0, 100),
  s: num(0, 86_400),
  /** cliques: [x em milésimos da largura, y em px da página], até 30 */
  c: z.array(z.tuple([num(0, 1000), num(0, 200_000)])).max(30),
  /** segundos na tela de cada faixa de 5% da página */
  b: z.array(num(0, 86_400)).length(20),
  ad: z.string().max(255).optional().nullable(),
  k: z.union([z.literal(0), z.literal(1)]).optional(),
  /** cliques em botões de checkout: [nº do botão na página, texto, destino, % da página], até 10 */
  ck: z
    .array(
      z
        .tuple([
          num(0, 1000),
          z.string().max(2000).transform((s) => s.slice(0, 80)),
          z.string().max(2000).transform((s) => s.slice(0, 200)),
        ])
        // % da página onde o botão está (o track.js antigo não manda)
        .rest(num(0, 100)),
    )
    .max(10)
    .optional(),
});

export async function OPTIONS(request: Request) {
  return handlePreflight(request);
}

export async function POST(request: Request) {
  let raw: unknown;
  try {
    raw = JSON.parse(await request.text());
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) return json({ error: "invalid_payload" }, 400);
  const body = parsed.data;

  const token = tokenFrom(request, {});
  const guard = await guardCapture(request, token, "heat", 120, 60);
  if (!guard.ok) return guard.response;
  const { area, headers } = guard;

  // Robô (revisão da Meta, centro de dados): não grava e não manda para a CAPI.
  if (botReason(guard.ctx)) return json({ ok: true, ignored: "bot" }, 200, headers);

  if (!(await isHeatmapEnabled(area.id))) return json({ ok: true, skipped: "disabled" }, 200, headers);

  const url = pageKey(body.url);
  if (!url || body.w <= 0 || body.h <= 0) return json({ error: "invalid_payload" }, 400, headers);

  const userId = norm(body.userId);
  const ad = norm(body.ad);
  await recordHeatView({
    id: body.id,
    areaId: area.id,
    userId: userId && isValidVisitorId(userId) ? userId : null,
    url,
    device: deviceOf(body.w),
    width: Math.round(body.w),
    docHeight: Math.round(body.h),
    depth: Math.round(body.d),
    durationS: Math.round(body.s),
    clicks: body.c.map(([x, y]) => [Math.round(x), Math.round(y)] as [number, number]),
    attention: body.b.map((v) => Math.round(v * 10) / 10),
    // ad_id só quando é um id numérico de anúncio (mesma regra dos webhooks).
    adId: ad && /^\d{5,25}$/.test(ad) ? ad : null,
    checkout: body.k === 1 || (body.ck?.length ?? 0) > 0,
    checkoutClicks: (body.ck ?? []).map(
      ([i, label, target, pos]) =>
        (pos === undefined
          ? [Math.round(i), label, target]
          : [Math.round(i), label, target, Math.round(pos)]) as [number, string, string, number?],
    ),
  });
  return json({ ok: true }, 200, headers);
}
