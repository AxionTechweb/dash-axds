import OpenAI from "openai";
import { z } from "zod";

import { getAccess } from "@/lib/access";
import { getActiveArea } from "@/lib/areas";
import { rateLimit } from "@/lib/rate-limit";
import { DEFAULT_SETTINGS, getSettings } from "@/lib/settings";
import { runTrackerChat } from "@/lib/tracker/chat";
import { getTrackerCredentials } from "@/lib/tracker/settings";

/**
 * POST /api/tracker/chat — uma pergunta ao Tracker (chat com IA).
 * Só do próprio painel (Origin), usuário logado, área ativa da sessão (a IA nunca
 * escolhe a área). A conversa vem do navegador e não é guardada aqui.
 */

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(4000) }))
    .min(1)
    .max(30)
    .refine((m) => m[m.length - 1].role === "user", "a última mensagem tem que ser a pergunta"),
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    if (!origin || !host || new URL(origin).host !== host) return json({ error: "Origem não permitida." }, 403);
  } catch {
    return json({ error: "Origem não permitida." }, 403);
  }

  const access = await getAccess();
  if (!access) return json({ error: "Faça login de novo." }, 401);
  const area = await getActiveArea();
  if (!area) return json({ error: "Nenhuma área ativa." }, 400);

  const creds = await getTrackerCredentials();
  if (!creds) return json({ error: "O Tracker ainda não foi ativado. Um admin precisa colocar a chave da OpenAI em Integrações." }, 503);

  let body: z.infer<typeof BodySchema>;
  try {
    const parsed = BodySchema.safeParse(await request.json());
    if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? "Pergunta inválida." }, 400);
    body = parsed.data;
  } catch {
    return json({ error: "Pergunta inválida." }, 400);
  }

  if (!(await rateLimit(`tracker:${access.userId}`, 40, 3600))) {
    return json({ error: "Limite de 40 perguntas por hora atingido. Tente mais tarde." }, 429);
  }

  const settings = await getSettings(area.id);
  try {
    const { reply } = await runTrackerChat({
      apiKey: creds.apiKey,
      model: creds.model,
      areaId: area.id,
      areaName: area.nome,
      currency: (settings?.currency as string) ?? DEFAULT_SETTINGS.currency,
      history: body.messages,
    });
    return json({ reply });
  } catch (err) {
    if (err instanceof OpenAI.AuthenticationError) return json({ error: "A chave da OpenAI foi recusada. Confira em Integrações." }, 502);
    if (err instanceof OpenAI.NotFoundError) return json({ error: `O modelo "${creds.model}" não existe ou a chave não tem acesso a ele.` }, 502);
    if (err instanceof OpenAI.RateLimitError) return json({ error: "A OpenAI recusou por limite de uso ou falta de créditos na conta." }, 502);
    if (err instanceof OpenAI.APIError) {
      // A mensagem da OpenAI diz o motivo (modelo sem suporte, parâmetro recusado…) e não traz segredo.
      const detail = (err.error as { message?: string } | undefined)?.message ?? err.message;
      console.error("[tracker] OpenAI", err.status, detail);
      return json({ error: `A OpenAI respondeu com erro (${err.status ?? "?"}): ${String(detail).slice(0, 300)}` }, 502);
    }
    console.error("[tracker] falha:", err instanceof Error ? err.message : err);
    return json({ error: "Não consegui falar com a OpenAI agora. Tente de novo." }, 502);
  }
}
