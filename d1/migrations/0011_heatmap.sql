-- Mapa de Calor (Análise › Mapa de calor).
-- Coleta DESLIGADA por padrão, por área. Ligada, a resposta do /api/identify avisa
-- o track.js, que mede cliques, rolagem e tempo por faixa da página e manda um
-- resumo por exibição em /api/heat. Só coordenadas: nenhum texto ou elemento.
create table if not exists heatmap_settings (
  area_id text primary key references areas(id) on delete cascade,
  enabled integer not null default 0,
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Uma linha por EXIBIÇÃO de página (id gerado no navegador a cada carregamento).
-- A mesma exibição pode mandar mais de um resumo (cada vez que a aba some);
-- o upsert fica com o de maior duração. Retenção: 30 dias (cron de limpeza).
create table if not exists heat_views (
  id text primary key,
  area_id text not null references areas(id) on delete cascade,
  user_id text,
  url text not null,                      -- origem + caminho, sem query string
  device text not null check (device in ('mobile', 'desktop')),
  width integer not null,                 -- largura da janela (px)
  doc_height integer not null,            -- altura da página (px)
  depth integer not null,                 -- rolagem máxima: % da página que chegou a aparecer
  duration_s integer not null default 0,
  clicks text not null default '[]',      -- JSON [[x em milésimos da largura, y em px], ...] (até 30)
  attention text not null default '[]',   -- JSON: 20 números, segundos na tela por faixa de 5%
  ad_id text,                             -- anúncio da visita (utm_content numérico)
  checkout integer not null default 0,    -- clicou para o checkout nesta exibição
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index if not exists heat_views_area_url_idx on heat_views (area_id, url, created_at);
create index if not exists heat_views_area_created_idx on heat_views (area_id, created_at);
