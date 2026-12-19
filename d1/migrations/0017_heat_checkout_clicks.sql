-- Mapa de Calor: cliques em cada botão de checkout da página.
-- JSON [[nº do botão entre os botões de checkout da página, texto do botão, destino sem query string], ...]
-- (até 10 por exibição). Só texto da própria página, nada que a pessoa digita.
alter table heat_views add column checkout_clicks text not null default '[]';
