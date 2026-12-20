-- Página de onde o visitante veio em CADA evento (document.referrer na hora do
-- evento), não só o referrer guardado no cadastro do visitante. Mostrado na
-- coluna "Veio de" do registro da API de Conversões (/visitantes).
alter table events_log add column referrer text;
alter table capi_events add column referrer text;
