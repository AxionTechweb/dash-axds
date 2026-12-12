-- Funil da oferta (Análise › Funil da oferta): o desenho do funil de cada oferta,
-- com blocos (anúncio, página, checkout, upsell...) e setas. N funis por área.
-- O desenho inteiro fica num JSON (validado no servidor); os números de cada bloco
-- são calculados na hora a partir de purchases/events_log, nada é copiado para cá.
create table if not exists offer_funnels (
  id text primary key default (lower(hex(randomblob(8)))),
  area_id text not null references areas(id) on delete cascade,
  name text not null,
  data text not null default '{"nodes":[],"edges":[]}',
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index if not exists offer_funnels_area_idx on offer_funnels (area_id, updated_at);
