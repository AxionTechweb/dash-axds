-- O id do visitante na barra de endereço passa a ter o NOME do parâmetro por
-- área (ex.: session_id num site, sck em outro), em vez de liga/desliga.
-- NULL = não mostra. Quem estava ligado (0013) continua com session_id.
alter table settings add column session_param text;
update settings set session_param = 'session_id' where show_session_id = 1;
alter table settings drop column show_session_id;
