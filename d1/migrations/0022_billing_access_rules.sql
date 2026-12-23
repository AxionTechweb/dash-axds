-- Acesso ao painel por venda de um checkout (23/12/2026, PagTrust "Plano Free Hands").
-- Regra = área que recebe o webhook + plataforma + trecho do nome do produto.
-- Venda APROVADA que casa → mesma ativação do Asaas (área nova + usuário cliente +
-- convite). Reembolso, chargeback ou cancelamento da assinatura corta o acesso;
-- renovação atrasada segue a tolerância de OVERDUE_GRACE_DAYS.
create table if not exists billing_access_rules (
  id text primary key default (lower(hex(randomblob(16)))),
  area_id text not null references areas(id) on delete cascade,
  plataforma text not null,
  produto text not null,
  boas_vindas text,
  ativo integer not null default 1,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index if not exists billing_access_rules_area_idx on billing_access_rules (area_id, plataforma);

-- Assinaturas vindas de checkout reaproveitam billing_subscriptions: origem = id da
-- plataforma, asaas_subscription_id = "<plataforma>:<regra>:<e-mail>" (chave única),
-- asaas_customer_id e cpf_cnpj vazios (o webhook não precisa deles).
alter table billing_subscriptions add column origem text not null default 'asaas';
alter table billing_subscriptions add column rule_id text references billing_access_rules(id) on delete set null;
