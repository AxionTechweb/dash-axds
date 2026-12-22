import { NextResponse } from "next/server";

import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import { resolvePagePeriod } from "@/lib/dashboard-filters";
import {
  auditSalesCsv,
  exportLeadsCsv,
  exportPurchasesCsv,
  leadTemplateCsv,
  purchaseTemplateCsv,
} from "@/lib/sales-io";

export const dynamic = "force-dynamic";

/**
 * GET /api/vendas/export?tab=compras|leads&period=…&status=…&plataforma=…&q=…&comprou=…
 * CSV da aba Vendas com os MESMOS filtros da tela (sem o limite de linhas da tabela).
 * `&modelo=1` devolve só o modelo para importação. Exige sessão; a área é sempre
 * a ativa da sessão, nunca um id vindo da URL.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const area = await getActiveArea();
  if (!area) return NextResponse.json({ error: "no_area" }, { status: 404 });

  const url = new URL(request.url);
  const p = Object.fromEntries(url.searchParams.entries()) as Record<string, string | undefined>;
  const tab = p.tab === "leads" ? "leads" : "compras";
  const day = new Date().toISOString().slice(0, 10);

  let csv: string;
  let filename: string;
  if (p.modelo) {
    csv = tab === "leads" ? leadTemplateCsv() : purchaseTemplateCsv();
    filename = `modelo-${tab}.csv`;
  } else {
    const { from, to } = await resolvePagePeriod(area.id, p);
    const out =
      tab === "leads"
        ? await exportLeadsCsv(area.id, {
            from,
            to,
            q: p.q || undefined,
            converted: p.comprou === "sim" ? "yes" : p.comprou === "nao" ? "no" : undefined,
          })
        : await exportPurchasesCsv(area.id, {
            from,
            to,
            status: p.status || undefined,
            plataforma: p.plataforma || undefined,
            q: p.q || undefined,
          });
    csv = out.csv;
    filename = `${tab}-${day}.csv`;
    await auditSalesCsv(area.id, user.email ?? null, "sales.csv_export", {
      tab,
      rows: out.count,
      from: from.toISOString(),
      to: to.toISOString(),
    });
  }

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
