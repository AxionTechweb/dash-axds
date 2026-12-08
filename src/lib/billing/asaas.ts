import "server-only";

/**
 * Cliente mínimo da API v3 do Asaas (mesmo contrato usado no SillageOS).
 * Header `access_token`; produção api.asaas.com, sandbox api-sandbox.asaas.com.
 * A chave diz o ambiente: `$aact_prod_…` = produção, `$aact_hmlg_…` = sandbox.
 */
export type AsaasAmbiente = "producao" | "sandbox";

export function ambienteDaChave(chave: string): AsaasAmbiente | null {
  if (chave.startsWith("$aact_prod_")) return "producao";
  if (chave.startsWith("$aact_hmlg_")) return "sandbox";
  return null;
}

const BASE: Record<AsaasAmbiente, string> = {
  producao: "https://api.asaas.com/v3",
  sandbox: "https://api-sandbox.asaas.com/v3",
};

export type AsaasResposta = {
  ok: boolean;
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  d: any;
};

export async function asaas(
  chave: string,
  caminho: string,
  metodo: "GET" | "POST" | "PUT" | "DELETE" = "GET",
  corpo?: unknown,
  tentativa = 1,
): Promise<AsaasResposta> {
  const amb = ambienteDaChave(chave);
  if (!amb) return { ok: false, status: 0, d: null };
  try {
    const r = await fetch(BASE[amb] + caminho, {
      method: metodo,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "PainelAxion/1.0",
        access_token: chave,
      },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(15_000),
    });
    const d = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, d };
  } catch {
    // Sem resposta (rede/timeout): uma segunda tentativa antes de desistir.
    if (tentativa < 2) return asaas(chave, caminho, metodo, corpo, tentativa + 1);
    return { ok: false, status: 0, d: null };
  }
}

/** Primeira mensagem de erro do Asaas (ou o texto padrão). */
export function erroAsaas(r: AsaasResposta, padrao = "O Asaas recusou."): string {
  const e = (r.d?.errors as { description?: string }[] | undefined)?.[0]?.description;
  return e ? String(e).slice(0, 200) : padrao;
}

/** Eventos que o webhook da assinatura precisa receber. */
export const WEBHOOK_EVENTS = [
  "PAYMENT_CONFIRMED",
  "PAYMENT_RECEIVED",
  "PAYMENT_OVERDUE",
  "PAYMENT_REFUNDED",
  "SUBSCRIPTION_DELETED",
  "SUBSCRIPTION_INACTIVATED",
] as const;
