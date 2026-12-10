import "server-only";

import { decryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";

import { type CloudflarePlan, usageWindow } from "./limits";

/**
 * Uso e Limites na Cloudflare.
 *
 * SEM token (sempre disponível): tamanho do banco D1 deste painel (`meta.size_after`
 * de uma consulta qualquer) e linhas aproximadas por tabela.
 *
 * COM token da API de Analytics (configurado no painel, cifrado): requisições dos
 * Workers e linhas lidas/gravadas no D1 da CONTA inteira — os limites da Cloudflare
 * são por conta, não por Worker. Só LEITURA: a API GraphQL não altera nada.
 */

const GRAPHQL = "https://api.cloudflare.com/client/v4/graphql";

export type UsageSettings = {
  accountId: string | null;
  hasToken: boolean;
  plan: CloudflarePlan;
  updatedAt: string | null;
};

export async function getUsageSettings(): Promise<UsageSettings & { tokenCipher: string | null }> {
  const db = await getDb();
  try {
    const row = (await db
      .prepare("SELECT account_id, api_token, plan, updated_at FROM cloudflare_usage_settings WHERE id = 1")
      .first()) as { account_id: string | null; api_token: string | null; plan: string; updated_at: string } | null;
    return {
      accountId: row?.account_id ?? null,
      hasToken: Boolean(row?.api_token),
      tokenCipher: row?.api_token ?? null,
      plan: row?.plan === "paid" ? "paid" : "free",
      updatedAt: row?.updated_at ?? null,
    };
  } catch {
    // Migration 0010 ainda não aplicada.
    return { accountId: null, hasToken: false, tokenCipher: null, plan: "free", updatedAt: null };
  }
}

/* ------------------------------------------------------------ banco (sem token) */

export type TableRows = { name: string; rows: number };

export async function getDatabaseUsage(): Promise<{ sizeBytes: number; tables: TableRows[] }> {
  const db = await getDb();
  const res = (await db
    .prepare(
      `SELECT name FROM sqlite_master
        WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'
        ORDER BY name`,
    )
    .all()) as { results?: { name: string }[]; meta?: { size_after?: number } };
  const names = (res.results ?? []).map((r) => r.name).filter((n) => /^[a-z0-9_]+$/i.test(n));

  // Linhas APROXIMADAS: max(rowid) − min(rowid) + 1 lê 2 linhas por tabela, em vez de
  // varrer a tabela inteira como count(*) (cada linha varrida conta no limite de leitura).
  // Superestima só quando há exclusões no meio da tabela.
  const tables: TableRows[] = [];
  if (names.length) {
    const out = (await db.batch(
      names.map((n) =>
        // Um max()/min() por subconsulta: só assim o SQLite usa o atalho da árvore de rowid
        // (2 linhas lidas). `max(rowid) - min(rowid)` numa consulta só varre a tabela inteira.
        db.prepare(`SELECT coalesce((SELECT max(rowid) FROM "${n}") - (SELECT min(rowid) FROM "${n}") + 1, 0) AS n`),
      ),
    )) as { results?: { n: number }[] }[];
    names.forEach((name, i) => tables.push({ name, rows: Number(out[i]?.results?.[0]?.n ?? 0) }));
  }
  tables.sort((a, b) => b.rows - a.rows);
  return { sizeBytes: Number(res.meta?.size_after ?? 0), tables };
}

/* --------------------------------------------------------- analytics (com token) */

export type AccountUsage = {
  requests: number;
  errors: number;
  byScript: { name: string; requests: number }[];
  rowsRead: number;
  rowsWritten: number;
  byDatabase: { id: string; rowsRead: number; rowsWritten: number; sizeBytes: number }[];
  storageBytes: number;
};

const QUERY = `query Usage($a: string!, $s: string!, $e: string!, $ds: Date!, $de: Date!) {
  viewer { accounts(filter: { accountTag: $a }) {
    w: workersInvocationsAdaptive(limit: 10000, filter: { datetime_geq: $s, datetime_leq: $e }) {
      sum { requests errors } dimensions { scriptName }
    }
    d: d1AnalyticsAdaptiveGroups(limit: 10000, filter: { date_geq: $ds, date_leq: $de }) {
      sum { rowsRead rowsWritten } dimensions { databaseId }
    }
    st: d1StorageAdaptiveGroups(limit: 10000, filter: { date_geq: $ds, date_leq: $de }, orderBy: [date_DESC]) {
      max { databaseSizeBytes } dimensions { date databaseId }
    }
  } }
}`;

type Gql = {
  errors?: { message: string }[];
  data?: {
    viewer?: {
      accounts?: {
        w: { sum: { requests: number; errors: number }; dimensions: { scriptName: string } }[];
        d: { sum: { rowsRead: number; rowsWritten: number }; dimensions: { databaseId: string } }[];
        st: { max: { databaseSizeBytes: number }; dimensions: { date: string; databaseId: string } }[];
      }[];
    };
  };
};

export async function getAccountUsage(
  settings: { accountId: string | null; tokenCipher: string | null; plan: CloudflarePlan },
  now = new Date(),
): Promise<{ usage: AccountUsage | null; error: string | null }> {
  if (!settings.accountId || !settings.tokenCipher) return { usage: null, error: null };
  let token: string;
  try {
    token = await decryptSecret(settings.tokenCipher);
  } catch {
    return { usage: null, error: "Não foi possível decifrar o token salvo — cole o token de novo." };
  }

  const w = usageWindow(settings.plan, now);
  const day = (d: Date) => d.toISOString().slice(0, 10);
  let body: Gql;
  try {
    const res = await fetch(GRAPHQL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        query: QUERY,
        variables: {
          a: settings.accountId,
          s: w.start.toISOString(),
          e: now.toISOString(),
          ds: day(w.start),
          de: day(now),
        },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      // Mostra o código e a mensagem da própria Cloudflare (nunca o token): é o que
      // diferencia permissão faltando, filtro de IP no token, conta errada etc.
      let detail = "";
      try {
        const j = (await res.json()) as { errors?: { code?: number; message?: string }[] };
        detail = (j.errors ?? []).map((e) => `${e.message ?? ""}${e.code ? ` (${e.code})` : ""}`).join("; ");
      } catch {
        // corpo sem JSON
      }
      const hint =
        res.status === 401 || res.status === 403
          ? " Confira se o token tem Account Analytics: Read nesta conta e se não tem filtro de IP (o painel roda nos servidores da Cloudflare)."
          : "";
      return { usage: null, error: `A Cloudflare respondeu HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}.${hint}` };
    }
    body = (await res.json()) as Gql;
  } catch {
    return { usage: null, error: "Não foi possível falar com a API da Cloudflare agora." };
  }
  if (body.errors?.length) {
    const msg = body.errors[0].message;
    return {
      usage: null,
      error: /authoriz|permission|access/i.test(msg)
        ? "O token não tem acesso a esta conta. Confira o Account ID e a permissão Account Analytics: Read."
        : `Cloudflare: ${msg.slice(0, 200)}`,
    };
  }
  const acc = body.data?.viewer?.accounts?.[0];
  if (!acc) return { usage: null, error: "Conta não encontrada — confira o Account ID." };

  const scripts = new Map<string, number>();
  let requests = 0;
  let errors = 0;
  for (const r of acc.w ?? []) {
    requests += r.sum.requests;
    errors += r.sum.errors;
    const name = r.dimensions.scriptName === "__unknown__" ? "(sem nome)" : r.dimensions.scriptName;
    scripts.set(name, (scripts.get(name) ?? 0) + r.sum.requests);
  }

  const dbs = new Map<string, { rowsRead: number; rowsWritten: number; sizeBytes: number }>();
  const ensure = (id: string) => {
    if (!dbs.has(id)) dbs.set(id, { rowsRead: 0, rowsWritten: 0, sizeBytes: 0 });
    return dbs.get(id)!;
  };
  for (const r of acc.d ?? []) {
    const d = ensure(r.dimensions.databaseId);
    d.rowsRead += r.sum.rowsRead;
    d.rowsWritten += r.sum.rowsWritten;
  }
  // Tamanho = o do dia mais recente de cada banco (lista vem em date_DESC).
  const sized = new Set<string>();
  for (const r of acc.st ?? []) {
    if (sized.has(r.dimensions.databaseId)) continue;
    sized.add(r.dimensions.databaseId);
    ensure(r.dimensions.databaseId).sizeBytes = r.max.databaseSizeBytes;
  }

  const byDatabase = [...dbs.entries()]
    .map(([id, v]) => ({ id, ...v }))
    .sort((a, b) => b.rowsRead - a.rowsRead);
  return {
    error: null,
    usage: {
      requests,
      errors,
      byScript: [...scripts.entries()].map(([name, n]) => ({ name, requests: n })).sort((a, b) => b.requests - a.requests),
      rowsRead: byDatabase.reduce((s, d) => s + d.rowsRead, 0),
      rowsWritten: byDatabase.reduce((s, d) => s + d.rowsWritten, 0),
      byDatabase,
      storageBytes: byDatabase.reduce((s, d) => s + d.sizeBytes, 0),
    },
  };
}
