"use server";

import { revalidatePath } from "next/cache";

import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import { syncMetaLeads } from "@/lib/meta/leads";
import {
  auditSalesCsv,
  importLeadsCsv,
  importPurchasesCsv,
  MAX_IMPORT_BYTES,
} from "@/lib/sales-io";

export type LeadSyncState = { ok?: string; error?: string };

/** Botão "Buscar leads agora" da aba Leads — mesma cópia da tarefa agendada, só da área ativa. */
export async function syncLeadsNow(): Promise<LeadSyncState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Não autenticado." };
  const area = await getActiveArea();
  if (!area) return { error: "Nenhuma área ativa." };

  const results = await syncMetaLeads(area.id);
  revalidatePath("/vendas");

  if (results.length === 0) return { error: "Nenhuma conta de anúncio configurada nesta área." };
  const inserted = results.reduce((sum, r) => sum + r.inserted, 0);
  const errors = results.filter((r) => r.error).map((r) => `${r.label}: ${r.error}`);
  if (errors.length) return { error: errors.join(" · ") };
  return { ok: inserted === 1 ? "1 lead novo." : `${inserted} leads novos.` };
}

export type CsvImportState = { ok?: string; error?: string; details?: string[] };

/**
 * Importa um CSV para Compras ou Leads da área ativa. Só ACRESCENTA: o que já
 * existe (mesma transação / mesmo lead) é pulado. Nada importado dispara
 * conversão, WhatsApp ou notificação.
 */
export async function importSalesCsv(_prev: CsvImportState, formData: FormData): Promise<CsvImportState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Não autenticado." };
  const area = await getActiveArea();
  if (!area) return { error: "Nenhuma área ativa." };

  const tab = formData.get("tab") === "leads" ? "leads" : "compras";
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Escolha um arquivo .csv." };
  if (file.size > MAX_IMPORT_BYTES) return { error: "Arquivo maior que 2 MB — divida em partes." };
  if (!/\.(csv|txt)$/i.test(file.name)) return { error: "O arquivo precisa ser .csv." };

  const text = await file.text();
  const result =
    tab === "leads" ? await importLeadsCsv(area.id, text) : await importPurchasesCsv(area.id, text);

  await auditSalesCsv(area.id, user.email ?? null, "sales.csv_import", {
    tab,
    file: file.name.slice(0, 120),
    inserted: result.inserted,
    skipped: result.skipped,
    errors: result.errors.length,
  });
  revalidatePath("/vendas");

  const noun = tab === "leads" ? "lead" : "compra";
  const g = tab === "leads" ? "o" : "a";
  const pl = (n: number) => (n === 1 ? "" : "s");
  const parts = [`${result.inserted} ${noun}${pl(result.inserted)} importad${g}${pl(result.inserted)}`];
  if (result.skipped) parts.push(`${result.skipped} já existia${result.skipped === 1 ? "" : "m"} (pulad${g}${pl(result.skipped)})`);
  if (result.errors.length) parts.push(`${result.errors.length} linha${pl(result.errors.length)} com erro`);
  const summary = parts.join(" · ") + ".";
  const details = result.errors.slice(0, 20);
  if (result.errors.length > 20) details.push(`… e mais ${result.errors.length - 20}.`);
  return result.inserted === 0 && result.errors.length > 0 && result.skipped === 0
    ? { error: summary, details }
    : { ok: summary, details };
}
