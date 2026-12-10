/**
 * Limites dos planos da Cloudflare (Workers + D1) e contas puras da tela
 * Uso e Limites. Sem `server-only`: testável. Números da doc oficial
 * (developers.cloudflare.com, conferidos em 2026-12):
 *
 * - Workers Free: 100.000 requisições/dia (zera 00:00 UTC). Paid: 10 milhões/mês inclusos.
 * - D1 Free: 5 milhões de linhas lidas/dia, 100 mil gravadas/dia, 500 MB por banco, 5 GB na conta.
 * - D1 Paid: 25 bilhões lidas/mês, 50 milhões gravadas/mês e 5 GB inclusos; 10 GB por banco.
 *
 * No Free os limites são DIÁRIOS e bloqueiam; no Paid são MENSAIS e o excedente é cobrado.
 * O ciclo do Paid é a data de renovação da assinatura — aqui usamos o mês do calendário (UTC),
 * uma aproximação.
 */

export type CloudflarePlan = "free" | "paid";

export const PLAN_LIMITS = {
  free: {
    window: "day" as const,
    requests: 100_000,
    rowsRead: 5_000_000,
    rowsWritten: 100_000,
    /** Tamanho máximo de UM banco (o limite que trava primeiro). */
    dbBytes: 500 * 1_000_000,
    accountStorageBytes: 5 * 1_000_000_000,
  },
  paid: {
    window: "month" as const,
    requests: 10_000_000,
    rowsRead: 25_000_000_000,
    rowsWritten: 50_000_000,
    dbBytes: 10 * 1_000_000_000,
    /** Incluso no plano; acima disso é cobrado por GB-mês. */
    accountStorageBytes: 5 * 1_000_000_000,
  },
};

const DAY_MS = 86_400_000;

/** Janela de comparação: hoje (Free) ou mês corrente (Paid), em UTC. */
export function usageWindow(plan: CloudflarePlan, now = new Date()) {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  if (plan === "free") {
    const start = Date.UTC(y, m, now.getUTCDate());
    return { start: new Date(start), end: new Date(start + DAY_MS), now };
  }
  return { start: new Date(Date.UTC(y, m, 1)), end: new Date(Date.UTC(y, m + 1, 1)), now };
}

/** No ritmo atual, quanto a janela fecha. Menos de 1 h decorrida conta como 1 h (evita projeção absurda). */
export function project(value: number, w: { start: Date; end: Date; now: Date }): number {
  const elapsed = Math.max(w.now.getTime() - w.start.getTime(), 3_600_000);
  const total = w.end.getTime() - w.start.getTime();
  return Math.round((value / elapsed) * total);
}

export type UsageStatus = { label: string; tone: "ok" | "half" | "warn" | "over" };

export function usageStatus(pct: number): UsageStatus {
  if (pct >= 100) return { label: "Acima do limite", tone: "over" };
  if (pct >= 80) return { label: "Perto do limite", tone: "warn" };
  if (pct >= 50) return { label: "Metade usada", tone: "half" };
  return { label: "Folgado", tone: "ok" };
}

export const pct = (value: number, limit: number) => (limit > 0 ? (value / limit) * 100 : 0);

/** Bytes no padrão da Cloudflare (decimal: 1 GB = 10⁹). */
export function formatBytes(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(Math.round(bytes / 1000), bytes > 0 ? 1 : 0)} KB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
  return `${(bytes / 1_000_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} GB`;
}

export const formatInt = (n: number) => Math.round(n).toLocaleString("pt-BR");

/** 25.000.000.000 → "25 bi"; 10.000.000 → "10 mi"; 100.000 → "100 mil". */
export function formatShort(n: number): string {
  const f = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  if (n >= 1e9) return `${f(n / 1e9)} bi`;
  if (n >= 1e6) return `${f(n / 1e6)} mi`;
  if (n >= 1e3) return `${f(n / 1e3)} mil`;
  return String(Math.round(n));
}

export const formatPct = (p: number) =>
  `${p.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
