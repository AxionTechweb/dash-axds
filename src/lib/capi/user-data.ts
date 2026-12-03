import { createHash } from "node:crypto";

/**
 * user_data da API de Conversões (portado do track-natads).
 *
 * A Meta compara hash com hash: o mesmo e-mail com uma maiúscula a mais vira
 * outro SHA-256 e não casa. Cada campo passa pela normalização da
 * documentação antes do hash. IP, user agent, fbp e fbc vão em claro.
 * Cidade não vai (decisão do produto original).
 */

export interface UserDataInput {
  email?: string | null;
  phone?: string | null;
  fullName?: string | null;
  state?: string | null;
  country?: string | null;
  externalId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  fbp?: string | null;
  fbc?: string | null;
}

export type MetaUserData = Record<string, string | string[]>;

export function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function stripAccents(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

export function normalizeEmail(value: string | null | undefined): string | null {
  const v = value?.trim().toLowerCase();
  return v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
}

/** Só dígitos, com o código do país (telefone BR costuma chegar sem o 55). */
export function normalizePhone(value: string | null | undefined, country = "br"): string | null {
  let digits = (value ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (!digits) return null;
  if (country === "br" && (digits.length === 10 || digits.length === 11)) digits = `55${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

export function splitName(value: string | null | undefined): { fn: string | null; ln: string | null } {
  const parts = (value ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\s'-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return { fn: null, ln: null };
  return { fn: parts[0], ln: parts.length > 1 ? parts[parts.length - 1] : null };
}

/** Estado: a sigla minúscula ("SP" → "sp"). Nome por extenso não casa. */
export function normalizeState(value: string | null | undefined): string | null {
  const v = stripAccents(value ?? "").toLowerCase().replace(/[^a-z]/g, "");
  return v.length === 2 ? v : null;
}

export function normalizeCountry(value: string | null | undefined): string | null {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "bra" || v === "brasil" || v === "brazil") return "br";
  return /^[a-z]{2}$/.test(v) ? v : null;
}

export function buildUserData(input: UserDataInput): MetaUserData {
  const country = normalizeCountry(input.country);
  const { fn, ln } = splitName(input.fullName);
  const hashed: [string, string | null][] = [
    ["em", normalizeEmail(input.email)],
    ["ph", normalizePhone(input.phone, country ?? "br")],
    ["fn", fn],
    ["ln", ln],
    ["st", normalizeState(input.state)],
    ["country", country],
    // O id do visitante (SRC) é o mesmo nos três eventos: a Meta liga
    // PageView, InitiateCheckout e Purchase à mesma pessoa.
    ["external_id", input.externalId || null],
  ];

  const out: MetaUserData = {};
  for (const [key, value] of hashed) if (value) out[key] = [sha256(value)];
  if (input.ip) out.client_ip_address = input.ip;
  if (input.userAgent) out.client_user_agent = input.userAgent;
  if (input.fbp) out.fbp = input.fbp;
  if (input.fbc) out.fbc = input.fbc;
  return out;
}
