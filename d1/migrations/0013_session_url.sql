-- Opção por área: o track.js mostra o id do visitante na barra de endereço
-- (?session_id=<user_id>). Útil só onde o próprio site lê esse parâmetro; nos
-- demais (ex.: páginas que levam para checkout com o próprio indexador, como o
-- sck da Cakto) só suja a URL. Nova área nasce DESLIGADA; as que já existiam
-- continuam como estavam (ligadas), para não mudar o comportamento de ninguém.
alter table settings add column show_session_id integer not null default 0;
update settings set show_session_id = 1;
