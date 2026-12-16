import { NextResponse } from "next/server";

import { getAccess } from "@/lib/access";
import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import { createDocument } from "@/lib/documents";
import { DOC_TYPES, DocFieldsSchema, MAX_DOC_BYTES, safeFileName, sniffDocType } from "@/lib/documents/model";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * POST /api/documentos (multipart): sobe um contrato/NF para a área ATIVA da
 * sessão. Só admin. Rota própria (e não server action) por causa do tamanho do
 * arquivo (até 20 MB). Só aceita requisição do próprio painel (Origin).
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) {
    return NextResponse.json({ error: "Origem não permitida." }, { status: 403 });
  }
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  if ((await getAccess())?.isAdmin !== true) {
    return NextResponse.json({ error: "Só a equipe admin envia documentos." }, { status: 403 });
  }
  const area = await getActiveArea();
  if (!area) return NextResponse.json({ error: "Nenhuma área ativa." }, { status: 404 });

  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > MAX_DOC_BYTES + 64 * 1024) {
    return NextResponse.json({ error: "Arquivo acima de 20 MB." }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Envio inválido." }, { status: 400 });
  }

  const parsed = DocFieldsSchema.safeParse({
    kind: form.get("kind") ?? "",
    title: form.get("title") ?? "",
    number: form.get("number") ?? "",
    doc_date: form.get("doc_date") ?? "",
    amount: form.get("amount") ?? "",
    notes: form.get("notes") ?? "",
  });
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Dados inválidos." }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "Escolha o arquivo." }, { status: 400 });
  }
  if (file.size > MAX_DOC_BYTES) return NextResponse.json({ error: "Arquivo acima de 20 MB." }, { status: 413 });

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffDocType(bytes.subarray(0, 512));
  if (!type) {
    return NextResponse.json({ error: "Formato não aceito. Envie PDF, XML (NF-e), PNG ou JPG." }, { status: 415 });
  }

  const fileName = safeFileName(file.name, type);
  let id: string;
  try {
    id = await createDocument({
      areaId: area.id,
      fields: parsed.data,
      fileName,
      contentType: DOC_TYPES[type].mime,
      bytes,
      uploadedBy: user.email ?? null,
    });
  } catch (e) {
    return NextResponse.json(
      { error: `Falha ao salvar: ${e instanceof Error ? e.message : String(e)}` },
      { status: 500 },
    );
  }

  await createAdminClient()
    .from("audit_log")
    .insert({
      area_id: area.id,
      actor_email: user.email ?? null,
      action: "documents.upload",
      target_type: "document",
      target_id: id,
      details: { kind: parsed.data.kind, title: parsed.data.title, file: fileName, bytes: bytes.byteLength },
    })
    .then(
      () => {},
      () => {},
    );

  return NextResponse.json({ ok: true, id });
}
