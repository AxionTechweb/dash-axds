import "server-only";

import { z } from "zod";

import { corsHeaders, isOriginAllowed } from "@/lib/cors";
import { getRequestContext, type RequestContext } from "@/lib/geo";
import { resolveAreaByToken, type PublicArea } from "@/lib/public-area";
import { rateLimit } from "@/lib/rate-limit";

/**
 * Guarda comum dos endpoints públicos de captura:
 * resolve a área pelo token, valida CORS pelos allowed_origins e aplica o
 * rate limit (em Postgres) por área + IP.
 */
export type Guard =
  | {
      ok: true;
      area: PublicArea;
      ctx: RequestContext;
      headers: Record<string, string>;
    }
  | { ok: false; response: Response };

export function json(
  body: unknown,
  status: number,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/** Normaliza string vazia/undefined para null (o SQL usa coalesce). */
export function norm(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Token da área: query (?a=) ou corpo. */
export function tokenFrom(request: Request, body?: { a?: unknown }): string {
  const fromQuery = new URL(request.url).searchParams.get("a");
  if (fromQuery) return fromQuery;
  return typeof body?.a === "string" ? body.a : "";
}

export async function guardCapture(
  request: Request,
  token: string,
  bucket: string,
  max: number,
  windowSeconds: number,
): Promise<Guard> {
  const origin = request.headers.get("origin");

  if (!token) {
    return {
      ok: false,
      response: json({ error: "missing_area_token" }, 400),
    };
  }

  const area = await resolveAreaByToken(token);
  if (!area) {
    return { ok: false, response: json({ error: "area_not_found" }, 404) };
  }

  if (!isOriginAllowed(origin, area.allowedOrigins)) {
    return {
      ok: false,
      response: json(
        {
          error: "origin_not_allowed",
          hint: "Cadastre este domínio em Integrações → origens permitidas (CORS) da área.",
        },
        403,
      ),
    };
  }

  const ctx = getRequestContext(request.headers);
  const allowed = await rateLimit(
    `${bucket}:${token}:${ctx.ip ?? "unknown"}`,
    max,
    windowSeconds,
  );

  if (!allowed) {
    return {
      ok: false,
      response: json({ error: "rate_limited" }, 429, corsHeaders(origin)),
    };
  }

  return { ok: true, area, ctx, headers: corsHeaders(origin) };
}

/** Preflight compartilhado (o token vem em ?a=). */
export async function handlePreflight(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  const token = new URL(request.url).searchParams.get("a") ?? "";
  const area = token ? await resolveAreaByToken(token) : null;

  if (!area || !isOriginAllowed(origin, area.allowedOrigins)) {
    return new Response(null, { status: 403 });
  }

  return new Response(null, { status: 204, headers: corsHeaders(origin) });
}

/**
 * Texto de metadado (UTM, URL) que é CORTADO em `max`, nunca recusado: rejeitar
 * o evento inteiro por uma UTM comprida perderia a visita. Acima de 16 KB é
 * lixo e o payload inteiro é recusado.
 */
export function clippedText(max: number) {
  return z
    .string()
    .max(16_384)
    .transform((s) => s.slice(0, max))
    .optional()
    .nullable();
}

/**
 * Cookie da Meta (_fbp/_fbc). Não pode ser cortado (vira outro clique), então
 * acima de 1024 caracteres vira null. O _fbc carrega o fbclid inteiro, que no
 * Instagram passa fácil de 200 caracteres.
 */
export function metaCookie() {
  return z
    .string()
    .max(16_384)
    .transform((s) => (s.length <= 1024 ? s : null))
    .optional()
    .nullable();
}
