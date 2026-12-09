-- Chave de API da plataforma de checkout (cifrada), para plataformas cujo
-- webhook só traz o id do cliente (Asaas: GET /customers/{id}).
alter table checkout_integrations add column api_key text;
