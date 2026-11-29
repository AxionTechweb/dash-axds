-- Áreas de demonstração: dados fictícios no banco e respostas fictícias da
-- Meta/Vturb (src/lib/demo). Apagar a área remove a marcação junto.
create table if not exists demo_areas (
  area_id text primary key references areas(id) on delete cascade,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
