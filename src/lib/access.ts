import "server-only";

import { cache } from "react";

import { getCurrentUser } from "@/lib/auth";
import { blockedAreaIds } from "@/lib/billing/service";
import { getDb } from "@/lib/db/client";

/**
 * Quem pode ver o quê (migration 0005).
 *   admin   → equipe Axion: todas as áreas, Admin, marca, criar/apagar áreas.
 *   cliente → só as áreas ligadas a ele em `area_members`.
 * Qualquer role diferente de 'admin' conta como cliente (falha fechada).
 */
export type Access = {
  userId: string;
  email: string;
  isAdmin: boolean;
  /** Áreas do cliente. Para admin fica vazio (admin vê tudo). */
  areaIds: string[];
};

export const getAccess = cache(async (): Promise<Access | null> => {
  const user = await getCurrentUser();
  if (!user) return null;
  const db = await getDb();
  const row = (await db
    .prepare("SELECT role FROM auth_users WHERE id = ?")
    .bind(user.id)
    .first()) as { role: string | null } | null;
  const isAdmin = row?.role === "admin";
  let areaIds: string[] = [];
  if (!isAdmin) {
    const r = await db
      .prepare("SELECT area_id FROM area_members WHERE user_id = ?")
      .bind(user.id)
      .all();
    areaIds = ((r.results ?? []) as { area_id: string }[]).map((x) => x.area_id);
    // Assinatura cancelada ou atrasada além da carência: a área some pro cliente.
    const blocked = await blockedAreaIds(areaIds);
    areaIds = areaIds.filter((id) => !blocked.has(id));
  }
  return { userId: user.id, email: user.email ?? "", isAdmin, areaIds };
});

export function canAccessArea(access: Access | null, areaId: string | null | undefined): boolean {
  if (!access || !areaId) return false;
  return access.isAdmin || access.areaIds.includes(areaId);
}

/** `true` só para admin logado. */
export async function isAdmin(): Promise<boolean> {
  return (await getAccess())?.isAdmin === true;
}
