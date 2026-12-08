"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getAccess } from "@/lib/access";
import { connectAsaas, disconnectAsaas } from "@/lib/billing/service";
import { getDb } from "@/lib/db/client";
import { createAdminClient } from "@/lib/supabase/admin";

export type BillingState = { error?: string; ok?: string };

async function requireAdmin() {
  const access = await getAccess();
  if (!access?.isAdmin) return null;
  return access;
}

async function audit(email: string, action: string, details: Record<string, unknown>) {
  try {
    await createAdminClient().from("audit_log").insert({
      actor_email: email || null,
      action,
      target_type: "billing",
      details,
    });
  } catch {
    /* auditoria não derruba a operação */
  }
}

export async function saveAsaasKey(_prev: BillingState, formData: FormData): Promise<BillingState> {
  const access = await requireAdmin();
  if (!access) return { error: "Só admin." };
  const chave = String(formData.get("chave") ?? "").trim();
  if (!chave) return { error: "Cole a chave da API do Asaas." };
  const r = await connectAsaas(chave, access.email || null);
  if (r.ok) await audit(access.email, "billing.connect", {});
  revalidatePath("/admin");
  return r;
}

export async function removeAsaasKey(_prev: BillingState): Promise<BillingState> {
  const access = await requireAdmin();
  if (!access) return { error: "Só admin." };
  await disconnectAsaas();
  await audit(access.email, "billing.disconnect", {});
  revalidatePath("/admin");
  return { ok: "Asaas desligado." };
}

const PlanSchema = z.object({
  id: z.string().max(64).optional(),
  nome: z.string().trim().min(2, "Nome do plano.").max(60),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{2,40}$/, "Endereço: só letras minúsculas, números e hífen."),
  valor: z
    .string()
    .transform((v) => Number(v.replace(/\./g, "").replace(",", ".")))
    .refine((v) => Number.isFinite(v) && v >= 5 && v <= 100_000, "Valor entre R$ 5 e R$ 100.000."),
  descricao: z.string().trim().max(600).optional(),
});

export async function savePlan(_prev: BillingState, formData: FormData): Promise<BillingState> {
  const access = await requireAdmin();
  if (!access) return { error: "Só admin." };
  const parsed = PlanSchema.safeParse({
    id: String(formData.get("id") ?? "") || undefined,
    nome: formData.get("nome"),
    slug: formData.get("slug"),
    valor: String(formData.get("valor") ?? ""),
    descricao: String(formData.get("descricao") ?? "") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const p = parsed.data;
  const db = await getDb();
  try {
    if (p.id) {
      await db
        .prepare("UPDATE billing_plans SET nome = ?, slug = ?, valor = ?, descricao = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
        .bind(p.nome, p.slug, p.valor, p.descricao ?? null, p.id)
        .run();
    } else {
      await db
        .prepare("INSERT INTO billing_plans (nome, slug, valor, descricao) VALUES (?, ?, ?, ?)")
        .bind(p.nome, p.slug, p.valor, p.descricao ?? null)
        .run();
    }
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    return { error: /UNIQUE/.test(m) ? "Já existe um plano com esse endereço." : `Falha ao salvar: ${m}` };
  }
  await audit(access.email, p.id ? "billing.plan_update" : "billing.plan_create", { slug: p.slug, valor: p.valor });
  revalidatePath("/admin");
  return { ok: "Plano salvo. Assinaturas antigas seguem com o valor de quando assinaram." };
}

export async function togglePlan(formData: FormData): Promise<void> {
  const access = await requireAdmin();
  if (!access) return;
  const id = String(formData.get("id") ?? "");
  const ativo = formData.get("ativo") === "1" ? 1 : 0;
  const db = await getDb();
  await db.prepare("UPDATE billing_plans SET ativo = ? WHERE id = ?").bind(ativo, id).run();
  await audit(access.email, "billing.plan_toggle", { id, ativo });
  revalidatePath("/admin");
}
