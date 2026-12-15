"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { isAdmin } from "@/lib/access";
import { getCurrentUser } from "@/lib/auth";
import { isSafeAssetUrl } from "@/lib/branding";
import { getDb } from "@/lib/db/client";
import { createAdminClient } from "@/lib/supabase/admin";

export type BrandingState = { error?: string; ok?: string };

/**
 * Branding é GLOBAL da instância (linha única). É o que torna o template
 * white label: nome, logos, favicon e cor primária saem daqui, nunca do código.
 */
const optionalUrl = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .refine(
    (v) => v === null || /^https?:\/\/.+/.test(v) || v.startsWith("/"),
    "Use uma URL http(s) ou um caminho começando com /.",
  );

/** Arte de fundo: entra num url("…") do CSS, então o formato é mais estrito. */
const optionalAsset = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .refine(
    (v) => v === null || isSafeAssetUrl(v),
    "Arte de fundo: use https://… ou um caminho começando com /, sem espaços, aspas ou parênteses.",
  );

const BrandingSchema = z.object({
  product_name: z
    .string()
    .trim()
    .min(1, "Informe o nome do produto.")
    .max(60, "Nome muito longo."),
  logo_light_url: optionalUrl,
  logo_dark_url: optionalUrl,
  favicon_url: optionalUrl,
  primary_color_override: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .refine(
      (v) => v === null || /^\d{1,3}\s+\d{1,3}%\s+\d{1,3}%$/.test(v),
      'Use o formato HSL sem a função, ex.: "142 76% 58%".',
    ),
  style: z
    .string()
    .transform((v) => (v === "deco" ? "deco" : null))
    .nullable(),
  bg_left_url: optionalAsset,
  bg_right_url: optionalAsset,
  footer_text: z
    .string()
    .trim()
    .max(200, "Frase do rodapé muito longa (até 200 caracteres).")
    .transform((v) => (v === "" ? null : v))
    .nullable(),
});

export async function saveBranding(
  _prev: BrandingState,
  formData: FormData,
): Promise<BrandingState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Não autenticado." };
  if (!(await isAdmin())) return { error: "Só a equipe admin muda a marca." };

  const parsed = BrandingSchema.safeParse({
    product_name: formData.get("product_name"),
    logo_light_url: formData.get("logo_light_url") ?? "",
    logo_dark_url: formData.get("logo_dark_url") ?? "",
    favicon_url: formData.get("favicon_url") ?? "",
    primary_color_override: formData.get("primary_color_override") ?? "",
    style: formData.get("style") ?? "",
    bg_left_url: formData.get("bg_left_url") ?? "",
    bg_right_url: formData.get("bg_right_url") ?? "",
    footer_text: formData.get("footer_text") ?? "",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }

  // UPSERT: a instância pode ainda não ter a linha única (id = 1).
  const b = parsed.data;
  try {
    const db = await getDb();
    await db
      .prepare(
        `INSERT INTO branding (id, product_name, logo_light_url, logo_dark_url, favicon_url,
                               primary_color_override, style, bg_left_url, bg_right_url, footer_text)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           product_name = excluded.product_name,
           logo_light_url = excluded.logo_light_url,
           logo_dark_url = excluded.logo_dark_url,
           favicon_url = excluded.favicon_url,
           primary_color_override = excluded.primary_color_override,
           style = excluded.style,
           bg_left_url = excluded.bg_left_url,
           bg_right_url = excluded.bg_right_url,
           footer_text = excluded.footer_text,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
      )
      .bind(
        b.product_name,
        b.logo_light_url,
        b.logo_dark_url,
        b.favicon_url,
        b.primary_color_override,
        b.style,
        b.bg_left_url,
        b.bg_right_url,
        b.footer_text,
      )
      .run();
  } catch (e) {
    return { error: `Falha ao salvar: ${e instanceof Error ? e.message : String(e)}` };
  }

  const admin = createAdminClient();
  await admin.from("audit_log").insert({
    actor_email: user.email ?? null,
    action: "config.branding",
    target_type: "branding",
    details: { product_name: b.product_name, style: b.style ?? "padrao" },
  });

  // O branding aparece no layout inteiro (título, sidebar, login).
  revalidatePath("/", "layout");
  return { ok: "Branding atualizado." };
}
