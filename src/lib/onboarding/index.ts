import "server-only";

import { getCapiSettings } from "@/lib/capi";
import { getDb } from "@/lib/db/client";

import { parseJson, type Answers, type Facts, type Manual } from "./model";

export type Progress = {
  answers: Answers | null;
  manual: Manual;
  dismissedAt: string | null;
  completedAt: string | null;
  exists: boolean;
};

export async function getProgress(areaId: string): Promise<Progress> {
  const db = await getDb();
  const row = (await db
    .prepare("SELECT answers, manual, dismissed_at, completed_at FROM onboarding_progress WHERE area_id = ?")
    .bind(areaId)
    .first()) as { answers: string | null; manual: string | null; dismissed_at: string | null; completed_at: string | null } | null;
  return {
    answers: row ? parseJson<Answers | null>(row.answers, null) : null,
    manual: parseJson<Manual>(row?.manual, {}),
    dismissedAt: row?.dismissed_at ?? null,
    completedAt: row?.completed_at ?? null,
    exists: Boolean(row),
  };
}

/** O que dá para conferir sozinho no banco. Consultas pequenas (LIMIT 1 / índices por área). */
export async function getOnboardingFacts(areaId: string): Promise<Facts> {
  const db = await getDb();
  const one = <T>(sql: string) => db.prepare(sql).bind(areaId).first() as Promise<T | null>;
  const [meta, checkouts, sale, visit, adSale, adVisit, capi] = await Promise.all([
    one<{ n: number }>("SELECT count(*) AS n FROM meta_ad_accounts WHERE area_id = ? AND ads_token IS NOT NULL"),
    db
      .prepare("SELECT plataforma FROM checkout_integrations WHERE area_id = ? AND secret IS NOT NULL AND enabled = 1")
      .bind(areaId)
      .all(),
    one<{ created_at: string }>("SELECT created_at FROM purchases WHERE area_id = ? ORDER BY created_at LIMIT 1"),
    one<{ created_at: string }>(
      "SELECT created_at FROM events_log WHERE area_id = ? AND event_name = 'page_view' ORDER BY created_at LIMIT 1",
    ),
    one<{ x: number }>("SELECT 1 AS x FROM purchases WHERE area_id = ? AND ad_id IS NOT NULL LIMIT 1"),
    one<{ x: number }>("SELECT 1 AS x FROM visitors WHERE area_id = ? AND utm_content GLOB '[0-9][0-9][0-9][0-9][0-9]*' LIMIT 1"),
    getCapiSettings(areaId),
  ]);
  return {
    metaAccounts: meta?.n ?? 0,
    checkouts: ((checkouts.results ?? []) as { plataforma: string }[]).map((r) => r.plataforma),
    firstSaleAt: sale?.created_at ?? null,
    firstVisitAt: visit?.created_at ?? null,
    adTracked: Boolean(adSale || adVisit),
    capiOn: capi.enabled,
    pixelId: capi.pixelId,
  };
}

/**
 * Área nova (sem Meta e sem checkout) cai na jornada ao entrar no Dashboard, até
 * concluir ou pular. Áreas que já funcionam nunca são redirecionadas.
 */
export async function shouldStartOnboarding(areaId: string): Promise<boolean> {
  const p = await getProgress(areaId);
  if (p.dismissedAt || p.completedAt) return false;
  const db = await getDb();
  const [meta, checkout] = await Promise.all([
    db.prepare("SELECT 1 AS x FROM meta_ad_accounts WHERE area_id = ? LIMIT 1").bind(areaId).first(),
    db.prepare("SELECT 1 AS x FROM checkout_integrations WHERE area_id = ? AND secret IS NOT NULL LIMIT 1").bind(areaId).first(),
  ]);
  return !meta && !checkout;
}

/** Jornada começada e não terminada: o Dashboard mostra o convite para continuar. */
export async function onboardingInProgress(areaId: string): Promise<boolean> {
  const p = await getProgress(areaId);
  return p.exists && !p.dismissedAt && !p.completedAt;
}
