-- Relatórios (Gestor de Tráfego / Dono da Operação).
-- Metas da área: NULL = sem meta (o relatório mostra o valor observado sem
-- classificar como bom ou ruim).
alter table settings add column cpa_goal real;
alter table settings add column roas_goal real;

-- Custos operacionais por mês (equipe, ferramentas, produto, frete...).
-- Linha com amount = 0 é "cadastrado como zero"; mês SEM linha é "sem
-- informação" — o relatório mostra "saldo após mídia" em vez de lucro.
create table operation_costs (
  area_id text not null references areas(id) on delete cascade,
  month text not null,
  category text not null,
  amount real not null,
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (area_id, month, category)
);
