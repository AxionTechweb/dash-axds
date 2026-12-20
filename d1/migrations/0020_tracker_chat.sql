-- Tracker (Operação › Tracker): chat com IA sobre os dados do painel.
-- Linha única da instância: chave da API da OpenAI (cifrada, AES-GCM com a
-- ENCRYPTION_KEY do env), modelo, avatar (data URL, até ~300 KB) e liga/desliga.
-- Só o admin edita (Integrações). As conversas NÃO são guardadas no servidor.
create table if not exists tracker_settings (
  id integer primary key check (id = 1),
  enabled integer not null default 0,
  api_key text,
  model text,
  avatar text,
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
