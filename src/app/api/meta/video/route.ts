import { NextResponse } from "next/server";

import { getActiveArea } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import {
  MAX_VIDEO_BYTES,
  MAX_VIDEO_CHUNK_BYTES,
  videoUploadFinish,
  videoUploadStart,
  videoUploadTransfer,
} from "@/lib/meta/create";

export const dynamic = "force-dynamic";

/**
 * POST /api/meta/video (multipart): uma fase do envio de vídeo de anúncio para a
 * conta da Meta da área ATIVA (start → transfer… → finish). Rota própria, e não
 * server action, porque cada parte pode passar do limite de corpo das actions.
 * Só aceita requisição do próprio painel (Origin) e de usuário logado; a conta
 * de anúncio é procurada só dentro da área ativa.
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) {
    return NextResponse.json({ error: "Origem não permitida." }, { status: 403 });
  }
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const area = await getActiveArea();
  if (!area) return NextResponse.json({ error: "Nenhuma área ativa." }, { status: 404 });

  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > MAX_VIDEO_CHUNK_BYTES + 64 * 1024) {
    return NextResponse.json({ error: "Parte do vídeo grande demais." }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Envio inválido." }, { status: 400 });
  }

  const accountId = String(form.get("accountId") ?? "").slice(0, 64);
  const phase = String(form.get("phase") ?? "");
  const sessionId = String(form.get("sessionId") ?? "");
  if (phase !== "start" && !/^\d+$/.test(sessionId)) {
    return NextResponse.json({ error: "Sessão de envio inválida." }, { status: 400 });
  }

  if (phase === "start") {
    const size = Number(form.get("fileSize") ?? 0);
    if (!Number.isInteger(size) || size <= 0) {
      return NextResponse.json({ error: "Tamanho do vídeo inválido." }, { status: 400 });
    }
    if (size > MAX_VIDEO_BYTES) {
      return NextResponse.json({ error: "O vídeo passa de 1 GB. Comprima e tente de novo." }, { status: 413 });
    }
    return reply(await videoUploadStart(area.id, accountId, size));
  }

  if (phase === "transfer") {
    const start = Number(form.get("start") ?? -1);
    const chunk = form.get("chunk");
    if (!Number.isInteger(start) || start < 0 || !(chunk instanceof Blob) || chunk.size === 0) {
      return NextResponse.json({ error: "Parte do vídeo inválida." }, { status: 400 });
    }
    return reply(await videoUploadTransfer(area.id, accountId, sessionId, start, chunk));
  }

  if (phase === "finish") {
    const title = String(form.get("title") ?? "").trim() || "Vídeo do anúncio";
    return reply(await videoUploadFinish(area.id, accountId, sessionId, title));
  }

  return NextResponse.json({ error: "Fase inválida." }, { status: 400 });
}

function reply(result: { ok: boolean; error?: string }) {
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
