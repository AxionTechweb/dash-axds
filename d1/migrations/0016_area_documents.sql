-- Operação › Contratos e NFs: contratos e notas fiscais de cada área (cliente).
-- O arquivo fica no R2 (binding DOCS, bucket privado, sem link público); aqui só
-- os metadados. Só a equipe admin vê, sobe, baixa e apaga.
create table if not exists area_documents (
  id text primary key default (lower(hex(randomblob(8)))),
  area_id text not null references areas(id) on delete cascade,
  kind text not null check (kind in ('contrato', 'nota_fiscal', 'outro')),
  title text not null,
  number text,            -- nº do contrato / da NF (opcional)
  doc_date text,          -- AAAA-MM-DD (emissão / assinatura), opcional
  amount real,            -- valor do documento (opcional)
  notes text,
  file_name text not null,
  content_type text not null,
  size_bytes integer not null,
  r2_key text not null unique,
  uploaded_by text,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index if not exists area_documents_area_idx on area_documents (area_id, kind, created_at);
