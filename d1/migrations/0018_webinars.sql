-- Webinário (Análise › Webinário): um cadastro por webinário, por área.
-- O dash liga campanhas, leads e vendas ao webinário pela PALAVRA do nome da campanha
-- (campaign_term, sem diferenciar maiúsculas) e a página de captura pela URL.
-- Números que nenhum sistema informa ainda (comparecimento, ao vivo, pitch, replay,
-- MQL e, até a Fase 2 do WhatsApp, o grupo) são digitados pela equipe.
-- Horários em ISO UTC (a tela converte de/para Brasília).
create table if not exists webinars (
  id text primary key default (lower(hex(randomblob(8)))),
  area_id text not null references areas(id) on delete cascade,
  name text not null,
  campaign_term text not null,
  capture_url text,
  capture_start text not null,        -- AAAA-MM-DD (dia de Brasília) em que a captação começou
  live_start text,
  pitch_at text,
  live_end text,
  replay_end text,
  group_joined integer,               -- entraram no grupo (manual até a Fase 2)
  group_on_day integer,               -- estavam no grupo no dia do webinário (manual até a Fase 2)
  attendance_live integer,            -- compareceram ao vivo
  max_live integer,                   -- máximo de pessoas ao vivo ao mesmo tempo
  live_at_pitch integer,              -- ao vivo no momento do pitch
  attendance_replay integer,          -- assistiram ao replay
  mql integer,                        -- leads qualificados (time comercial)
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index if not exists webinars_area_idx on webinars (area_id, capture_start);
