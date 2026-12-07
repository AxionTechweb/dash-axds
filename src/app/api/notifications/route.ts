import { NextResponse } from "next/server";

import { getAccess } from "@/lib/access";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Últimos avisos do sino do painel (template aprovado etc.). Exige sessão. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // Cliente só vê os avisos das áreas dele; admin vê todos.
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!access.isAdmin && access.areaIds.length === 0) {
    return NextResponse.json({ items: [] }, { headers: { "Cache-Control": "no-store" } });
  }

  const supabase = await createClient();
  let query = supabase
    .from("audit_log")
    .select("id, created_at, details")
    .eq("action", "notify.inapp");
  if (!access.isAdmin) query = query.in("area_id", access.areaIds);
  const { data } = await query
    .order("created_at", { ascending: false })
    .limit(15);

  return NextResponse.json(
    {
      items: (data ?? []).map((row) => {
        const d = (row.details ?? {}) as { title?: string; body?: string; url?: string };
        return {
          id: row.id as string,
          createdAt: row.created_at as string,
          title: d.title ?? "",
          body: d.body ?? "",
          url: d.url ?? "/dashboard",
        };
      }),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
