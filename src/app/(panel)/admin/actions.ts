"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getAccess } from "@/lib/access";
import { getDb } from "@/lib/db/client";
import { createAdminClient } from "@/lib/supabase/admin";

export type AdminState = { error?: string; ok?: string };

/**
 * Gestão de usuários do painel (só admin). O cadastro público continua
 * DESLIGADO: usuário novo entra por convite daqui ou pelo checkout (assinatura).
 *   sem área  → admin (equipe Axion, vê tudo)
 *   com área  → cliente (só aquela área)
 */
const InviteSchema = z.object({
  email: z.email("E-mail inválido."),
  areaId: z.string().max(64).optional(),
});

async function requireAdmin() {
  const access = await getAccess();
  if (!access) return { error: "Não autenticado." as const };
  if (!access.isAdmin) return { error: "Só admin." as const };
  return { access };
}

export async function inviteUser(
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const ctx = await requireAdmin();
  if ("error" in ctx) return { error: ctx.error };

  const parsed = InviteSchema.safeParse({
    email: formData.get("email"),
    areaId: String(formData.get("areaId") ?? "") || undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "E-mail inválido." };
  }
  const { email, areaId } = parsed.data;

  const db = await getDb();
  if (areaId) {
    const area = await db.prepare("SELECT id FROM areas WHERE id = ?").bind(areaId).first();
    if (!area) return { error: "Área não encontrada." };
  }

  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.inviteUserByEmail(email);
  if (error || !data.user) {
    return { error: `Falha ao convidar: ${error?.message ?? "sem usuário"}` };
  }

  const userId = String(data.user.id);
  const current = (await db
    .prepare("SELECT role FROM auth_users WHERE id = ?")
    .bind(userId)
    .first()) as { role: string | null } | null;
  if (areaId) {
    // Nunca rebaixa um admin existente para cliente.
    if (current?.role !== "admin") {
      await db.prepare("UPDATE auth_users SET role = 'cliente' WHERE id = ?").bind(userId).run();
    }
    await db
      .prepare("INSERT INTO area_members (user_id, area_id) VALUES (?, ?) ON CONFLICT DO NOTHING")
      .bind(userId, areaId)
      .run();
  } else {
    await db.prepare("UPDATE auth_users SET role = 'admin' WHERE id = ?").bind(userId).run();
  }

  await admin.from("audit_log").insert({
    actor_email: ctx.access.email || null,
    action: "user.invite",
    target_type: "user",
    target_id: email,
    details: { role: areaId ? "cliente" : "admin", area_id: areaId ?? null },
  });

  revalidatePath("/admin");
  return { ok: `Convite enviado para ${email}.` };
}

export async function removeUser(
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const ctx = await requireAdmin();
  if ("error" in ctx) return { error: ctx.error };

  const targetId = String(formData.get("userId") ?? "");
  if (!targetId) return { error: "Usuário não informado." };

  // Impede remover a própria conta (evita ficar sem acesso ao painel).
  if (targetId === ctx.access.userId) {
    return { error: "Você não pode remover a própria conta." };
  }

  const admin = createAdminClient();
  const { error } = await admin.auth.admin.deleteUser(targetId);
  if (error) return { error: `Falha ao remover: ${error.message}` };

  await admin.from("audit_log").insert({
    actor_email: ctx.access.email || null,
    action: "user.delete",
    target_type: "user",
    target_id: targetId,
    details: {},
  });

  revalidatePath("/admin");
  return { ok: "Usuário removido." };
}
