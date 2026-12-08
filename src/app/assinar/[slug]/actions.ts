"use server";

import { z } from "zod";

import { clientIp } from "@/lib/auth-guard";
import { planBySlug, startSubscription, validCpfCnpj } from "@/lib/billing/service";
import { rateLimit } from "@/lib/rate-limit";

export type CheckoutState = { error?: string; url?: string };

const Schema = z.object({
  slug: z.string().min(1).max(80),
  nome: z.string().trim().min(3, "Informe seu nome completo.").max(100),
  empresa: z.string().trim().max(100).optional(),
  email: z.email("E-mail inválido."),
  cpfCnpj: z.string().refine(validCpfCnpj, "CPF ou CNPJ inválido."),
  telefone: z
    .string()
    .transform((v) => v.replace(/\D/g, ""))
    .refine((v) => v.length >= 10 && v.length <= 13, "Telefone com DDD."),
  forma: z.enum(["cartao", "pix_boleto"]),
  aceite: z.literal("on", { error: "Aceite os termos para continuar." }),
});

/** Formulário público: cria a assinatura no Asaas e devolve o link da 1ª fatura. */
export async function startCheckout(_prev: CheckoutState, formData: FormData): Promise<CheckoutState> {
  // Freio contra abuso: 5 tentativas por IP a cada 15 min.
  if (!(await rateLimit(`checkout:ip:${await clientIp()}`, 5, 15 * 60))) {
    return { error: "Muitas tentativas. Espere alguns minutos e tente de novo." };
  }

  const parsed = Schema.safeParse({
    slug: formData.get("slug"),
    nome: formData.get("nome"),
    empresa: String(formData.get("empresa") ?? "") || undefined,
    email: String(formData.get("email") ?? "").trim(),
    cpfCnpj: String(formData.get("cpfCnpj") ?? ""),
    telefone: String(formData.get("telefone") ?? ""),
    forma: formData.get("forma"),
    aceite: formData.get("aceite"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os dados." };

  const plan = await planBySlug(parsed.data.slug);
  if (!plan) return { error: "Plano indisponível." };

  const r = await startSubscription(plan, {
    nome: parsed.data.nome,
    empresa: parsed.data.empresa ?? null,
    email: parsed.data.email,
    cpfCnpj: parsed.data.cpfCnpj,
    telefone: parsed.data.telefone,
    forma: parsed.data.forma,
  });
  return r.url ? { url: r.url } : { error: r.error ?? "Não deu certo. Tente de novo." };
}
