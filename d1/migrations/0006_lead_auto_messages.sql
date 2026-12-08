-- Mensagem automática de WhatsApp (Evolution) para cada lead novo de formulário
-- instantâneo da Meta, montada a partir das respostas do formulário.
--
-- Nasce DESLIGADA. Só leads criados DEPOIS de ligar (enabled_at) recebem
-- mensagem — os leads antigos nunca são contatados por esta função.

create table if not exists lead_message_settings (
  area_id text primary key references areas(id) on delete cascade,
  enabled integer not null default 0,
  enabled_at text,              -- quando foi ligada; leads anteriores são ignorados
  template text,                -- texto com {nome} {respostas} {campanha} {conjunto} {anuncio} {data} {hora}
  fragments text not null default '{}', -- JSON { "<pergunta>": { "<resposta>": "frase" } }
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Webhook "leadgen" da Meta (tempo real). O cron de hora em hora continua
-- como rede de segurança.
create table if not exists meta_leadgen_webhook (
  area_id text primary key references areas(id) on delete cascade,
  app_id text,
  app_secret text,              -- cifrado (encryptSecret), nunca em claro
  verify_token text,            -- gerado pelo painel; vai no handshake da Meta
  last_event_at text,
  last_error text,
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Um registro por lead: é a trava que impede mensagem em dobro.
create table if not exists lead_auto_messages (
  lead_id text primary key,
  area_id text not null references areas(id) on delete cascade,
  status text not null check (status in ('sending','sent','failed','skipped')),
  reason text,
  telefone text,
  message text,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  sent_at text
);
create index if not exists lead_auto_messages_area_idx on lead_auto_messages (area_id, created_at);
