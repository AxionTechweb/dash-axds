-- API de Conversões da Meta (CAPI): configuração por área e registro dos envios.
-- O rastreio (track.js → events_log) funciona igual com ou sem isto; a chave
-- `enabled` só decide se os eventos TAMBÉM saem para a Meta.

create table if not exists meta_capi_settings (
  area_id text primary key references areas(id) on delete cascade,
  enabled integer not null default 0,
  pixel_id text,
  access_token text,            -- cifrado (encryptSecret), nunca em claro
  test_event_code text,
  mirror_browser integer not null default 0,
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

create table if not exists capi_events (
  id text primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  area_id text not null references areas(id) on delete cascade,
  event_name text not null,
  event_id text not null,
  user_id text,
  transaction_id text,
  pixel_id text,
  status text not null check (status in ('pending','sent','failed')),
  attempts integer not null default 0,
  payload text,                 -- o evento como saiu (sem o token)
  error text,
  fbtrace_id text,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  sent_at text,
  unique (area_id, event_name, event_id)
);
create index if not exists capi_events_area_created_idx on capi_events (area_id, created_at);
create index if not exists capi_events_status_idx on capi_events (status, created_at);
