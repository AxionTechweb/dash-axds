import type { Metadata } from "next";

import { redirect } from "next/navigation";

import { Card } from "@/components/ui/card";
import { getAccess } from "@/lib/access";
import { getAreas } from "@/lib/areas";
import { getCurrentUser } from "@/lib/auth";
import { checkoutUrl } from "@/lib/billing/checkout-host";
import { listAccessRules } from "@/lib/billing/product-access";
import { getBillingConfig, listPlans, listSubscriptions, OVERDUE_GRACE_DAYS } from "@/lib/billing/service";
import { CHECKOUT_PLATFORMS } from "@/lib/checkout/platforms";
import { getDb } from "@/lib/db/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { InviteForm, RemoveUserButton } from "./admin-forms";
import { toggleAccessRule, togglePlan } from "./billing-actions";
import { AccessRuleForm, AsaasKeyForm, PlanForm } from "./billing-forms";

export const metadata: Metadata = { title: "Admin" };
export const dynamic = "force-dynamic";

type PanelUser = {
  id: string;
  email: string;
  lastSignIn: string | null;
  createdAt: string;
  role: string;
};

async function listPanelUsers(): Promise<PanelUser[]> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.auth.admin.listUsers({
      page: 1,
      perPage: 100,
    });
    if (error || !data) return [];

    // Papel + áreas de cada usuário (migration 0005).
    const db = await getDb();
    const roles = ((await db.prepare("SELECT id, role FROM auth_users").all()).results ??
      []) as { id: string; role: string | null }[];
    const members = ((await db
      .prepare("SELECT m.user_id, a.nome FROM area_members m JOIN areas a ON a.id = m.area_id")
      .all()).results ?? []) as { user_id: string; nome: string }[];
    const roleOf = (id: string) => {
      if (roles.find((r) => r.id === id)?.role === "admin") return "admin";
      const nomes = members.filter((m) => m.user_id === id).map((m) => m.nome);
      return nomes.length ? `cliente · ${nomes.join(", ")}` : "cliente · sem área";
    };

    return data.users.map((u) => ({
      role: roleOf(u.id),
      id: u.id,
      email: u.email ?? "—",
      lastSignIn: u.last_sign_in_at ?? null,
      createdAt: u.created_at,
    }));
  } catch {
    return [];
  }
}

export default async function AdminPage() {
  if (!(await getAccess())?.isAdmin) redirect("/dashboard");

  const [currentUser, users, areas, billing, plans, subscriptions, accessRules] = await Promise.all([
    getCurrentUser(),
    listPanelUsers(),
    getAreas(),
    getBillingConfig(),
    listPlans(),
    listSubscriptions(),
    listAccessRules(),
  ]);
  const platformOptions = CHECKOUT_PLATFORMS.map((p) => ({ id: p.id, label: p.label }));
  const areaOptions = areas.map((a) => ({ id: a.id, nome: a.nome }));
  const areaName = new Map(areas.map((a) => [a.id, a.nome]));
  const platformName = new Map(platformOptions.map((p) => [p.id, p.label]));

  const supabase = await createClient();
  const { data: auditLog } = await supabase
    .from("audit_log")
    .select("id, created_at, actor_email, action, target_type, target_id, details")
    .order("created_at", { ascending: false })
    .limit(100);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Admin</h2>
        <p className="text-sm text-muted-foreground">
          Usuários do painel, áreas e log de auditoria.
        </p>
      </div>

      <Card>
        <div className="border-b border-border p-4">
          <span className="micro-label">
            Usuários do painel
          </span>
        </div>

        <InviteForm areas={areas.map((a) => ({ id: a.id, nome: a.nome }))} />

        {users.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted-foreground">
            Não foi possível listar os usuários (verifique a chave de service
            role).
          </p>
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {users.map((user) => (
              <li
                key={user.id}
                className="flex items-center justify-between gap-3 px-4 py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm">
                    {user.email}
                    {user.id === currentUser?.id ? (
                      <span className="ml-2 rounded-full border border-primary/40 bg-[hsl(var(--primary)/0.12)] px-2 py-0.5 text-[0.62rem] text-primary">
                        você
                      </span>
                    ) : null}
                  </p>
                  <p className="font-mono text-[0.68rem] text-muted-foreground">
                    {user.role} ·{" "}
                    {user.lastSignIn
                      ? `último acesso ${new Date(user.lastSignIn).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`
                      : "nunca acessou"}
                  </p>
                </div>
                <RemoveUserButton
                  userId={user.id}
                  isSelf={user.id === currentUser?.id}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-4">
          <span className="micro-label">Cobrança (Asaas)</span>
          <span className="font-mono text-[0.68rem] text-muted-foreground">
            {billing.conectado
              ? `${billing.ambiente === "sandbox" ? "SANDBOX (teste)" : "produção"}${billing.contaNome ? ` · ${billing.contaNome}` : ""}`
              : "desligado"}
          </span>
        </div>
        <div className="space-y-6 p-4">
          <AsaasKeyForm connected={billing.conectado} />

          <div className="space-y-3">
            <span className="micro-label">Produtos</span>
            {plans.map((plan) => (
              <div key={plan.id} className="space-y-2 rounded-xl border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <a href={checkoutUrl(plan.slug)} target="_blank" className="font-mono text-primary hover:underline">
                    {checkoutUrl(plan.slug)}
                  </a>
                  <form action={togglePlan}>
                    <input type="hidden" name="id" value={plan.id} />
                    <input type="hidden" name="ativo" value={plan.ativo ? "0" : "1"} />
                    <button type="submit" className="text-muted-foreground hover:text-foreground">
                      {plan.ativo ? "ativo · desativar" : "desativado · ativar"}
                    </button>
                  </form>
                </div>
                <PlanForm plan={plan} />
              </div>
            ))}
            <div className="rounded-xl border border-dashed border-border p-3">
              <PlanForm />
            </div>
            <p className="text-[0.7rem] text-muted-foreground">
              Página com todos os produtos ativos: <a href={checkoutUrl()} target="_blank" className="font-mono text-primary hover:underline">{checkoutUrl()}</a>.
              Cobrança avulsa (cartão ou Pix). A venda entra em Vendas pelo webhook do Asaas em Integrações › Checkout.
              Link com ?utm_content=&lt;ad_id&gt;&amp;sck=&lt;visitante&gt; atribui a venda ao anúncio.
            </p>
          </div>

          <div className="space-y-3">
            <span className="micro-label">Acesso por venda de checkout</span>
            {accessRules.map((rule) => (
              <div key={rule.id} className="space-y-2 rounded-xl border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-muted-foreground">
                    {`${platformName.get(rule.plataforma) ?? rule.plataforma} · área ${areaName.get(rule.area_id) ?? "?"} · produto contém "${rule.produto}"`}
                  </span>
                  <form action={toggleAccessRule}>
                    <input type="hidden" name="id" value={rule.id} />
                    <input type="hidden" name="ativo" value={rule.ativo ? "0" : "1"} />
                    <button type="submit" className="text-muted-foreground hover:text-foreground">
                      {rule.ativo ? "ativa · desativar" : "desativada · ativar"}
                    </button>
                  </form>
                </div>
                <AccessRuleForm rule={rule} areas={areaOptions} platforms={platformOptions} />
              </div>
            ))}
            <div className="rounded-xl border border-dashed border-border p-3">
              <AccessRuleForm areas={areaOptions} platforms={platformOptions} />
            </div>
            <p className="text-[0.7rem] text-muted-foreground">
              {`Venda aprovada do produto no webhook da área escolhida (Integrações › Checkout) cria uma área nova para o comprador, um login de cliente que só vê essa área e manda o convite para o e-mail da compra. Renovação aprovada mantém o acesso; atraso de mais de ${OVERDUE_GRACE_DAYS} dias, reembolso, chargeback ou cancelamento da assinatura esconde a área até pagar de novo.`}
            </p>
          </div>

          <div className="space-y-2">
            <span className="micro-label">Assinaturas</span>
            {subscriptions.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma ainda.</p>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {subscriptions.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <p className="truncate">
                        {s.empresa || s.nome} <span className="text-muted-foreground">· {s.email}</span>
                      </p>
                      <p className="font-mono text-[0.68rem] text-muted-foreground">
                        {s.plano_nome} · R$ {s.valor.toFixed(2).replace(".", ",")} · {s.origem && s.origem !== "asaas" ? `${platformName.get(s.origem) ?? s.origem} · ` : ""}{s.forma === "cartao" ? "cartão" : "pix/boleto"}
                        {s.ambiente === "sandbox" ? " · SANDBOX" : ""} ·{" "}
                        {new Date(s.created_at).toLocaleDateString("pt-BR")}
                      </p>
                    </div>
                    <span className="font-mono text-xs">
                      {{ pending: "aguardando pagamento", active: "ativa", overdue: "atrasada", canceled: "cancelada" }[s.status] ?? s.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <div className="border-b border-border p-4">
          <span className="micro-label">
            Áreas
          </span>
        </div>
        <ul className="divide-y divide-border">
          {areas.map((area) => (
            <li
              key={area.id}
              className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
            >
              <span className="truncate">{area.nome}</span>
              <span className="font-mono text-[0.68rem] text-muted-foreground">
                criada em{" "}
                {new Date(area.created_at).toLocaleDateString("pt-BR")}
              </span>
            </li>
          ))}
        </ul>
        <p className="px-4 py-3 text-[0.7rem] text-muted-foreground">
          Criar, renomear e excluir áreas em <strong>Configurações</strong>.
        </p>
      </Card>

      <Card>
        <div className="border-b border-border p-4">
          <span className="micro-label">
            Log de auditoria
          </span>
        </div>

        {!auditLog?.length ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            Nenhum registro ainda. Escritas na Meta, execuções de regras e
            mudanças de configuração aparecem aqui.
          </p>
        ) : (
          <div className="max-h-[32rem] overflow-y-auto">
            <ul className="divide-y divide-border">
              {auditLog.map((entry) => (
                <li key={entry.id as string} className="px-4 py-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-mono text-xs text-primary">
                      {entry.action as string}
                    </span>
                    <span className="font-mono text-[0.68rem] text-muted-foreground">
                      {new Date(entry.created_at as string).toLocaleString(
                        "pt-BR",
                        { dateStyle: "short", timeStyle: "short" },
                      )}
                    </span>
                  </div>
                  <p className="truncate text-[0.7rem] text-muted-foreground">
                    {(entry.actor_email as string) ?? "sistema (cron)"}
                    {entry.target_id ? ` · ${entry.target_id as string}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </div>
  );
}
