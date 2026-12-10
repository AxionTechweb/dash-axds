-- Uso e Limites (Operação › Uso e Limites, só admin).
-- Configuração GLOBAL da instância (linha única): conta da Cloudflare, token da
-- API de Analytics (só leitura, "Account Analytics: Read") e o plano contratado,
-- que define contra quais limites o uso é comparado. Token CIFRADO (app_encrypt).
create table if not exists cloudflare_usage_settings (
  id integer primary key default 1 check (id = 1),
  account_id text,
  api_token text,
  plan text not null default 'free' check (plan in ('free', 'paid')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
