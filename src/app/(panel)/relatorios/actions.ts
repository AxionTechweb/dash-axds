"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db/client";

export type CostFormState = { ok?: string; error?: string };

/** Área SEMPRE a ativa da sessão — nunca um id vindo do formulário. */
async function requireArea() {
  const user = await getCurrentUser();
  if (!user) return { error: "Não autenticado." as const };
  const area = await getActiveArea();
  if (!area) return { error: "Nenhuma área ativa." as const };
  return { user, area };
}

async function audit(areaId: string, email: string | undefined, action: string, details: object) {
  try {
    const db = await getDb();
    await db
      .prepare(
        "INSERT INTO audit_log (area_id, actor_email, action, target_type, target_id, details) VALUES (?, ?, ?, 'settings', ?, ?)",
      )
      .bind(areaId, email ?? null, action, areaId, JSON.stringify(details))
      .run();
  } catch (err) {
    console.error("[relatorios] auditoria:", err);
  }
}

const money = z.preprocess(
  (v) => (typeof v === "string" ? v.replace(/\./g, "").replace(",", ".").trim() : v),
  z.coerce.number().finite().min(0).max(100_000_000),
);

const CostSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mês inválido."),
  category: z.string().trim().min(1, "Informe a categoria.").max(60),
  amount: money,
});

/** Cadastra/atualiza um custo do mês. Valor 0 = "cadastrado como zero". */
export async function saveOperationCost(_prev: CostFormState, formData: FormData): Promise<CostFormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const parsed = CostSchema.safeParse({
    month: formData.get("month"),
    category: formData.get("category"),
    amount: formData.get("amount"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  try {
    const db = await getDb();
    await db
      .prepare(
        `INSERT INTO operation_costs (area_id, month, category, amount, updated_at)
         VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         ON CONFLICT (area_id, month, category)
         DO UPDATE SET amount = excluded.amount, updated_at = excluded.updated_at`,
      )
      .bind(ctx.area.id, parsed.data.month, parsed.data.category, parsed.data.amount)
      .run();
  } catch (err) {
    console.error("[relatorios] custo:", err);
    return { error: "Não foi possível salvar (a tabela de custos existe neste banco?)." };
  }

  await audit(ctx.area.id, ctx.user.email, "report.cost_saved", parsed.data);
  revalidatePath("/relatorios");
  return { ok: `Custo “${parsed.data.category}” salvo.` };
}

export async function deleteOperationCost(formData: FormData): Promise<void> {
  const ctx = await requireArea();
  if ("error" in ctx) return;
  const month = String(formData.get("month") ?? "");
  const category = String(formData.get("category") ?? "");
  if (!/^\d{4}-\d{2}$/.test(month) || !category) return;

  const db = await getDb();
  await db
    .prepare("DELETE FROM operation_costs WHERE area_id = ? AND month = ? AND category = ?")
    .bind(ctx.area.id, month, category)
    .run();
  await audit(ctx.area.id, ctx.user.email, "report.cost_deleted", { month, category });
  revalidatePath("/relatorios");
}

const optionalNumber = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : typeof v === "string" ? v.replace(",", ".") : v),
  z.coerce.number().finite().min(0).max(100_000_000).nullable(),
);

/** Metas de CPA e ROAS. Campo vazio = sem meta. */
export async function saveReportGoals(_prev: CostFormState, formData: FormData): Promise<CostFormState> {
  const ctx = await requireArea();
  if ("error" in ctx) return { error: ctx.error };

  const parsed = z
    .object({ cpa: optionalNumber, roas: optionalNumber })
    .safeParse({ cpa: formData.get("cpa_goal") ?? "", roas: formData.get("roas_goal") ?? "" });
  if (!parsed.success) return { error: "Metas inválidas." };

  try {
    const db = await getDb();
    const res = (await db
      .prepare("UPDATE settings SET cpa_goal = ?, roas_goal = ? WHERE area_id = ?")
      .bind(parsed.data.cpa, parsed.data.roas, ctx.area.id)
      .run()) as { meta?: { changes?: number } };
    if (!res.meta?.changes) {
      return { error: "Salve antes as preferências da área em Configurações." };
    }
  } catch (err) {
    console.error("[relatorios] metas:", err);
    return { error: "Não foi possível salvar as metas." };
  }

  await audit(ctx.area.id, ctx.user.email, "report.goals_saved", parsed.data);
  revalidatePath("/relatorios");
  return { ok: "Metas salvas." };
}
