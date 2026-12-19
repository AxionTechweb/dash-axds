-- UTMs na URL e nos links (track.js), por área: com 1, a barra de endereço e todos
-- os links/iframes da página passam a levar utm_source..utm_term (o que já está no
-- link nunca é trocado). 0 = desligado (padrão).
alter table settings add column utm_url integer not null default 0;
