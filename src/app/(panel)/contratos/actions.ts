"use server";

import { revalidatePath } from "next/cache";

import { getAccess } from "@/lib/access";
import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import { deleteDocument } from "@/lib/documents";
import { createAdminClient } from "@/lib/supabase/admin";

export type DeleteDocState = { error?: string; ok?: string };

/** Apaga um documento da área ATIVA (id do form sempre filtrado pela área). Só admin. */
export async function removeDocument(_prev: DeleteDocState, formData: FormData): Promise<DeleteDocState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Não autenticado." };
  if ((await getAccess())?.isAdmin !== true) return { error: "Só a equipe admin apaga documentos." };
  const area = await getActiveArea();
  if (!area) return { error: "Nenhuma área ativa." };

  const id = String(formData.get("id") ?? "");
  if (!/^[a-f0-9]{8,32}$/.test(id)) return { error: "Documento inválido." };

  const doc = await deleteDocument(area.id, id);
  if (!doc) return { error: "Documento não encontrado nesta área." };

  try {
    await createAdminClient().from("audit_log").insert({
      area_id: area.id,
      actor_email: user.email ?? null,
      action: "documents.delete",
      target_type: "document",
      target_id: id,
      details: { kind: doc.kind, title: doc.title, file: doc.file_name },
    });
  } catch {
    // auditoria não derruba a operação
  }

  revalidatePath("/contratos");
  return { ok: "Documento apagado." };
}
