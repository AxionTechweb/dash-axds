import { NextResponse } from "next/server";

import { handleAsaasEvent, verifyWebhookToken } from "@/lib/billing/service";

export const dynamic = "force-dynamic";

/**
 * POST /api/billing/asaas — webhook do Asaas (assinaturas do painel).
 * Autentica pelo header nativo `asaas-access-token` (o token criado ao ligar a
 * conta; guardamos só o hash). Responde 200 mesmo para evento ignorado, senão o
 * Asaas pausa a fila (sendType SEQUENTIALLY).
 */
export async function POST(request: Request) {
  if (!(await verifyWebhookToken(request.headers.get("asaas-access-token")))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  try {
    const result = await handleAsaasEvent(body);
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    // Erro nosso (banco etc.): 500 faz o Asaas tentar de novo mais tarde.
    console.error("[billing] webhook:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}
