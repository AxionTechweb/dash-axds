import type { Metadata } from "next";
import Link from "next/link";

import { Card } from "@/components/ui/card";
import { getActiveArea } from "@/lib/areas";
import { getPlatform } from "@/lib/checkout/platforms";
import { getJourneysByUserIds, getVisitorJourneys, isIndecisive } from "@/lib/events";
import { getLeadSyncStatus, getMetaLeads } from "@/lib/meta/leads";
import { PeriodField } from "@/components/panel/period-field";
import { resolvePagePeriod } from "@/lib/dashboard-filters";
import { getProductTierMap, tierOf } from "@/lib/product-tiers";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { getVturbByAd } from "@/lib/vturb/metrics";

import { CsvTools } from "./csv-tools";
import { LeadsTable, SyncLeadsButton } from "./leads-table";
import { SalesTable, type SaleRow } from "./sales-table";
import { VisitorJourneyTable } from "./visitor-journey-table";

export const metadata: Metadata = { title: "Vendas" };
export const dynamic = "force-dynamic";

type SearchParams = {
  period?: string;
  from?: string;
  to?: string;
  tab?: string;
  status?: string;
  plataforma?: string;
  q?: string;
  flag?: string;
  comprou?: string;
};

/** Filtros atuais da tela como query string (o CSV exportado sai com o mesmo recorte). */
function exportQuery(params: SearchParams, tab: "compras" | "leads") {
  const keys = tab === "leads" ? ["period", "from", "to", "q", "comprou"] : ["period", "from", "to", "q", "status", "plataforma"];
  const search = new URLSearchParams({ tab });
  for (const k of keys) {
    const v = params[k as keyof SearchParams];
    if (v) search.set(k, String(v));
  }
  return search.toString();
}

function href(params: SearchParams, patch: Record<string, string>) {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...params, ...patch })) {
    if (v) search.set(k, String(v));
  }
  return `/vendas?${search.toString()}`;
}

const selectClass =
  "h-9 rounded-md border border-border bg-[hsl(var(--muted)/0.5)] px-2 text-sm";

export default async function VendasPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const tab =
    params.tab === "eventos" ? "eventos" : params.tab === "leads" ? "leads" : "compras";

  const activeArea = await getActiveArea();
  const period = await resolvePagePeriod(activeArea?.id ?? null, params);
  if (!activeArea) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">
          Crie uma área para ver as vendas.
        </p>
      </Card>
    );
  }

  const supabase = await createClient();

  return (
    <div className="space-y-4">
      <PeriodField className="max-w-md" />
      <nav className="flex gap-1 rounded-lg border border-border bg-[hsl(var(--muted)/0.4)] p-1 w-fit">
        {[
          { key: "compras", label: "Compras" },
          { key: "eventos", label: "Eventos" },
          { key: "leads", label: "Leads" },
        ].map((item) => (
          <Link
            key={item.key}
            href={href(params, { tab: item.key })}
            className={cn(
              "rounded-md px-3 py-1.5 text-sm transition-colors",
              tab === item.key
                ? "bg-[hsl(var(--primary)/0.15)] font-medium text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      {tab === "compras" ? (
        <ComprasTab
          areaId={activeArea.id}
          params={params}
          from={period.from}
          to={period.to}
          supabase={supabase}
        />
      ) : tab === "eventos" ? (
        <EventosTab
          areaId={activeArea.id}
          params={params}
          from={period.from}
          to={period.to}
        />
      ) : (
        <LeadsTab
          areaId={activeArea.id}
          params={params}
          from={period.from}
          to={period.to}
        />
      )}
    </div>
  );
}

type Supa = Awaited<ReturnType<typeof createClient>>;

async function ComprasTab({
  areaId,
  params,
  from,
  to,
  supabase,
}: {
  areaId: string;
  params: SearchParams;
  from: Date;
  to: Date;
  supabase: Supa;
}) {
  let query = supabase
    .from("purchases")
    .select(
      "id, created_at, transaction_id, produto, email, telefone, valor, moeda, status, plataforma, ad_id, match, user_id, utm_source, utm_medium, utm_campaign, utm_term, utm_content, raw_webhook",
    )
    .eq("area_id", areaId)
    .gte("created_at", from.toISOString())
    .lte("created_at", to.toISOString())
    .order("created_at", { ascending: false })
    .limit(500);

  if (params.status) query = query.eq("status", params.status);
  if (params.plataforma) query = query.eq("plataforma", params.plataforma);
  if (params.q) query = query.ilike("produto", `%${params.q}%`);

  // `query` e getVturbByAd não dependem um do outro — rodam em paralelo.
  // getJourneysByUserIds precisa dos user_id das compras, então só começa
  // depois que `query` resolve.
  const [{ data }, { byAd: vturbByAd }, tiers, { data: platformRows }] = await Promise.all([
    query,
    getVturbByAd(areaId, from, to),
    getProductTierMap(areaId),
    // Plataformas que já mandaram venda pra esta área — vira o filtro.
    supabase.from("purchases").select("plataforma").eq("area_id", areaId).limit(10_000),
  ]);
  const rows = ((data ?? []) as Omit<SaleRow, "tier">[]).map((row) => ({
    ...row,
    tier: tierOf(tiers, row.produto),
  }));
  const platforms = [
    ...new Set([
      ...(platformRows ?? []).map((r) => r.plataforma as string).filter(Boolean),
      ...(params.plataforma ? [params.plataforma] : []),
    ]),
  ]
    .map((id) => ({ id, label: getPlatform(id)?.label ?? id }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));

  const userIds = rows.map((r) => r.user_id).filter((id): id is string => Boolean(id));
  const journeysMap = await getJourneysByUserIds(areaId, userIds);
  const journeys = Object.fromEntries(journeysMap);

  // Aproximação pedida pelo usuário: a Vturb não expõe, na API pública, o %
  // assistido por COMPRADOR individual (confirmado testando ao vivo com o
  // vtid de vendas reais — a API só agrega por dia/UTM/campo, nunca por
  // visitante) — então mostra o % médio assistido do CRIATIVO que trouxe
  // aquela venda, mesmo dado já calculado pra tabela de /vturb.
  const vturbWatchByAd = Object.fromEntries(
    [...vturbByAd.entries()].map(([adId, row]) => [adId, row.avgWatchPercent]),
  );

  return (
    <>
      <form className="flex flex-wrap items-center gap-2" action="/vendas">
        <input type="hidden" name="tab" value="compras" />
        {params.period ? (
          <input type="hidden" name="period" value={params.period} />
        ) : null}

        <input
          name="q"
          defaultValue={params.q ?? ""}
          placeholder="Buscar produto..."
          aria-label="Buscar produto"
          className="h-9 min-w-44 flex-1 rounded-md border border-border bg-[hsl(var(--input)/0.35)] px-3 text-sm"
        />
        <select
          name="status"
          defaultValue={params.status ?? ""}
          aria-label="Status"
          className={selectClass}
        >
          <option value="">Todos os status</option>
          <option value="approved">Aprovada</option>
          <option value="pending">Pendente</option>
          <option value="waiting_payment">Aguardando Pagamento</option>
          <option value="abandoned">Abandono de Checkout</option>
          <option value="refunded">Reembolsada</option>
          <option value="chargeback">Chargeback</option>
          <option value="canceled">Cancelada</option>
        </select>
        <select
          name="plataforma"
          defaultValue={params.plataforma ?? ""}
          aria-label="Plataforma"
          className={selectClass}
        >
          <option value="">Todas as plataformas</option>
          {platforms.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"
        >
          Filtrar
        </button>
      </form>
      <CsvTools tab="compras" query={exportQuery(params, "compras")} />

      <Card>
        <SalesTable rows={rows} journeys={journeys} vturbWatchByAd={vturbWatchByAd} />
      </Card>
      <p className="text-[0.7rem] text-muted-foreground">
        Dados do comprador exibidos mascarados (LGPD). Clique numa linha para
        ver detalhes e o payload bruto.
      </p>
    </>
  );
}

async function EventosTab({
  areaId,
  params,
  from,
  to,
}: {
  areaId: string;
  params: SearchParams;
  from: Date;
  to: Date;
}) {
  const journeys = await getVisitorJourneys(areaId, from, to);
  const rows = params.flag === "indeciso" ? journeys.filter(isIndecisive) : journeys;
  const indecisiveCount = journeys.filter(isIndecisive).length;

  return (
    <>
      <form className="flex flex-wrap items-center gap-2" action="/vendas">
        <input type="hidden" name="tab" value="eventos" />
        {params.period ? (
          <input type="hidden" name="period" value={params.period} />
        ) : null}
        <select
          name="flag"
          defaultValue={params.flag ?? ""}
          aria-label="Filtro"
          className={selectClass}
        >
          <option value="">Todos os visitantes ({journeys.length})</option>
          <option value="indeciso">
            Indecisos — 3+ page views sem compra ({indecisiveCount})
          </option>
        </select>
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"
        >
          Filtrar
        </button>
      </form>

      <Card>
        <VisitorJourneyTable rows={rows} />
      </Card>
      <p className="text-[0.7rem] text-muted-foreground">
        Uma linha por visitante (SRC), agrupando os eventos do período. Clique
        numa linha para ver a jornada completa.
      </p>
    </>
  );
}

async function LeadsTab({
  areaId,
  params,
  from,
  to,
}: {
  areaId: string;
  params: SearchParams;
  from: Date;
  to: Date;
}) {
  const converted =
    params.comprou === "sim" ? "yes" : params.comprou === "nao" ? "no" : undefined;
  const [rows, status] = await Promise.all([
    getMetaLeads(areaId, from, to, { q: params.q, converted }),
    getLeadSyncStatus(areaId),
  ]);
  const errors = status.filter((s) => s.lastError);
  const neverSynced = status.length > 0 && status.every((s) => !s.lastRunAt);

  return (
    <>
      <form className="flex flex-wrap items-center gap-2" action="/vendas">
        <input type="hidden" name="tab" value="leads" />
        {params.period ? (
          <input type="hidden" name="period" value={params.period} />
        ) : null}
        <input
          name="q"
          defaultValue={params.q ?? ""}
          placeholder="Buscar campanha, conjunto ou anúncio..."
          aria-label="Buscar campanha, conjunto ou anúncio"
          className="h-9 min-w-44 flex-1 rounded-md border border-border bg-[hsl(var(--input)/0.35)] px-3 text-sm"
        />
        <select
          name="comprou"
          defaultValue={params.comprou ?? ""}
          aria-label="Compra"
          className={selectClass}
        >
          <option value="">Todos os leads</option>
          <option value="sim">Viraram compra</option>
          <option value="nao">Ainda não compraram</option>
        </select>
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"
        >
          Filtrar
        </button>
        <SyncLeadsButton />
      </form>
      <CsvTools tab="leads" query={exportQuery(params, "leads")} />

      {status.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Conecte uma conta de anúncio da Meta em Integrações para receber os leads de formulário.
        </p>
      ) : null}
      {errors.map((s) => (
        <p
          key={s.label}
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {s.label}: {s.lastError}
        </p>
      ))}

      <Card>
        <LeadsTable rows={rows} />
      </Card>
      <p className="text-[0.7rem] text-muted-foreground">
        Leads de formulário instantâneo da Meta, copiados de hora em hora
        {neverSynced ? " (a primeira cópia busca os últimos 30 dias)" : ""}. Dados exibidos
        mascarados (LGPD). &ldquo;Comprou&rdquo; = compra aprovada com o mesmo e-mail ou telefone depois do
        lead. Clique numa linha para ver as respostas do formulário.
      </p>
    </>
  );
}
