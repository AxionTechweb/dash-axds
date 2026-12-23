"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getAccess } from "@/lib/access";
import { connectAsaas, disconnectAsaas } from "@/lib/billing/service";
import { PLATFORM_IDS } from "@/lib/checkout/platforms";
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
  nome: z.string().trim().min(2, "Nome do produto.").max(60),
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
    return { error: /UNIQUE/.test(m) ? "Já existe um produto com esse endereço." : `Falha ao salvar: ${m}` };
  }
  await audit(access.email, p.id ? "billing.plan_update" : "billing.plan_create", { slug: p.slug, valor: p.valor });
  revalidatePath("/admin");
  return { ok: "Produto salvo." };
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

/* ---------------------------------------- acesso por venda de checkout */

const AccessRuleSchema = z.object({
  id: z.string().max(64).optional(),
  area_id: z.string().min(1, "Escolha a área que recebe o webhook.").max(64),
  plataforma: z.string().refine((v) => PLATFORM_IDS.includes(v), "Plataforma inválida."),
  produto: z.string().trim().min(2, "Nome (ou trecho do nome) do produto.").max(120),
  boas_vindas: z.string().trim().max(2000).optional(),
});

export async function saveAccessRule(_prev: BillingState, formData: FormData): Promise<BillingState> {
  const access = await requireAdmin();
  if (!access) return { error: "Só admin." };
  const parsed = AccessRuleSchema.safeParse({
    id: String(formData.get("id") ?? "") || undefined,
    area_id: String(formData.get("area_id") ?? ""),
    plataforma: String(formData.get("plataforma") ?? ""),
    produto: formData.get("produto"),
    boas_vindas: String(formData.get("boas_vindas") ?? "") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const r = parsed.data;
  const db = await getDb();
  const area = await db.prepare("SELECT id FROM areas WHERE id = ?").bind(r.area_id).first();
  if (!area) return { error: "Área não encontrada." };
  if (r.id) {
    await db
      .prepare(
        "UPDATE billing_access_rules SET area_id = ?, plataforma = ?, produto = ?, boas_vindas = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?",
      )
      .bind(r.area_id, r.plataforma, r.produto, r.boas_vindas ?? null, r.id)
      .run();
  } else {
    await db
      .prepare("INSERT INTO billing_access_rules (area_id, plataforma, produto, boas_vindas) VALUES (?, ?, ?, ?)")
      .bind(r.area_id, r.plataforma, r.produto, r.boas_vindas ?? null)
      .run();
  }
  await audit(access.email, r.id ? "billing.access_rule_update" : "billing.access_rule_create", {
    area_id: r.area_id,
    plataforma: r.plataforma,
    produto: r.produto,
  });
  revalidatePath("/admin");
  return { ok: "Regra salva." };
}

export async function toggleAccessRule(formData: FormData): Promise<void> {
  const access = await requireAdmin();
  if (!access) return;
  const id = String(formData.get("id") ?? "");
  const ativo = formData.get("ativo") === "1" ? 1 : 0;
  const db = await getDb();
  await db.prepare("UPDATE billing_access_rules SET ativo = ? WHERE id = ?").bind(ativo, id).run();
  await audit(access.email, "billing.access_rule_toggle", { id, ativo });
  revalidatePath("/admin");
}
