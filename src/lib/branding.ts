import "server-only";

import { cache } from "react";

import { getDb } from "@/lib/db/client";

/**
 * Branding é GLOBAL da instância (linha única na tabela `branding`).
 * Defaults NEUTROS — nenhum nome de marca fixo no repositório (white label).
 * Lido com acesso de servidor porque a tela de login (pré-autenticação) também precisa.
 *
 * `style`, `bg_left_url`, `bg_right_url` e `footer_text` vêm da migration 0015
 * e ficam fora do schema gerado: leitura em SQL direto.
 */
export type BrandingStyle = "deco" | null;

export type Branding = {
  product_name: string;
  logo_light_url: string | null;
  logo_dark_url: string | null;
  favicon_url: string | null;
  primary_color_override: string | null;
  /** Estilo visual: null = padrão; "deco" = molduras art déco e tipografia display. */
  style: BrandingStyle;
  /** Arte de fundo junto ao menu (só no estilo art déco). */
  bg_left_url: string | null;
  /** Arte de fundo no alto à direita (só no estilo art déco). */
  bg_right_url: string | null;
  /** Frase do rodapé do painel; vazio = sem rodapé. */
  footer_text: string | null;
};

export const DEFAULT_BRANDING: Branding = {
  product_name: "Axion",
  logo_light_url: "/brand/logo.png",
  logo_dark_url: "/brand/logo.png",
  favicon_url: "/brand/logo.png",
  primary_color_override: null,
  style: null,
  bg_left_url: null,
  bg_right_url: null,
  footer_text: null,
};

/** URL de imagem que pode entrar num `url("…")` do CSS sem escapar do texto. */
export function isSafeAssetUrl(v: string): boolean {
  return (/^https:\/\/[^\s"'\\()<>]+$/.test(v) || /^\/[^\s"'\\()<>]*$/.test(v)) && v.length <= 500;
}

type Row = Partial<Record<keyof Branding, string | null>>;

/** Lê o branding da instância. Nunca lança: cai nos defaults neutros. */
export const getBranding = cache(async (): Promise<Branding> => {
  try {
    const db = await getDb();
    let row: Row | null;
    try {
      row = (await db
        .prepare(
          `SELECT product_name, logo_light_url, logo_dark_url, favicon_url, primary_color_override,
                  style, bg_left_url, bg_right_url, footer_text
             FROM branding WHERE id = 1`,
        )
        .first()) as Row | null;
    } catch {
      // Migration 0015 ainda não aplicada: lê só as colunas originais.
      row = (await db
        .prepare(
          `SELECT product_name, logo_light_url, logo_dark_url, favicon_url, primary_color_override
             FROM branding WHERE id = 1`,
        )
        .first()) as Row | null;
    }
    if (!row) return DEFAULT_BRANDING;

    const asset = (v: string | null | undefined) => (v && isSafeAssetUrl(v) ? v : null);
    return {
      product_name: row.product_name || DEFAULT_BRANDING.product_name,
      logo_light_url: row.logo_light_url ?? null,
      logo_dark_url: row.logo_dark_url ?? null,
      favicon_url: row.favicon_url ?? null,
      primary_color_override: row.primary_color_override ?? null,
      style: row.style === "deco" ? "deco" : null,
      bg_left_url: asset(row.bg_left_url),
      bg_right_url: asset(row.bg_right_url),
      footer_text: row.footer_text?.trim() || null,
    };
  } catch {
    // Env ainda não configurado (ex.: build sem banco) — usa defaults.
    return DEFAULT_BRANDING;
  }
});
