import "server-only";

import { cookies } from "next/headers";
import { cache } from "react";

import { getAccess } from "@/lib/access";
import { createClient } from "@/lib/supabase/server";

/**
 * Áreas (workspaces). O painel inteiro filtra pela área ativa, que fica num
 * cookie e é propagada ao servidor. Leitura via cliente autenticado (RLS).
 */
export type Area = {
  id: string;
  nome: string;
  revenue_goal: number;
  created_at: string;
};

export const AREA_COOKIE = "area_id";

/**
 * Áreas que o usuário logado pode ver (ordenadas por criação): admin vê todas,
 * cliente só as dele (`area_members`). Sem login, nenhuma.
 */
export const getAreas = cache(async (): Promise<Area[]> => {
  try {
    const access = await getAccess();
    if (!access) return [];
    if (!access.isAdmin && access.areaIds.length === 0) return [];

    const supabase = await createClient();
    let query = supabase
      .from("areas")
      .select("id, nome, revenue_goal, created_at");
    if (!access.isAdmin) query = query.in("id", access.areaIds);
    const { data, error } = await query.order("created_at", { ascending: true });

    if (error || !data) return [];
    return data as Area[];
  } catch {
    return [];
  }
});

/** Área ativa: cookie válido, senão a primeira área existente. */
export async function getActiveArea(): Promise<Area | null> {
  const areas = await getAreas();
  if (areas.length === 0) return null;

  const store = await cookies();
  const id = store.get(AREA_COOKIE)?.value;
  return areas.find((a) => a.id === id) ?? areas[0];
}
