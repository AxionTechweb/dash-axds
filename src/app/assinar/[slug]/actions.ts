"use server";

import { z } from "zod";

import { clientIp } from "@/lib/auth-guard";
import { planBySlug, startPayment, validCpfCnpj } from "@/lib/billing/service";
import { getDict } from "@/lib/i18n/server";
import { rateLimit } from "@/lib/rate-limit";

export type CheckoutState = { error?: string; url?: string };

function schema(t: Awaited<ReturnType<typeof getDict>>["t"]) {
  return z.object({
    slug: z.string().min(1).max(80),
    nome: z.string().trim().min(3, t.checkout.nameRequired).max(100),
    email: z.email(t.common.invalidEmail),
    cpfCnpj: z.string().refine(validCpfCnpj, t.checkout.documentInvalid),
    telefone: z
      .string()
      .transform((v) => v.replace(/\D/g, ""))
      .refine((v) => v.length >= 10 && v.length <= 13, t.checkout.phoneInvalid),
    forma: z.enum(["cartao", "pix"]),
    aceite: z.literal("on", { error: t.checkout.acceptRequired }),
  });
}

/**
 * Rastreio que veio no link do checkout → externalReference do Asaas
 * (`utm_content=<ad_id>&sck=<visitante>`). Só valores no formato esperado.
 */
function trackingRef(utmContent: string, sck: string): string | null {
  const parts: string[] = [];
  if (/^\d{5,25}$/.test(utmContent)) parts.push(`utm_content=${utmContent}`);
  if (/^[A-Za-z0-9_-]{4,40}$/.test(sck)) parts.push(`sck=${sck}`);
  return parts.length ? parts.join("&") : null;
}

/** Formulário público: cria a cobrança avulsa no Asaas e devolve o link de pagamento. */
export async function startCheckout(_prev: CheckoutState, formData: FormData): Promise<CheckoutState> {
  const { t } = await getDict();
  // Freio contra abuso: 5 tentativas por IP a cada 15 min.
  if (!(await rateLimit(`checkout:ip:${await clientIp()}`, 5, 15 * 60))) {
    return { error: t.checkout.tooMany };
  }

  const parsed = schema(t).safeParse({
    slug: formData.get("slug"),
    nome: formData.get("nome"),
    email: String(formData.get("email") ?? "").trim(),
    cpfCnpj: String(formData.get("cpfCnpj") ?? ""),
    telefone: String(formData.get("telefone") ?? ""),
    forma: formData.get("forma"),
    aceite: formData.get("aceite"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? t.checkout.checkData };

  const plan = await planBySlug(parsed.data.slug);
  if (!plan) return { error: t.checkout.unavailable };

  const ref = trackingRef(String(formData.get("utm_content") ?? ""), String(formData.get("sck") ?? ""));
  const r = await startPayment(
    plan,
    {
      nome: parsed.data.nome,
      email: parsed.data.email,
      cpfCnpj: parsed.data.cpfCnpj,
      telefone: parsed.data.telefone,
      forma: parsed.data.forma,
    },
    ref,
  );
  return r.url ? { url: r.url } : { error: r.error ?? t.checkout.failed };
}
