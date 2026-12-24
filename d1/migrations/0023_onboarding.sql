-- Primeiros passos (24/12/2026): jornada de configuração em 4 missões para área nova
-- (Oráculo/Meta, Athena/checkout, Hermes/script+UTMs, Atlas/pixel). O que dá para
-- conferir no banco (Meta, checkout, 1ª visita, 1ª venda, pixel) é calculado na hora;
-- aqui fica só o que a pessoa responde ou confirma à mão.
create table if not exists onboarding_progress (
  area_id text primary key references areas(id) on delete cascade,
  answers text,            -- JSON do quiz: { ads: [], funnel, checkout }
  manual text,             -- JSON: { utms: true, scriptSkip: true, pixelLater: true }
  dismissed_at text,       -- "Pular configuração"
  completed_at text,       -- viu a tela final
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
