-- Leads de formulário instantâneo da Meta (Lead Ads), copiados pela tarefa
-- /api/cron/meta-leads a partir de GET /{ad_id}/leads (permissão leads_retrieval).
-- O id é o leadgen_id da Meta: a cópia é idempotente (ON CONFLICT DO NOTHING).
-- LGPD: nome/e-mail/telefone ficam em claro só para casar o lead com compras;
-- a tela mostra tudo mascarado.

create table if not exists meta_leads (
  id text primary key,                          -- leadgen_id da Meta
  area_id text not null references areas(id) on delete cascade,
  account_id text,                              -- meta_ad_accounts.id
  ad_id text,
  ad_name text,
  adset_id text,
  adset_name text,
  campaign_id text,
  campaign_name text,
  form_id text,
  nome text,
  email text,
  telefone text,
  field_data text,                              -- JSON: [{ name, values[] }] como a Meta mandou
  lead_created_at text not null,                -- created_time do lead (ISO UTC)
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index if not exists meta_leads_area_created_idx on meta_leads (area_id, lead_created_at);
create index if not exists meta_leads_ad_idx on meta_leads (ad_id);
create index if not exists meta_leads_email_idx on meta_leads (email);

-- Estado da cópia por conta de anúncio: até onde já foi copiado e o último erro
-- (ex.: token sem leads_retrieval), mostrado na aba Leads.
create table if not exists meta_lead_sync (
  account_id text primary key,
  area_id text not null references areas(id) on delete cascade,
  synced_until text,                            -- ISO UTC; null = ainda não copiou
  last_run_at text,
  last_error text,
  leads_last_run integer not null default 0
);
