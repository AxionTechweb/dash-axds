/**
 * Leitura dos campos de um lead de formulário instantâneo da Meta.
 * Puro (sem server-only) para poder ser testado e usado no cliente.
 *
 * `field_data` vem como [{ name, values: [] }]. Os nomes padrão da Meta são
 * `full_name`, `email`, `phone_number`, `first_name`, `last_name`; perguntas
 * personalizadas usam o id que o formulário definiu — por isso a busca também
 * aceita variações em português ("nome", "telefone", "whatsapp").
 */

export type LeadField = { name: string; values: string[] };

export function parseFieldData(raw: unknown): LeadField[] {
  if (!Array.isArray(raw)) return [];
  const out: LeadField[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const name = (item as { name?: unknown }).name;
    const values = (item as { values?: unknown }).values;
    if (typeof name !== "string") continue;
    out.push({
      name,
      values: Array.isArray(values) ? values.map((v) => String(v)) : [],
    });
  }
  return out;
}

function first(fields: LeadField[], test: (name: string) => boolean): string | null {
  for (const f of fields) {
    if (test(f.name.toLowerCase())) {
      const value = f.values.find((v) => v.trim() !== "");
      if (value) return value.trim();
    }
  }
  return null;
}

export function leadEmail(fields: LeadField[]): string | null {
  const value = first(fields, (n) => n === "email" || n.includes("email") || n.includes("e-mail"));
  return value && value.includes("@") ? value.toLowerCase() : null;
}

export function leadPhone(fields: LeadField[]): string | null {
  return first(
    fields,
    (n) =>
      n === "phone_number" ||
      n.includes("phone") ||
      n.includes("telefone") ||
      n.includes("celular") ||
      n.includes("whatsapp"),
  );
}

export function leadName(fields: LeadField[]): string | null {
  const full = first(fields, (n) => n === "full_name" || n === "nome" || n === "nome_completo" || n === "name");
  if (full) return full;
  const firstName = first(fields, (n) => n === "first_name");
  const lastName = first(fields, (n) => n === "last_name");
  const joined = [firstName, lastName].filter(Boolean).join(" ");
  return joined || null;
}

/** Campos que já viram colunas próprias — o resto são as "respostas" do formulário. */
const STANDARD = new Set([
  "full_name",
  "first_name",
  "last_name",
  "email",
  "phone_number",
  "nome",
  "nome_completo",
  "telefone",
]);

/**
 * Respostas às perguntas do formulário. Ficam de fora os campos de contato e os
 * campos ocultos de rastreio (`utm_*`), que o formulário pode trazer junto.
 */
export function customAnswers(fields: LeadField[]): LeadField[] {
  return fields.filter((f) => {
    const name = f.name.toLowerCase();
    return !STANDARD.has(name) && !name.startsWith("utm_");
  });
}

/**
 * A Meta devolve pergunta e resposta "sluggificadas" (`mais_de_r$_20_mil`).
 * Só para exibir: troca `_` por espaço.
 */
export function prettyLeadText(value: string): string {
  return value.replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

/** Últimos 8 dígitos do telefone — mesma regra para casar lead e compra. */
export function phoneKey(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 8 ? digits.slice(-8) : null;
}
