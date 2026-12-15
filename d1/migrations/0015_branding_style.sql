-- Estilo visual da instância (Branding): tema "art déco" opcional, artes de
-- fundo e frase do rodapé. Tudo configurado pelo painel — nada de marca no código.
-- Lidas/gravadas em SQL direto (src/lib/branding.ts), fora do schema gerado.
alter table branding add column style text;        -- NULL = padrão · 'deco' = art déco
alter table branding add column bg_left_url text;  -- arte de fundo junto ao menu
alter table branding add column bg_right_url text; -- arte de fundo no alto à direita
alter table branding add column footer_text text;  -- frase do rodapé (vazio = sem rodapé)
