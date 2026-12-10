"use server";

import { revalidatePath } from "next/cache";

import { getAccess } from "@/lib/access";
import { encryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { createAdminClient } from "@/lib/supabase/admin";

export type UsageSettingsState = { ok?: string; error?: string };

/**
 * Salva a conta da Cloudflare, o token de Analytics (cifrado) e o plano.
 * Só admin. Token em branco mantém o atual; "remover" apaga o token.
 */
export async function saveUsageSettings(_prev: UsageSettingsState, formData: FormData): Promise<UsageSettingsState> {
  const access = await getAccess();
  if (!access?.isAdmin) return { error: "Só admin." };

  const accountId = String(formData.get("account_id") ?? "").trim().toLowerCase();
  const token = String(formData.get("api_token") ?? "").trim();
  const plan = formData.get("plan") === "paid" ? "paid" : "free";
  const removeToken = formData.get("remove_token") === "1";

  if (accountId && !/^[a-f0-9]{32}$/.test(accountId)) {
    return { error: "Account ID inválido: são 32 caracteres (0-9, a-f), no painel da Cloudflare › Workers & Pages." };
  }
  if (token && (token.length < 20 || token.length > 200 || /\s/.test(token))) {
    return { error: "Token inválido." };
  }

  const db = await getDb();
  try {
    const cipher = token ? await encryptSecret(token) : null;
    await db
      .prepare(
        `INSERT INTO cloudflare_usage_settings (id, account_id, api_token, plan) VALUES (1, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           account_id = excluded.account_id,
           api_token = CASE WHEN ? THEN NULL ELSE coalesce(excluded.api_token, cloudflare_usage_settings.api_token) END,
           plan = excluded.plan,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
      )
      .bind(accountId || null, cipher, plan, removeToken ? 1 : 0)
      .run();
  } catch {
    return { error: "Não foi possível salvar. A migration 0010_usage_limits foi aplicada?" };
  }

  try {
    await createAdminClient().from("audit_log").insert({
      actor_email: access.email || null,
      action: "usage.settings",
      target_type: "cloudflare",
      target_id: accountId || null,
      details: { plan, token: removeToken ? "removido" : token ? "trocado" : "mantido" },
    });
  } catch {
    // auditoria nunca derruba a gravação
  }
  revalidatePath("/uso");
  return { ok: "Salvo." };
}
