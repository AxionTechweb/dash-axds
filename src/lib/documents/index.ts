import "server-only";

import { getCloudflareContext } from "@opennextjs/cloudflare";

import { getDb } from "@/lib/db/client";

import type { AreaDocument, DocFields, DocKind } from "./model";

/** O mínimo do R2 que usamos (binding `DOCS` no wrangler.jsonc). */
type R2Like = {
  put(key: string, value: ArrayBuffer | Uint8Array, opts?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream; size: number } | null>;
  delete(key: string): Promise<void>;
};

async function bucket(): Promise<R2Like> {
  let env: Record<string, unknown>;
  try {
    env = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {
    env = (await getCloudflareContext({ async: true })).env as unknown as Record<string, unknown>;
  }
  const b = env.DOCS as R2Like | undefined;
  if (!b) throw new Error("Armazenamento de arquivos (R2, binding DOCS) não configurado.");
  return b;
}

const COLS =
  "id, area_id, kind, title, number, doc_date, amount, notes, file_name, content_type, size_bytes, uploaded_by, created_at";

/** Documentos da área, mais recentes primeiro (data do documento, senão a de envio). */
export async function listDocuments(areaId: string, kind?: DocKind): Promise<AreaDocument[]> {
  const db = await getDb();
  const where = kind ? "area_id = ? AND kind = ?" : "area_id = ?";
  const { results } = await db
    .prepare(
      `SELECT ${COLS} FROM area_documents WHERE ${where}
        ORDER BY coalesce(doc_date, substr(created_at, 1, 10)) DESC, created_at DESC LIMIT 2000`,
    )
    .bind(...(kind ? [areaId, kind] : [areaId]))
    .all();
  return (results ?? []) as AreaDocument[];
}

export async function getDocument(areaId: string, id: string): Promise<(AreaDocument & { r2_key: string }) | null> {
  const db = await getDb();
  return ((await db
    .prepare(`SELECT ${COLS}, r2_key FROM area_documents WHERE id = ? AND area_id = ?`)
    .bind(id, areaId)
    .first()) ?? null) as (AreaDocument & { r2_key: string }) | null;
}

/** Grava o arquivo no R2 e os dados no banco. Se o banco falhar, apaga o arquivo. */
export async function createDocument(input: {
  areaId: string;
  fields: DocFields;
  fileName: string;
  contentType: string;
  bytes: Uint8Array;
  uploadedBy: string | null;
}): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  const key = `areas/${input.areaId}/${id}`;
  const b = await bucket();
  await b.put(key, input.bytes, { httpMetadata: { contentType: input.contentType } });
  try {
    const db = await getDb();
    const f = input.fields;
    await db
      .prepare(
        `INSERT INTO area_documents (id, area_id, kind, title, number, doc_date, amount, notes,
                                     file_name, content_type, size_bytes, r2_key, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.areaId,
        f.kind,
        f.title,
        f.number,
        f.doc_date,
        f.amount,
        f.notes,
        input.fileName,
        input.contentType,
        input.bytes.byteLength,
        key,
        input.uploadedBy,
      )
      .run();
  } catch (e) {
    await b.delete(key).catch(() => {});
    throw e;
  }
  return id;
}

export async function readDocumentFile(key: string) {
  return (await bucket()).get(key);
}

/** Apaga do banco e do R2. Devolve o documento apagado (para a auditoria) ou null. */
export async function deleteDocument(areaId: string, id: string): Promise<AreaDocument | null> {
  const doc = await getDocument(areaId, id);
  if (!doc) return null;
  const db = await getDb();
  await db.prepare("DELETE FROM area_documents WHERE id = ? AND area_id = ?").bind(id, areaId).run();
  await (await bucket()).delete(doc.r2_key).catch(() => {});
  return doc;
}
