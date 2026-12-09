import "server-only";

/**
 * O webhook de cobrança do Asaas traz só o id do cliente (`payment.customer`).
 * Nome, e-mail, telefone e estado vêm de GET /v3/customers/{id}, com a chave
 * de API salva na integração (cifrada). Só LEITURA — nada é escrito no Asaas.
 *
 * Falha (chave errada, timeout, cliente apagado) devolve null: a venda entra
 * mesmo assim, só sem os dados de contato.
 */
export type AsaasCustomer = {
  name: string | null;
  email: string | null;
  phone: string | null;
  mobilePhone: string | null;
  state: string | null;
  cityName: string | null;
};

function baseUrl(apiKey: string): string {
  // A chave diz o ambiente: `$aact_hmlg_…` = sandbox; o resto, produção.
  return apiKey.startsWith("$aact_hmlg_")
    ? "https://api-sandbox.asaas.com/v3"
    : "https://api.asaas.com/v3";
}

const str = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim() : null;

export async function fetchAsaasCustomer(
  apiKey: string,
  customerId: string,
): Promise<AsaasCustomer | null> {
  if (!/^cus_[A-Za-z0-9]+$/.test(customerId)) return null;
  try {
    const res = await fetch(`${baseUrl(apiKey)}/customers/${customerId}`, {
      headers: { access_token: apiKey, "User-Agent": "dashboard" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.warn(`[webhook/asaas] cliente ${customerId}: HTTP ${res.status}`);
      return null;
    }
    const d = (await res.json()) as Record<string, unknown>;
    return {
      name: str(d.name),
      email: str(d.email),
      phone: str(d.phone),
      mobilePhone: str(d.mobilePhone),
      state: str(d.state),
      cityName: str(d.cityName),
    };
  } catch (err) {
    console.warn("[webhook/asaas] falha ao buscar cliente:", err instanceof Error ? err.message : err);
    return null;
  }
}
