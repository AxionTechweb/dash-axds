import "server-only";

import OpenAI from "openai";

import { runTrackerTool, TRACKER_TOOLS } from "./tools";

/**
 * Uma rodada do Tracker: a conversa vem do navegador (nada é guardado no
 * servidor), a IA pode chamar as ferramentas de leitura da área e devolve o texto.
 */

export type ChatTurn = { role: "user" | "assistant"; content: string };

const MAX_TOOL_ROUNDS = 6;

function systemPrompt(areaName: string, currency: string, today: string) {
  return [
    `Você é o Tracker, o assistente de dados deste painel de tracking e atribuição de anúncios.`,
    `Área (cliente) desta conversa: "${areaName}". Hoje é ${today} (horário de Brasília). Moeda da área: ${currency}.`,
    `Responda em português do Brasil, direto e com números. Use as ferramentas para buscar os dados; nunca invente números.`,
    `Se a pergunta não diz o período, use os últimos 7 dias e diga qual período usou. "Hoje", "ontem", "este mês" são em Brasília.`,
    `Atribuição de venda a anúncio é por last click (ad_id). "Compras reportadas pela Meta" vêm do pixel e podem diferir das vendas do checkout: deixe claro qual número é qual.`,
    `Quando um dado não existe ou a ferramenta devolve erro, diga isso em vez de supor. Contatos chegam mascarados: não tente descobrir o dado completo.`,
    `Você só lê dados: não pausa campanhas, não muda orçamento nem envia nada.`,
    `Formate com listas curtas ou tabelas em Markdown quando ajudar.`,
  ].join("\n");
}

export async function runTrackerChat(input: {
  apiKey: string;
  model: string;
  areaId: string;
  areaName: string;
  currency: string;
  history: ChatTurn[];
}): Promise<{ reply: string }> {
  const client = new OpenAI({ apiKey: input.apiKey, timeout: 90_000, maxRetries: 1 });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt(input.areaName, input.currency, today) },
    ...input.history.map((m) => ({ role: m.role, content: m.content }) as OpenAI.Chat.Completions.ChatCompletionMessageParam),
  ];

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const completion = await client.chat.completions.create({
      model: input.model,
      messages,
      tools: TRACKER_TOOLS,
      tool_choice: round === MAX_TOOL_ROUNDS ? "none" : "auto",
    });
    const msg = completion.choices[0]?.message;
    if (!msg) return { reply: "Não recebi resposta da IA. Tente de novo." };

    const calls = (msg.tool_calls ?? []).filter((c) => c.type === "function");
    if (calls.length === 0) {
      return { reply: msg.content?.trim() || "Não consegui montar uma resposta. Tente reformular a pergunta." };
    }

    messages.push({ role: "assistant", content: msg.content ?? null, tool_calls: calls });
    const results = await Promise.all(
      calls.map(async (c) => ({
        id: c.id,
        content: await runTrackerTool({ areaId: input.areaId }, c.function.name, c.function.arguments),
      })),
    );
    for (const r of results) messages.push({ role: "tool", tool_call_id: r.id, content: r.content });
  }
  return { reply: "A pergunta precisou de consultas demais. Tente algo mais específico." };
}
