"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { getDict } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";

export type ResetPasswordState = { error?: string };


/**
 * Grava a nova senha. Só funciona com a sessão de recuperação criada pelo
 * /auth/confirm (link do e-mail) — sem ela, updateUser falha porque não há
 * usuário autenticado nos cookies da requisição.
 */
export async function updatePassword(
  _prev: ResetPasswordState,
  formData: FormData,
): Promise<ResetPasswordState> {
  const { t } = await getDict();
  const ResetPasswordSchema = z
    .object({
      password: z.string().min(8, t.reset.min8),
      confirmPassword: z.string(),
    })
    .refine((data) => data.password === data.confirmPassword, {
      message: t.reset.mismatch,
      path: ["confirmPassword"],
    });
  const parsed = ResetPasswordSchema.safeParse({
    password: String(formData.get("password") ?? ""),
    confirmPassword: String(formData.get("confirmPassword") ?? ""),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? t.common.invalidData };
  }

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser({ allowRecovery: true });
  if (!user) {
    return {
      error: t.reset.linkInvalid,
    };
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    return { error: `${t.reset.failed} ${error.message}` };
  }

  await supabase.auth.signOut();
  redirect("/login?reset=ok");
}
