import { NextResponse } from "next/server";

import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import { donoCsv, gestorCsv } from "@/lib/reports/csv";
import { getReport } from "@/lib/reports/report";

export const dynamic = "force-dynamic";

/**
 * GET /api/relatorios/export?view=gestor|dono&period=… — CSV do relatório.
 * Exige sessão; a área é SEMPRE a ativa da sessão (mesma regra da página),
 * nunca um id vindo da URL.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const area = await getActiveArea();
  if (!area) return NextResponse.json({ error: "no_area" }, { status: 404 });

  const url = new URL(request.url);
  const view = url.searchParams.get("view") === "dono" ? "dono" : "gestor";
  const report = await getReport(area.id, {
    period: url.searchParams.get("period") ?? undefined,
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
  });

  const body = "﻿" + (view === "dono" ? donoCsv(report) : gestorCsv(report));
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="relatorio-${view}-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
