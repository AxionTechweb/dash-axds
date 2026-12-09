-- Taxa que a plataforma de checkout cobrou em cada venda (KPI "Taxa Checkout").
-- Nula quando o webhook não informa; aí o Dashboard usa a taxa configurada
-- (gateway_fee_pct / gateway_fee_fixed) como estimativa.
alter table purchases add column taxa_plataforma real;
