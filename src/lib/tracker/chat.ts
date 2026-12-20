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

  // Responses API: a API atual da OpenAI, que aceita todos os modelos (alguns novos não
  // respondem pela Chat Completions). store: false — nada fica guardado na OpenAI.
  const conversation: OpenAI.Responses.ResponseInputItem[] = input.history.map((m) => ({ role: m.role, content: m.content }));

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const response = await client.responses.create({
      model: input.model,
      instructions: systemPrompt(input.areaName, input.currency, today),
      input: conversation,
      tools: TRACKER_TOOLS,
      tool_choice: round === MAX_TOOL_ROUNDS ? "none" : "auto",
      store: false,
    });

    const calls = response.output.filter((o): o is OpenAI.Responses.ResponseFunctionToolCall => o.type === "function_call");
    if (calls.length === 0) {
      return { reply: response.output_text?.trim() || "Não consegui montar uma resposta. Tente reformular a pergunta." };
    }

    const results = await Promise.all(
      calls.map(async (c) => ({
        callId: c.call_id,
        output: await runTrackerTool({ areaId: input.areaId }, c.name, c.arguments),
      })),
    );
    for (const c of calls) conversation.push({ type: "function_call", call_id: c.call_id, name: c.name, arguments: c.arguments });
    for (const r of results) conversation.push({ type: "function_call_output", call_id: r.callId, output: r.output });
  }
  return { reply: "A pergunta precisou de consultas demais. Tente algo mais específico." };
}
