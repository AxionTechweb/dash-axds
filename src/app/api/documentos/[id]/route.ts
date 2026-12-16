import { NextResponse } from "next/server";

import { getAccess } from "@/lib/access";
import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import { getDocument, readDocumentFile } from "@/lib/documents";

export const dynamic = "force-dynamic";

/**
 * GET /api/documentos/<id>: baixa o arquivo. Só admin e só da área ATIVA.
 * Sempre como anexo (nunca abre dentro do painel) e com nosniff, para um XML
 * ou imagem não ser interpretado como página.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if ((await getAccess())?.isAdmin !== true) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const area = await getActiveArea();
  if (!area) return NextResponse.json({ error: "no_area" }, { status: 404 });

  const { id } = await params;
  if (!/^[a-f0-9]{8,32}$/.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const doc = await getDocument(area.id, id);
  if (!doc) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const obj = await readDocumentFile(doc.r2_key);
  if (!obj) return NextResponse.json({ error: "file_missing" }, { status: 404 });

  const ascii = doc.file_name.replace(/[^\x20-\x7e]/g, "_");
  return new Response(obj.body, {
    headers: {
      "Content-Type": doc.content_type,
      "Content-Length": String(obj.size),
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(doc.file_name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
