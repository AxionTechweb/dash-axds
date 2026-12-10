import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Card, SectionHeading } from "@/components/ui/card";
import { getAccess } from "@/lib/access";
import { cn } from "@/lib/utils";
import { getAccountUsage, getDatabaseUsage, getUsageSettings } from "@/lib/usage/cloudflare";
import {
  formatBytes,
  formatInt,
  formatPct,
  formatShort,
  pct,
  PLAN_LIMITS,
  project,
  usageStatus,
  usageWindow,
} from "@/lib/usage/limits";

import { UsageSettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Uso e Limites" };
export const dynamic = "force-dynamic";

/** Nomes que quem usa o painel reconhece; o resto aparece como está no banco. */
const TABLE_LABEL: Record<string, string> = {
  purchases: "Vendas",
  events_log: "Eventos das visitas",
  visitors: "Visitantes",
  capi_events: "Eventos enviados à Meta",
  meta_leads: "Leads de formulário",
  audit_log: "Auditoria",
  rate_limit_counters: "Contadores de rate limit",
  wa_dispatch_log: "Disparos de WhatsApp",
  email_log: "E-mails enviados",
  rule_executions: "Execuções das regras",
  api_webhook_deliveries: "Entregas de webhook",
  lead_auto_messages: "Mensagens automáticas",
  auth_sessions: "Sessões de login",
  ga4_landing_pages: "GA4 · páginas",
  ga4_session_sources: "GA4 · origens",
  ga4_source_mediums: "GA4 · origem/mídia",
};

const TONE_CLASS = {
  ok: "text-emerald",
  half: "text-muted-foreground",
  warn: "text-amber",
  over: "text-destructive",
} as const;

function UsageBar({ value }: { value: number }) {
  const color = value >= 100 ? "bg-destructive" : value >= 80 ? "bg-amber" : "bg-primary";
  return (
    <div className="space-y-1.5">
      <div className="relative h-2 w-full rounded-full bg-foreground/5">
        <div
          className={cn("h-full rounded-full", color)}
          style={{ width: `${Math.min(Math.max(value, value > 0 ? 1 : 0), 100)}%` }}
        />
        <div className="absolute -top-1 bottom-[-4px] w-px bg-foreground/20" style={{ left: "80%" }} />
      </div>
      <div className="relative h-4 text-[11px] text-muted-foreground/70">
        <span className="absolute left-0">0</span>
        <span className="absolute -translate-x-1/2" style={{ left: "80%" }}>
          80%
        </span>
        <span className="absolute right-0">100%</span>
      </div>
    </div>
  );
}

function Meter({
  title,
  subtitle,
  used,
  limit,
  projected,
  format,
  windowLabel,
  children,
}: {
  title: string;
  subtitle: string;
  used: number;
  limit: number;
  projected?: number;
  format: (n: number) => string;
  windowLabel: string;
  children?: React.ReactNode;
}) {
  const p = pct(used, limit);
  const pp = projected === undefined ? p : pct(projected, limit);
  const st = usageStatus(Math.max(p, pp));
  return (
    <Card className="p-6">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <p className="micro-label">{title}</p>
          <p className="mt-1 text-sm text-muted-foreground/80">{subtitle}</p>
        </div>
        <span className={cn("text-xs font-medium", TONE_CLASS[st.tone])}>{st.label}</span>
      </div>
      <p>
        <span className="stat-value text-2xl text-foreground">{format(used)}</span>{" "}
        <span className="text-sm text-muted-foreground">
          {windowLabel} · {formatPct(p)}
        </span>
      </p>
      {projected !== undefined ? (
        <p className="mb-4 mt-1 text-xs text-muted-foreground/80">
          No ritmo atual, fecha em ~{format(projected)} ({formatPct(pp)})
        </p>
      ) : (
        <div className="mb-4" />
      )}
      <UsageBar value={p} />
      {children}
    </Card>
  );
}

function ListBox({ title, rows }: { title: string; rows: { key: string; label: string; hint?: string; value: string }[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="mt-6 space-y-2">
      <p className="micro-label">{title}</p>
      <div className="divide-y divide-foreground/5 rounded-lg border border-border/60">
        {rows.map((r) => (
          <div key={r.key} className="flex items-center justify-between gap-4 px-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm text-foreground">{r.label}</p>
              {r.hint ? <p className="text-xs text-muted-foreground/70">{r.hint}</p> : null}
            </div>
            <div className="shrink-0 text-sm tabular-nums text-foreground">{r.value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default async function UsoPage() {
  if (!(await getAccess())?.isAdmin) redirect("/dashboard");

  const now = new Date();
  const settings = await getUsageSettings();
  const [database, account] = await Promise.all([getDatabaseUsage(), getAccountUsage(settings, now)]);
  const limits = PLAN_LIMITS[settings.plan];
  const win = usageWindow(settings.plan, now);
  const windowLabel = settings.plan === "free" ? "hoje (UTC)" : "no mês";
  const usage = account.usage;
  const planName = settings.plan === "free" ? "Workers Free" : "Workers Paid";
  const updated = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);

  const overFree =
    usage &&
    [
      pct(usage.requests, limits.requests),
      pct(usage.rowsRead, limits.rowsRead),
      pct(usage.rowsWritten, limits.rowsWritten),
    ].some((p) => p >= 100);

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Uso e Limites"
        description={`Workers e banco D1 da Cloudflare contra os limites do plano ${planName}. Os limites valem para a CONTA inteira, não só para este painel.`}
        actions={
          <Link
            href="/uso"
            prefetch={false}
            className="inline-flex h-9 items-center rounded-full border border-border px-4 text-sm hover:bg-muted/40"
          >
            Atualizar
          </Link>
        }
      />

      <p className="text-sm text-muted-foreground">
        {usage ? (
          overFree ? (
            <span className="text-destructive">
              {settings.plan === "free"
                ? "Acima do limite grátis de hoje: a Cloudflare bloqueia o que passar até 00:00 UTC."
                : "Acima do incluso no plano: o excedente é cobrado."}
            </span>
          ) : settings.plan === "free" ? (
            <>
              Custo: <span className="font-semibold text-foreground">R$ 0</span>, enquanto tudo ficar dentro do plano
              grátis.{" "}
            </>
          ) : (
            <>Dentro do incluso no plano Paid (US$ 5/mês). </>
          )
        ) : null}{" "}
        Atualizado {updated}.
      </p>

      {account.error ? (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {account.error}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Meter
          title="Banco de dados (D1)"
          subtitle={
            settings.plan === "free"
              ? `Máximo por banco no Free: ${formatBytes(limits.dbBytes)}`
              : `Máximo por banco no Paid: ${formatBytes(limits.dbBytes)} · ${formatBytes(limits.accountStorageBytes)} inclusos na conta`
          }
          used={database.sizeBytes}
          limit={limits.dbBytes}
          format={formatBytes}
          windowLabel={`de ${formatBytes(limits.dbBytes)}`}
        >
          <ListBox
            title="Maiores tabelas (linhas aproximadas)"
            rows={database.tables.slice(0, 8).map((t) => ({
              key: t.name,
              label: TABLE_LABEL[t.name] ?? t.name,
              hint: TABLE_LABEL[t.name] ? t.name : undefined,
              value: `~${formatInt(t.rows)}`,
            }))}
          />
          {usage && usage.byDatabase.length > 1 ? (
            <p className="mt-4 text-xs text-muted-foreground/70">
              A conta tem {usage.byDatabase.length} bancos D1, somando {formatBytes(usage.storageBytes)}
              {settings.plan === "free"
                ? ` de ${formatBytes(limits.accountStorageBytes)} permitidos.`
                : ` (${formatBytes(limits.accountStorageBytes)} inclusos; acima disso, cobrado por GB-mês).`}
            </p>
          ) : null}
        </Meter>

        {usage ? (
          <Meter
            title="Requisições aos Workers"
            subtitle={`${planName}: ${formatShort(limits.requests)} ${settings.plan === "free" ? "por dia" : "inclusas por mês"}`}
            used={usage.requests}
            limit={limits.requests}
            projected={project(usage.requests, win)}
            format={formatInt}
            windowLabel={windowLabel}
          >
            <ListBox
              title="Por Worker"
              rows={usage.byScript.map((s) => ({
                key: s.name,
                label: s.name,
                value: `${formatInt(s.requests)} · ${formatPct(pct(s.requests, usage.requests))}`,
              }))}
            />
            {usage.errors > 0 ? (
              <p className="mt-4 text-xs text-muted-foreground/70">{formatInt(usage.errors)} com erro no período.</p>
            ) : null}
          </Meter>
        ) : (
          <Card className="p-6 text-sm text-muted-foreground">
            <p className="micro-label">Requisições e leituras/gravações</p>
            <p className="mt-3">
              Requisições dos Workers e linhas lidas/gravadas no D1 só saem da API de Analytics da Cloudflare. Crie um
              token em <span className="text-foreground">Cloudflare › My Profile › API Tokens › Create Token › Custom</span>{" "}
              com a permissão <span className="text-foreground">Account › Account Analytics › Read</span> (só leitura,
              nada além disso) e cole abaixo com o Account ID.
            </p>
          </Card>
        )}

        {usage ? (
          <>
            <Meter
              title="Linhas lidas (D1)"
              subtitle={`${planName}: ${formatShort(limits.rowsRead)} ${settings.plan === "free" ? "por dia" : "inclusas por mês"}`}
              used={usage.rowsRead}
              limit={limits.rowsRead}
              projected={project(usage.rowsRead, win)}
              format={formatShort}
              windowLabel={windowLabel}
            >
              <ListBox
                title="Por banco"
                rows={usage.byDatabase.map((d) => ({
                  key: d.id,
                  label: d.id,
                  hint: formatBytes(d.sizeBytes),
                  value: formatInt(d.rowsRead),
                }))}
              />
            </Meter>
            <Meter
              title="Linhas gravadas (D1)"
              subtitle={`${planName}: ${formatShort(limits.rowsWritten)} ${settings.plan === "free" ? "por dia" : "inclusas por mês"}`}
              used={usage.rowsWritten}
              limit={limits.rowsWritten}
              projected={project(usage.rowsWritten, win)}
              format={formatShort}
              windowLabel={windowLabel}
            >
              <ListBox
                title="Por banco"
                rows={usage.byDatabase.map((d) => ({
                  key: d.id,
                  label: d.id,
                  value: formatInt(d.rowsWritten),
                }))}
              />
            </Meter>
          </>
        ) : null}
      </div>

      <Card className="space-y-3 p-6">
        <p className="micro-label">Conta da Cloudflare</p>
        <UsageSettingsForm accountId={settings.accountId} hasToken={settings.hasToken} plan={settings.plan} />
        <p className="text-xs text-muted-foreground/70">
          O token fica cifrado no banco e é usado só para LER a API de Analytics. {settings.plan === "paid"
            ? "No Paid o ciclo de cobrança segue a data de renovação da assinatura; aqui o mês é o do calendário (UTC), uma aproximação. "
            : "No Free os limites zeram todo dia às 00:00 UTC (21:00 de Brasília). "}
          O número oficial fica em Cloudflare › Workers & Pages › Usage.
        </p>
      </Card>
    </div>
  );
}
