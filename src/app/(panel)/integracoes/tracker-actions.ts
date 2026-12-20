"use server";

import OpenAI from "openai";
import { revalidatePath } from "next/cache";

import { getAccess } from "@/lib/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTrackerPublic, getTrackerStoredKey, saveTrackerSettings } from "@/lib/tracker/settings";

export type TrackerFormState = { error?: string; ok?: string };

const MAX_AVATAR_BYTES = 300 * 1024;

/** Formato pelos primeiros bytes (não pela extensão): PNG, JPEG ou WebP. */
function sniffImage(b: Uint8Array): string | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") {
    return "image/webp";
  }
  return null;
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Só admin: chave da OpenAI (cifrada), modelo, avatar e liga/desliga do Tracker. */
export async function saveTrackerAction(_prev: TrackerFormState, formData: FormData): Promise<TrackerFormState> {
  const access = await getAccess();
  if (!access?.isAdmin) return { error: "Só a equipe admin configura o Tracker." };

  const apiKey = String(formData.get("api_key") ?? "").trim() || null;
  const model = String(formData.get("model") ?? "").trim();
  const enabled = formData.get("enabled") === "on";
  if (apiKey && !/^sk-[A-Za-z0-9_-]{20,300}$/.test(apiKey)) return { error: "A chave da OpenAI começa com sk- (confira se colou inteira)." };
  if (!/^[A-Za-z0-9._:-]{2,80}$/.test(model)) return { error: "Informe o nome do modelo como aparece na OpenAI." };

  const current = await getTrackerPublic();
  if (!apiKey && !current.keyHint) return { error: "Cole a chave da API da OpenAI." };

  // Confere chave + modelo antes de salvar (GET /models/{modelo}, só leitura).
  const keyToTest = apiKey ?? (await getTrackerStoredKey());
  if (keyToTest) {
    try {
      await new OpenAI({ apiKey: keyToTest, timeout: 15_000, maxRetries: 0 }).models.retrieve(model);
    } catch (err) {
      if (err instanceof OpenAI.AuthenticationError) return { error: "A OpenAI recusou a chave." };
      if (err instanceof OpenAI.NotFoundError) return { error: `A chave não tem acesso ao modelo "${model}" (ou ele não existe).` };
      if (err instanceof OpenAI.APIError) return { error: `A OpenAI respondeu com erro (${err.status ?? "?"}) ao conferir a chave.` };
      return { error: "Não consegui falar com a OpenAI para conferir a chave. Tente de novo." };
    }
  }

  let avatar: string | null | undefined = undefined;
  if (formData.get("remove_avatar") === "on") avatar = null;
  const file = formData.get("avatar");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_AVATAR_BYTES) return { error: "O avatar pode ter até 300 KB." };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = sniffImage(bytes);
    if (!mime) return { error: "O avatar tem que ser PNG, JPG ou WebP." };
    avatar = `data:${mime};base64,${toBase64(bytes)}`;
  }

  await saveTrackerSettings({ enabled, apiKey, model, avatar });
  try {
    await createAdminClient().from("audit_log").insert({
      area_id: null,
      actor_email: access.email || null,
      action: "tracker.settings",
      target_type: "tracker",
      details: { enabled, model, key_changed: Boolean(apiKey), avatar: avatar === undefined ? "mantido" : avatar ? "novo" : "removido" },
    });
  } catch {
    // auditoria não derruba a operação
  }
  revalidatePath("/integracoes");
  revalidatePath("/tracker");
  return { ok: enabled ? "Tracker ativo." : "Salvo (Tracker desligado)." };
}

/** Modelos que claramente não servem para chat (embeddings, áudio, imagem, moderação...). */
const NON_CHAT = /(embedding|whisper|tts|dall-e|davinci|babbage|moderation|image|audio|realtime|transcribe|search|computer-use|sora)/i;

export type TrackerModelsResult = { models?: string[]; error?: string };

/**
 * Lista os modelos da conta OpenAI (GET /models, só leitura) para o campo Modelo.
 * Usa a chave digitada (ainda não salva) ou a guardada. Só admin.
 */
export async function listTrackerModelsAction(typedKey: string): Promise<TrackerModelsResult> {
  const access = await getAccess();
  if (!access?.isAdmin) return { error: "Só a equipe admin configura o Tracker." };
  const key = typedKey.trim();
  if (key && !/^sk-[A-Za-z0-9_-]{20,300}$/.test(key)) return { error: "Cole a chave inteira (começa com sk-) para ver os modelos." };
  const apiKey = key || (await getTrackerStoredKey());
  if (!apiKey) return { error: "Cole a chave da OpenAI para ver os modelos." };
  try {
    const client = new OpenAI({ apiKey, timeout: 15_000, maxRetries: 0 });
    const all: { id: string; created: number }[] = [];
    for await (const m of client.models.list()) {
      all.push({ id: m.id, created: m.created });
      if (all.length >= 500) break;
    }
    const models = all
      .filter((m) => !NON_CHAT.test(m.id))
      .sort((a, b) => b.created - a.created || a.id.localeCompare(b.id))
      .map((m) => m.id);
    return { models };
  } catch (err) {
    if (err instanceof OpenAI.AuthenticationError) return { error: "A OpenAI recusou a chave." };
    if (err instanceof OpenAI.APIError) return { error: `A OpenAI respondeu com erro (${err.status ?? "?"}).` };
    return { error: "Não consegui falar com a OpenAI. Tente de novo." };
  }
}
