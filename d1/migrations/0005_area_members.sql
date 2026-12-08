-- Acesso por área (07/12/2026). Antes todo login via todas as áreas.
--   role = 'admin'   → equipe Axion: vê todas as áreas, Admin, marca, cria/apaga áreas.
--   role = 'cliente' → só as áreas em area_members (cliente que assinou pelo checkout).
-- Qualquer valor diferente de 'admin' (inclusive NULL) é tratado como cliente: na
-- dúvida, o usuário NÃO vê nada que não seja dele.
alter table auth_users add column role text;
update auth_users set role = 'admin' where role is null;

create table if not exists area_members (
  user_id text not null references auth_users(id) on delete cascade,
  area_id text not null references areas(id) on delete cascade,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (user_id, area_id)
);
create index if not exists area_members_area_idx on area_members (area_id);
