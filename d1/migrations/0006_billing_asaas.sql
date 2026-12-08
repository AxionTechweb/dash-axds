-- Checkout próprio com o Asaas (07/12/2026): assinatura mensal do painel.
-- Fluxo: /assinar/<slug> → cliente + assinatura no Asaas → 1ª fatura (invoiceUrl)
-- → webhook PAYMENT_CONFIRMED/RECEIVED → cria área + usuário cliente + convite.

-- Conta Asaas da instância (linha única). Chave cifrada (AES-GCM, ENCRYPTION_KEY);
-- do token do webhook guardamos só o SHA-256.
create table if not exists billing_settings (
  id integer primary key default 1 check (id = 1),
  api_key text,
  ambiente text check (ambiente in ('producao', 'sandbox')),
  webhook_id text,
  webhook_token_hash text,
  conta_nome text,
  erro text,
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Planos à venda (mensais). slug = endereço público /assinar/<slug>.
create table if not exists billing_plans (
  id text primary key default (lower(hex(randomblob(16)))),
  slug text not null unique,
  nome text not null,
  descricao text,
  valor real not null check (valor > 0),
  ativo integer not null default 1,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Assinaturas. status: pending (aguardando 1º pagamento), active, overdue, canceled.
create table if not exists billing_subscriptions (
  id text primary key default (lower(hex(randomblob(16)))),
  plan_id text references billing_plans(id) on delete set null,
  plano_nome text not null,
  valor real not null,
  ambiente text not null,
  nome text not null,
  empresa text,
  email text not null collate nocase,
  cpf_cnpj text not null,
  telefone text,
  forma text not null check (forma in ('cartao', 'pix_boleto')),
  asaas_customer_id text not null,
  asaas_subscription_id text not null unique,
  invoice_url text,
  status text not null default 'pending' check (status in ('pending', 'active', 'overdue', 'canceled')),
  overdue_since text,
  last_payment_at text,
  next_due_date text,
  area_id text references areas(id) on delete set null,
  user_id text references auth_users(id) on delete set null,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index if not exists billing_subscriptions_area_idx on billing_subscriptions (area_id);
create index if not exists billing_subscriptions_status_idx on billing_subscriptions (status);

-- Eventos do webhook já processados (o Asaas reenvia; processa uma vez só).
create table if not exists billing_events (
  id text primary key,
  event text not null,
  asaas_subscription_id text,
  received_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
