"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getActiveArea } from "@/lib/areas";
import { getDb } from "@/lib/db/client";
import { getProgress } from "@/lib/onboarding";

const nowIso = () => new Date().toISOString();

async function area() {
  const a = await getActiveArea();
  return a?.id ?? null;
}

async function upsert(areaId: string, cols: Record<string, string | null>) {
  const db = await getDb();
  const keys = Object.keys(cols);
  await db
    .prepare(
      `INSERT INTO onboarding_progress (area_id, ${keys.join(", ")}, updated_at) VALUES (?, ${keys.map(() => "?").join(", ")}, ?)
       ON CONFLICT (area_id) DO UPDATE SET ${keys.map((k) => `${k} = excluded.${k}`).join(", ")}, updated_at = excluded.updated_at`,
    )
    .bind(areaId, ...keys.map((k) => cols[k]), nowIso())
    .run();
  revalidatePath("/primeiros-passos");
}

const AnswersSchema = z.object({
  ads: z.array(z.enum(["meta"])).max(5),
  funnel: z.enum(["pagina", "webinario", "formulario", "whatsapp"]).nullable(),
  checkout: z.string().max(40).nullable(),
});

export async function saveQuiz(answers: unknown): Promise<{ error?: string }> {
  const id = await area();
  if (!id) return { error: "Sem área ativa." };
  const parsed = AnswersSchema.safeParse(answers);
  if (!parsed.success) return { error: "Respostas inválidas." };
  await upsert(id, { answers: JSON.stringify(parsed.data), dismissed_at: null });
  return {};
}

const MANUAL_KEYS = ["utms", "scriptSkip", "pixelLater"] as const;

export async function setManual(key: string, value: boolean): Promise<void> {
  const id = await area();
  if (!id || !(MANUAL_KEYS as readonly string[]).includes(key)) return;
  const p = await getProgress(id);
  const manual = { ...p.manual, [key]: value };
  await upsert(id, { manual: JSON.stringify(manual) });
}

export async function dismissOnboarding(): Promise<void> {
  const id = await area();
  if (id) await upsert(id, { dismissed_at: nowIso() });
}

export async function completeOnboarding(): Promise<void> {
  const id = await area();
  if (id) await upsert(id, { completed_at: nowIso() });
}

/** Refazer o quiz / reabrir a jornada (pelo menu). */
export async function restartOnboarding(): Promise<void> {
  const id = await area();
  if (id) await upsert(id, { answers: null, dismissed_at: null, completed_at: null });
}
