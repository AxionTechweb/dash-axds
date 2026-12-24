@AGENTS.md

# Painel de Tracking e Atribuição (White Label)

> Documento vivo do projeto. **Atualizar a cada fase.** Regras do Next.js 16 estão
> em `AGENTS.md` (importado acima) — leia antes de escrever código do App Router.

## O que é

Um **painel de LEITURA e análise** de tracking e atribuição de anúncios. O sistema:

- **COLETA** dados próprios: visitas, eventos e compras (webhooks Hotmart/Kiwify).
- **LÊ** insights e hierarquia de campanhas da Meta Ads (leitura de dados + escrita de
  *gestão*: status/orçamento das campanhas, e **criação/duplicação de campanhas** em
  `/campanhas/nova`, sempre PAUSADA por padrão e com confirmação para ativar).
- **NÃO ENVIA** nenhum evento de conversão para fora: **sem** Conversions API da Meta e
  **sem** Measurement Protocol do GA4. Nunca adicionar envio de conversões.

## White Label (o repositório é um template)

- Distribuído como template **single-tenant**: cada pessoa clona, sobe o próprio
  Supabase + Vercel e configura as próprias credenciais **pelo painel**. Cada deploy é
  uma instância independente. **Não é SaaS multi-tenant** — não complicar a RLS por isso.
- **ZERO HARDCODE**: nenhuma credencial, ID de conta, domínio, e-mail ou nome de marca
  fixo no código. O que é da instância vem de **env** (só infra) ou do **painel**
  (credenciais + branding). Nenhum dado real/de teste commitado.
- **Branding** configurável pelo painel (tabela `branding`, global da instância):
  product_name, logo claro/escuro, favicon, override opcional da cor primária. Defaults
  **neutros** no repo (product_name = "Dashboard").
- **Migrations versionadas** (`supabase/migrations`, via Supabase CLI) — schema 100%
  reproduzível em qualquer projeto Supabase novo. Alternativa sem CLI:
  `supabase/setup.sql` (dump das migrations na ordem, para colar no SQL Editor) +
  `supabase/validacao.sql` (confere o resultado). **Ao criar uma migration nova,
  regenere o `setup.sql`.** Seed **opcional** (script separado, nunca automático).

## Stack e versões (estáveis; docs conferidas em 2026-07)

| Item | Versão | Doc |
|---|---|---|
| Next.js (App Router, Turbopack) | 16.2.10 | https://nextjs.org/docs |
| React | 19.2.4 | https://react.dev |
| Tailwind CSS | v4 (config em CSS, `@theme`) | https://tailwindcss.com/docs |
| @supabase/ssr | 0.12.x | https://supabase.com/docs/guides/auth/server-side/nextjs |
| @supabase/supabase-js | 2.110.x | https://supabase.com/docs |
| Supabase CLI (devDep) | 2.109.x | https://supabase.com/docs/guides/cli |
| Meta Graph + Marketing API | **v25.0** | https://developers.facebook.com/docs/graph-api/changelog |
| zod | 4.x · nanoid 5.x | — |

- **Sempre usar a versão estável mais recente** e conferir a doc oficial atual antes de
  integrar cada plataforma.
- A versão da Graph/Marketing API fica numa **constante única** (`META_API_VERSION`) —
  criar em `src/lib/meta/config.ts` na Fase 5. Base: `https://graph.facebook.com/${META_API_VERSION}`.
- **A conferir na fase respectiva:** Kiwify `sck` vs `s1` (Fase 4, doc oficial da Kiwify);
  reenvio das 2 imagens de referência antes das Fases 5/6.

## Regras de arquitetura (não violar)

### Identidade
- `user_id` = ID **ANÔNIMO do visitante** (nanoid, ver `src/lib/ids.ts`). **Sem** relação
  com `auth.users`, **sem** FK para `auth.users`, **fora** da RLS. Compacto/URL-safe,
  compatível com o `sck` da Hotmart.
- A RLS do painel é single-tenant: **LEITURA só por usuário autenticado**; **ESCRITA só
  no servidor** (service_role, que faz bypass de RLS). Signup público **OFF** (configurar
  no dashboard do Supabase — item do checklist de fechamento).

### Áreas (workspaces)
- Quase toda tabela tem `area_id` (indexado). Branding é **global** da instância. O painel
  inteiro filtra pela área ativa. Endpoints públicos identificam a área por token/parâmetro.

### Acesso por área (D1, migration 0005, dez/2026)
- `auth_users.role`: `'admin'` = equipe (todas as áreas, Admin, Branding, criar/apagar áreas).
  Qualquer outro valor (inclusive NULL) = **cliente**, que só vê as áreas de `area_members`.
- `src/lib/access.ts` (`getAccess`, `canAccessArea`, `isAdmin`) é a fonte. `getAreas()` já
  filtra, então `getActiveArea()` nunca devolve área alheia (cookie forjado cai na 1ª permitida).
- **Toda action que recebe id do form** (update/delete por `id`) tem que filtrar também por
  `area_id` da área ativa. Rota que recebe `area` por parâmetro usa `canAccessArea`.
- Push (`sendPush(payload, areaId)`) vai só para admins + clientes da área.

### Assinatura (checkout próprio Asaas, migration 0006)
- **11/12/2026: o checkout público virou COMPRA AVULSA de produto** (pedido do Gustavo): `/assinar`
  (produtos = `billing_plans`) e `/assinar/<slug>` → `startPayment` cria cliente + cobrança única
  (`POST /payments`, `CREDIT_CARD` ou `PIX`) e manda para o `invoiceUrl`. Não cria área nem login.
  A venda entra em Vendas pelo webhook de Integrações › Checkout (Asaas). `?utm_content=<ad_id>&sck=<visitante>`
  no link vai para o `externalReference` (atribuição). `startSubscription` e a ativação abaixo ficaram
  no código, sem uso pelo formulário.
- (Antes) assinatura mensal: cartão = `CREDIT_CARD` (cobra sozinho); Pix/boleto = `UNDEFINED`.
- Webhook `/api/billing/asaas` (header `asaas-access-token`, só o hash fica no banco; criado
  sozinho ao colar a chave no Admin). 1º pagamento → cria área + usuário `cliente` + convite.
  Atraso > 5 dias (`OVERDUE_GRACE_DAYS`) ou cancelamento esconde a área do cliente; pagou, volta.
- Lógica em `src/lib/billing/{asaas,service}.ts`; Admin › Cobrança (chave, planos, assinaturas).
- **Acesso por venda de checkout** (migration 0022, 23/12/2026, PagTrust "Plano Free Hands" na área DEV): regra em
  Admin › Cobrança = área que recebe o webhook + plataforma + trecho do nome do produto (+ e-mail de boas-vindas opcional,
  texto do painel). O webhook genérico de compra chama `applySaleAccess` (`src/lib/billing/product-access.ts`, sinal puro em
  `product-access-model.ts`) depois de gravar a venda: aprovada → mesma `activate` do Asaas (área + cliente + convite);
  reembolso/chargeback/`SUBSCRIPTION_CANCELLATION` → `canceled`; `DELAYED`/`OVERDUE` → `overdue` (tolerância de
  `OVERDUE_GRACE_DAYS`); pendente/recusada não mexe. Reaproveita `billing_subscriptions` (`origem` = plataforma,
  `asaas_subscription_id` = `<plataforma>:<regra>:<e-mail>`, cpf/customer vazios). Payload da PagTrust ainda não conferido
  com venda real (formato Hotmart).

### Segredos e criptografia
- Em **env**, só infra: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
  `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY`, `SETUP_TOKEN`, `CRON_SECRET`. Nada
  sensível com `NEXT_PUBLIC_` além da URL/anon. Ver `.env.example` e `src/lib/env.ts`.
- Segredos de integração (hottok, token Kiwify, ads_token) são **cifrados** com pgcrypto
  usando `ENCRYPTION_KEY` (que vive **só no env**, nunca no banco). Ciphertext guardado
  como **TEXT base64**. Cifra/decifra via `app_encrypt`/`app_decrypt` (SQL), com EXECUTE
  liberado **só ao service_role** — decifra acontece **só no servidor**. Helper TS:
  `src/lib/crypto.ts`.
- `service_role`/secret **só no servidor** (`src/lib/supabase/admin.ts`, com `server-only`).

### Endpoints públicos (captura/webhooks)
- Validar entrada com **zod**; **rate limiting em Postgres** (`src/lib/rate-limit.ts` →
  função `rate_limit_hit`), nunca em memória; **CORS** pelos `allowed_origins` da área.
- Webhooks validam pelo mecanismo **NATIVO** de cada plataforma (hottok / assinatura HMAC),
  não por token em URL.

## LGPD — dados pessoais em claro (minimização)

Guardamos em claro **apenas o necessário para o match** de compra ao visitante:
- `visitors`: `email`, `telefone`, `nome` — usados para casar a venda quando o `user_id`
  não veio no webhook, e para exibir (mascarado) na tela de Vendas.
- `purchases`: `email`, `telefone` — vêm do webhook da plataforma; necessários para o match
  e conciliação financeira.
- `ip` e `user_agent` (visitors) e `ip` (events_log): atribuição/geo e antifraude básica.
- `raw_webhook` (purchases): payload bruto para auditoria (pode conter PII do comprador).
- `meta_leads` (D1): nome, e-mail, telefone e respostas dos **leads de formulário
  instantâneo da Meta**, lidos com `leads_retrieval`. Servem para mostrar o lead na aba
  Leads de /vendas (mascarado) e casar com compra aprovada por e-mail/telefone.
- `meta_leads` também recebe os envios do **formulário do site** (`tracker.lead` com `lead`, id `site-…`,
  `src/lib/site-leads.ts`): nome, e-mail, telefone e as respostas do formulário. Entram na aba Leads e na
  mesma mensagem automática. Só de navegador (Origin permitida), até 5/h por IP e 60/h por área.
- `lead_auto_messages` (D1): telefone e texto da mensagem automática enviada a cada lead
  (trava anti-duplicidade e registro do que saiu).

- `area_documents` + R2 `dash-axds-docs` (Operação › Contratos e NFs): contratos e notas fiscais dos
  clientes, enviados pela equipe. Podem conter CPF/CNPJ, endereço e valores — por isso só admin vê/baixa,
  o bucket é privado (sem URL pública) e envio/exclusão vão para o `audit_log`.

Não coletamos mais do que isso. Exibição na UI é **mascarada**. GEO vem dos headers da
Vercel (país/estado/cidade), sem provedor externo. Nenhum dado é enviado a plataformas
externas por este sistema, **com uma exceção decidida em 19/12/2026: o Tracker** (chat com IA,
abaixo) manda à OpenAI só números, nomes de campanha/anúncio/produto e contatos **mascarados**
(`maskEmail`/`maskPhone`) — nunca nome, e-mail ou telefone em claro. Nasce desligado.

## Modelo de dados

Migrations em `supabase/migrations/`:
- `..120000_extensions_and_functions.sql` — pgcrypto, `set_updated_at`, `app_encrypt`/`app_decrypt`.
- `..120100_tables.sql` — todas as tabelas + índices + triggers.
- `..120200_rate_limit.sql` — `rate_limit_counters` + `rate_limit_hit` + `rate_limit_cleanup`.
- `..120300_rls.sql` — RLS em todas as tabelas + policies (SELECT authenticated) + grants.
- `..(0722)120000_capture.sql` — `areas.public_token` + RPCs `identify_visitor` e `log_event`.
- `..(0722)130000_realtime.sql` — publica `purchases` no Realtime (feed do Dashboard).

Tabelas: `areas`, `branding` (global, linha única), `settings` (1/área), `meta_ad_accounts`
(N/área), `visitors`, `events_log`, `purchases` (`ad_id` em coluna própria; `transaction_id`
único; status interno unificado), `automation_rules`, `rule_executions`, `audit_log`,
`rate_limit_counters`. Índices por `area_id`, `user_id`, `ad_id`, `event_name`, `created_at`.

**Status interno de compra** (unificado): `approved`, `pending`, `refunded`, `chargeback`,
`canceled`.

**Plataformas de checkout**: `hotmart`, `kiwify`, `kirvano`, `perfectpay`, `ticto`,
`cakto`, `greenn`, `payt`, `asaas`, `btg` (e outras do registro). A lista vive em `src/lib/checkout/platforms.ts`
(`PLATFORM_IDS`) e é espelhada no check de `purchases.plataforma` — **os dois precisam
andar juntos**.

**Confirmadas com payload real** (`confirmed: true`): `hotmart`, `kiwify`, `kirvano`,
`perfectpay`. **Parciais** (`confirmed: false`, estrutura conhecida mas com um ponto em
aberto): `ticto` (ad_id não visto num payload com anúncio), `cakto` (envelope `{secret, event, data}` e
secret no CORPO conferidos na doc oficial em 2026-12; falta uma venda real — antes lia o header
`X-Cakto-Signature`, que é HMAC, e dava 401 em tudo), `greenn` (header de auth não verificado),
`payt` (payload real recebido e auth confirmada pela doc oficial — `integration_key` no
corpo —, mas só o status `paid` foi observado; os demais status vêm da documentação, não
de um payload, e a autenticação ainda não foi testada por um webhook de verdade nesta
instalação). O registro guarda por plataforma: `amountInCents` (Kiwify, Ticto e PayT =
centavos; resto = reais), `adIdSegment` (desmonte de campo composto tipo
`sck`/`utm_perfect`/`utm_content` da PayT), `placeholders` (a Ticto manda `"Não
Informado"`), `metaArray` (a Greenn manda o rastreio num array `saleMetas`). O parser de
moeda (`parseMoney`) lê `"R$ 169,80"` da Kirvano.

**Asaas** (`confirmed: false`, montado pela doc oficial): o webhook de cobrança traz só
`payment.customer`, então a integração guarda também a **chave de API** (cifrada, coluna
`checkout_integrations.api_key`) e a rota busca nome/e-mail/telefone/estado em
`GET /v3/customers/{id}` (`src/lib/checkout/asaas-customer.ts`, só leitura). Atribuição só
quando quem cria a cobrança preenche `externalReference` com o ad_id ou com uma query string
(`utm_content=<ad_id>&sck=<visitante>`), desmontada em `_ref.*` (`refQuery`). Link de pagamento
do painel do Asaas não leva rastreio. Taxa = `value − netValue` (`paths.netValue`).

**BTG Pactual Empresas** (`btg`, `confirmed: false`, montado pela doc oficial em developers.empresas.btgpactual.com,
22/12/2026; o BTG não tem sandbox de webhook): recebe **Pix recebido** — `transactions.credit` com `data.type = Pix`
(escopo `accounts.readonly`) e `instant-collection.paid` (Pix Cobrança, escopo `pix-cash-in`). Outros eventos (débito,
saldo, TED) respondem 200 `ignored` (`acceptOnly` no registro). Auth: `Authorization: Bearer <webhook secret>` do app do
BTG. Valor: a doc mostra centavos na agência 50 e reais na agência 1 (`centsUnless` olha `data.accountId`) — conferir com
um Pix real. Cada Pix vira venda aprovada `PIX`, sem e-mail nem ad_id, e **não** vai para a CAPI (`skipConversionsApi`).
O BTG só manda eventos dos escopos que passaram por um fluxo de geração de token no app.

Segredos de webhook ficam em `checkout_integrations` (PK `area_id`+`plataforma`,
`secret` cifrado). Antes eram duas colunas em `settings` (`hotmart_hottok`,
`kiwify_webhook_token`), que não escalavam — a migration `..140000_checkout_platforms.sql`
migra os dados e remove as colunas.

## Captura (Fase 3) — OPCIONAL

> **A captura própria não é o caminho padrão.** O modo suportado de origem é: um
> **código de rastreio externo** (que já roda no site do usuário) leva as UTMs até o
> link do checkout, e o painel lê tudo do **payload do webhook**. Ver
> "Atribuição por anúncio" abaixo.
>
> O snippet continua no repo (`public/track.js` e as rotas `/api/identify` e
> `/api/event` seguem funcionando), mas **saiu da tela de Integrações** — ela agora
> tem só Meta e Checkout. Ele só acrescenta o que o webhook não tem:
> `initiate_checkout`, `page_view`, funil e a aba Eventos. **Nada da atribuição por
> anúncio depende dele.** Sem snippet, `purchases.match` fica `none` — é o esperado,
> não é falha.

- **Snippet**: `public/track.js`, embutido nas landing pages com o token público da área:
  `<script src="https://SEU-PAINEL/track.js" data-area="TOKEN" defer></script>`.
  Gera/lê o `user_id` (cookie first-party `_tuid` + localStorage), captura UTMs/referrer,
  chama `/api/identify` e `/api/event`, e **decora** links de checkout e WhatsApp.
- **`areas.public_token`**: identifica a área nos endpoints públicos. Fica **visível** no
  fonte da landing page — **não é segredo**. A proteção real é **CORS (`allowed_origins`
  da área) + rate limit**. Nunca usar esse token para autorizar escrita privilegiada.
- **Sem preflight**: o snippet envia `Content-Type: text/plain`, o que evita o OPTIONS
  do CORS. O servidor faz o parse do JSON mesmo assim. `OPTIONS` continua implementado
  (token via `?a=`) para quem preferir `application/json`.
- **CORS**: `allowed_origins` **vazio nega tudo** (estado "ainda não configurado") e o erro
  é explícito no corpo da resposta. Requisição sem header `Origin` (server-to-server) passa,
  protegida por token + rate limit. Suporta curinga `*.exemplo.com`.
- **Id do visitante na URL** (`markPage`, `?<param>=<user_id>`): nome do parâmetro por área em
  `settings.session_param` (migration 0014; NULL = não mostra; ex.: `session_id`, `sck`), em Configurações ›
  Origens permitidas. O `/api/identify` responde `sessionParam`. Área nova nasce sem. Checkouts recebem o id
  pelo indexador PRÓPRIO, sempre: Hotmart/Kiwify/Cakto no `sck` (Cakto também `utm_content` = ad_id).
- **UTMs na URL e em todos os links** (`settings.utm_url`, migration 0019, nasce desligado; Configurações › Origens
  permitidas): o `/api/identify` responde `utmUrl` e o `track.js` guarda em localStorage (`_tutmurl`) para as próximas
  páginas já saírem marcadas. Barra de endereço (só se a URL chegou sem UTMs) + todos os `<a>`/iframes http(s) ganham as
  UTMs que faltam: URL → última chegada guardada → UTMs do referrer → `utm_source` = host do referrer ou `direto`. Valor
  já presente nunca é trocado; sem `src` empacotado (a Hotmart usa `src` para o ad_id). O `utm_source` preenchido pelo
  script (`_tutmfill`) e `organico`/`direto` vindos na URL não sobrescrevem a origem de anúncio guardada.
- **UTMs = last touch**: valor novo sobrescreve, valor nulo **nunca apaga** o anterior
  (`coalesce` nas RPCs). Assim, navegação interna sem UTM não perde a origem da visita.
- **IP/user-agent/GEO vêm do SERVIDOR** (headers `x-forwarded-for`, `x-vercel-ip-*`),
  nunca do que o cliente enviar.
- Rate limit: `identify` 120/min e `event` 300/min, por área + IP.
- **Robôs não viram visita** (`src/lib/bots.ts`, puro): `identify`, `event` e `heat` respondem
  `{ok:true, ignored:"bot"}` sem gravar (e sem PageView para a CAPI) quando o user-agent é de robô, o ASN
  da Cloudflare é de centro de dados/nuvem (Meta, AWS, Google, Azure…) ou o IP é da Meta (2a03:2880::/32 e
  faixas IPv4). É a Meta abrindo o link do anúncio para revisar. `identify` com e-mail/telefone/formulário
  passa mesmo assim (lead atrás de VPN não se perde).
- **Metadados cortados, nunca recusados** (`clippedText`/`metaCookie` em `src/lib/capture.ts`): UTMs e URLs
  são cortadas no limite; `_fbc`/`_fbp` até 1024 caracteres (acima vira null). Antes o `_fbc` com mais de
  128 recusava o evento inteiro — e o fbclid do Instagram passa disso, então quase toda visita de anúncio
  perdia o page_view.

## Atribuição por anúncio (ad_id) — sempre por ID exato

- Anúncios usam `utm_content={{ad.id}}`. **Um código de rastreio externo** (fora deste
  projeto) propaga o `ad_id` para o checkout. O parâmetro de cada plataforma está no
  registro (`trackingParam`): **Hotmart via `xcod`**, demais via `utm_content`.
  Webhooks extraem e gravam em `purchases.ad_id` (**validar formato numérico**).
- **Hotmart: o `ad_id` chega em `origin.xcod`, NÃO em `origin.src`** — confirmado nesta
  instalação, e chega **limpo** (só os dígitos do `{{ad.id}}`). O `src` continua nos
  candidatos, mas como alternativa.
- **Ordem de precedência do `ad_id`**: campos nativos do webhook (na ordem de
  `paths.adId`) → `utm.content` extraída do payload → última posição do pacote por pipe
  → `utm_content` do visitor casado (só existe com o snippet opcional ligado).
- **`pickAdId` percorre TODOS os candidatos** até achar um id válido, em vez de parar no
  primeiro caminho preenchido. Sem isso, um `src=organico` esconderia o `xcod` que tem o
  id de verdade.
- **Campos compostos** (rede de segurança, não acionada nesta instalação): `extractAdId`
  desmonta valores com vários ids num campo só (`"1727809035401_17302278327851"`,
  separadores `_ | - , ; : /`) e escolhe o pedaço pelo `adIdSegment` da plataforma
  (`last` por padrão, também `first` e `longest`). Com um id limpo — o caso daqui — esse
  caminho nem é acionado.
- **UTMs e GEO vêm do próprio webhook** (`PurchaseInput.utm` / `.geo` em
  `src/lib/webhooks/common.ts`), com o visitante apenas como fallback. É isso que faz a
  atribuição funcionar sem nada instalado na landing page. Metadados são **clipados**,
  nunca rejeitados — descartar uma venda por uma UTM comprida seria pior. País só é
  aceito em ISO alpha-2 (`normalizeCountry`), para casar com o formato da Vercel e não
  quebrar o rótulo da tela de regiões.
- Cruzamento com a Meta **sempre por ID** (nunca por nome). Hierarquia campanha→conjunto→
  anúncio vem da Ads API a partir do `ad_id` (com cache).
- Vinculação cross-domain: `user_id` viaja na URL do checkout como `sck` (Hotmart) e em
  links de WhatsApp. No webhook, casar por `user_id`; se faltar, por email/telefone.

## Webhooks de compra (Fase 4)

- **Rota única e genérica**: `/api/webhook/<plataforma>?a=<public_token>`, dirigida pelo
  **registro** em `src/lib/checkout/platforms.ts`. Adicionar plataforma = adicionar uma
  entrada no registro; **não se escreve rota nova**.
- Cada entrada declara: modo de autenticação (`header-token` / `body-token` / `hmac`),
  caminhos candidatos de cada campo, mapa de status, se o valor vem em centavos, qual
  parâmetro leva o `ad_id`, os passos de conexão e as ressalvas.
- **O token na URL só ROTEIA** para a área. A **autenticação** é sempre pelo mecanismo
  nativo da plataforma, sempre em tempo constante. Por isso a área é resolvida antes da
  assinatura — é dela que vem o segredo.
- `ad_id` só é aceito se **numérico** (`^\d{5,25}$`). Precedência: campo nativo →
  `utm_content` → última posição do pacote por pipe → `utm_content` do visitante casado.
- **Pacote por pipe** (`pipedTrackingOrder`): alguns rastreadores externos empacotam as
  UTMs num campo só (`sck = "ig|social|bio|null|null"`). Quando declarado, o campo é
  desempacotado e **não** é tratado como id de visitante.
- **Match** do visitante, nesta ordem: `user_id` (sck) → e-mail → telefone (últimos
  dígitos). O como fica gravado em `purchases.match` (`user_id`/`email`/`telefone`/`none`).
- **UPSERT idempotente** por `transaction_id`; `raw_webhook` **sempre** salvo, inclusive
  quando um campo não é extraído — é o que permite corrigir os caminhos depois sem perder
  dado.
- Status desconhecido vira `pending` — **nunca** descartamos uma venda.
- Valor: só divide por 100 quando a plataforma **declara** `amountInCents: true`. Com
  `"unknown"`, usa como está — de propósito: um valor 100× menor passaria despercebido.
- Helpers puros de parsing em `src/lib/webhooks/parse.ts` (sem `server-only`, testáveis).

### `confirmed` — o campo mais importante do registro
`confirmed: true` em **hotmart, kiwify, kirvano, perfectpay** (verificadas contra payload
real). `false` em **ticto, cakto, greenn, payt** — estrutura conhecida, mas com um ponto
em aberto (ad_id sem exemplo com anúncio / venda real da Cakto / header de auth / status
além de `paid` não observados). A UI avisa isso em cada uma. Quando a autenticação falha
numa plataforma não confirmada, a rota registra no log os **nomes** dos headers
recebidos (nunca os valores) para revelar qual delas a plataforma realmente usa — mas a
PayT autentica pelo **corpo** (`integration_key`), não por header, então esse log não
ajuda a diagnosticá-la; um 401 nela quer dizer que a chave colada no painel não bate com
a da conta PayT.

**Ao confirmar uma plataforma com venda real:** ajuste os caminhos no registro, vire
`confirmed: true`, fixe `amountInCents` e remova as ressalvas resolvidas.

## Meta Ads — leitura de insights (Fase 5)

- `META_API_VERSION` em `src/lib/meta/config.ts` é a **constante única** (hoje `v25.0`).
- **Rate limit conservador** (20 req/min por conta) usando o mesmo `rate_limit_hit` do
  Postgres — bem abaixo do limite da Meta, de propósito.
- **Cache com refetch de períodos recentes**: a atribuição da Meta é **retroativa**, então
  períodos que tocam os últimos 3 dias revalidam a cada 5 min e períodos fechados a cada
  24 h (`META_CACHE`).
- Uma chamada com `time_increment=1` serve ao total **e** à série diária do gráfico.
- Falha na Meta **nunca derruba o painel**: retorna zeros + mensagem, e os dados próprios
  continuam sendo exibidos.
- **Leads de formulário (Lead Ads):** coluna "Leads Formulário" em /campanhas soma
  `onsite_conversion.lead_grouped` (ou `leadgen_grouped`, nunca os dois; nunca `lead`,
  que mistura o pixel). A aba **Leads** de /vendas lista cada lead: `/api/cron/meta-leads`
  (de hora em hora, minuto 15) lê os anúncios com lead no período e chama `GET /{ad_id}/leads` com
  `time_created`, gravando em `meta_leads` (idempotente pelo leadgen_id; `meta_lead_sync`
  guarda até onde copiou e o último erro). Exige `leads_retrieval` + acesso à Página no
  token da conta. Código em `src/lib/meta/leads.ts` e `lead-fields.ts` (parser puro).
- **Mensagem automática para leads** (card em Integrações): cada lead NOVO de formulário
  recebe uma mensagem de WhatsApp pela Evolution, montada com o texto-base + uma frase por
  resposta (`lead_message_settings`, tudo editado no painel — nenhuma frase no código;
  compositor puro em `src/lib/meta/lead-message.ts`). Nasce **DESLIGADA**; só leads criados
  depois de ligar (`enabled_at`) e com menos de 24 h; respeita `wa_optouts`; trava de 1
  mensagem por lead em `lead_auto_messages`. Gatilhos: webhook `leadgen` da Meta
  (`/api/webhook/meta-leads?a=<public_token>`, handshake por verify token + assinatura
  `X-Hub-Signature-256` com o App Secret cifrado em `meta_leadgen_webhook`) e, como rede de
  segurança, o cron de hora em hora. O app da Meta precisa estar **Live**; o token precisa de
  `leads_retrieval`, `pages_show_list` e `pages_manage_metadata`.

## Relatórios (/relatorios) — Gestor de Tráfego e Dono da Operação

- Cálculo puro em `src/lib/reports/calc.ts` (fórmulas, finanças, canais, agregação, atenção,
  ranking) e `build.ts`; carga em `data.ts` (vendas via D1, Meta via `getAreaInsights` +
  `getMetaEntities("ad")`); CSV em `csv.ts` + `/api/relatorios/export` (área sempre a da sessão).
- Indicadores dos TOTAIS do período; `null` = indisponível ("—"), nunca zero. Um pedido conta uma
  vez (transaction_id). Período fechado em dias de Brasília (`resolveReportPeriod`) — o resto do
  painel usa `resolvePeriod`, que fecha o dia em UTC.
- Receita líquida = bruta − imposto − taxas de checkout (real `taxa_plataforma` ou estimativa do
  gateway). Lucro = líquida − mídia − `operation_costs` (por mês, rateado pelos dias). Mês sem linha
  em `operation_costs` = sem informação → "Saldo após mídia"; linha com 0 = cadastrado como zero.
- Metas `settings.cpa_goal` / `roas_goal` (NULL = sem meta, não classifica). Migration `0009_reports`.
- Criativo agrupa só por `creative.id` da Meta. Cliques = `inline_link_clicks`.

## Vendas — exportar/importar CSV (Compras e Leads)

- `src/lib/csv.ts` (puro: `;`, vírgula decimal, BOM; lê `;` `,` ou tab) + `src/lib/sales-io.ts`.
- Exportar: `/api/vendas/export?tab=compras|leads` com os MESMOS filtros da tela, sem o limite da
  tabela (até 20 mil linhas); `&modelo=1` = modelo vazio. Área sempre a da sessão.
- Importar: action `importSalesCsv` (≤ 2 MB / 5.000 linhas). **Só acrescenta** — transação/lead que já
  existe é pulado, nunca sobrescrito. Compra importada: `match='none'`, `raw_webhook={"fonte":"importação CSV"}`,
  sem CAPI/WhatsApp/push. Lead importado ganha trava `lead_auto_messages` = `skipped` (nunca recebe a
  mensagem automática); sem ID, o id é `csv-<hash>` de área+contato+data (reimportar não duplica).
- LGPD: o CSV exportado traz e-mail/telefone **em claro** (a tela mascara); exportar e importar ficam
  em `audit_log` (`sales.csv_export` / `sales.csv_import`).

## Uso e Limites (/uso, Operação, só admin) — Cloudflare

- Adaptação da feature da versão 3.0 (lá era Supabase + Vercel). Limites da doc oficial em
  `src/lib/usage/limits.ts` (puro): Workers Free 100 mil req/dia · Paid 10 mi/mês; D1 Free 5 mi lidas e
  100 mil gravadas/dia, 500 MB por banco · Paid 25 bi lidas e 50 mi gravadas/mês, 10 GB por banco, 5 GB inclusos.
- **Sem token:** tamanho do banco (`meta.size_after`) e linhas aproximadas por tabela
  (`(SELECT max(rowid)) - (SELECT min(rowid))` em subconsultas separadas = 2 linhas lidas; juntas varrem tudo).
- **Com token** (Account Analytics: Read, cifrado em `cloudflare_usage_settings`, migration 0010, linha única
  global): GraphQL `workersInvocationsAdaptive` + `d1AnalyticsAdaptiveGroups` + `d1StorageAdaptiveGroups`,
  da CONTA inteira (os limites são por conta). Plano escolhido no painel; Free = janela do dia UTC,
  Paid = mês do calendário UTC (aproximação do ciclo de cobrança). Só leitura.

## Mapa de Calor (/mapa-de-calor) e Visitantes (/visitantes)

- Adaptados da versão 3.0. **Ambos dependem do `track.js`** (captura opcional): sem ele ficam vazios.
- **Mapa de Calor** (migration `0011_heatmap`): nasce **DESLIGADO** por área (`heatmap_settings`, botão na
  página, `audit_log` `heatmap.enable/disable`). Ligado, o `/api/identify` responde `heat: true` e o
  `track.js` (`startHeat`) manda um resumo por exibição para `/api/heat?a=<token>` (sendBeacon text/plain,
  a cada 5 s e ao sair): até 30 cliques `[x‰ da largura, y px]`, profundidade, tempo e 20 faixas de atenção.
  Sem teclas, textos digitados ou gravação de tela. Clique em botão de checkout (mesma regra do IC, sem ajuda/reembolso)
  também guarda `[nº do botão na página, texto do botão, destino sem query, % da página onde ele está]` em `heat_views.checkout_clicks` (migration 0017,
  até 10 por exibição) e manda o resumo na hora; o quadro "Visitas medidas" mostra cliques e % das visitas por botão. 1 linha por exibição (`heat_views`, upsert pelo id; resumo mais curto
  é ignorado), retenção 30 dias no cron de limpeza. Rate limit 120/min por área+IP, CORS da área.
- Página = origem+caminho sem query (`pageKey`); aparelho por largura (< 768 = celular). Contas puras em
  `src/lib/heatmap/calc.ts`; a página analisada aparece num iframe `sandbox=""` (sem scripts, a visita do painel
  não conta). Engajamento por anúncio = visitas com `utm_content` numérico, nome do anúncio vindo da Meta.
- **Visitantes**: só leitura de `events_log` (page_view / initiate_checkout), `visitors` (referrer/UTM de fallback)
  e `purchases` aprovadas. Tudo em visitantes únicos; "compraram" = venda aprovada cujo `user_id` é de um visitante
  do período. Dias em UTC, como o resto do painel. Contas puras em `src/lib/visitors/calc.ts`.

## Dashboard — filtros do Resumo

- Barra no topo do /dashboard (`dashboard/filters.tsx`): período (Máximo, Hoje, Ontem, 7 dias, Esse mês, Mês passado,
  Personalizado — `resolveDashboardPeriod`), conta de anúncio, fonte (utm_source), plataforma, produto; "Mais filtros":
  campanha (utm_campaign), status, método. Tudo na URL (`conta`, `fonte`, `plataforma`, `produto`, `campanha`, `status`,
  `metodo`), lido por `parseDashFilters` (`src/lib/dashboard-filters-model.ts`, puro).
- Conta filtra o gasto da Meta e as vendas cujo ad_id é de anúncio dela com entrega no período. Os outros filtros valem
  só para as vendas; o gasto continua o total (decisão do dono, 22/12/2026) e a tela avisa que ROAS/CPA ficam aproximados.
- "Período de visualização" (`components/panel/period-field.tsx` + `resolvePagePeriod`) também em /campanhas e /vendas
  (e na exportação de Vendas). O seletor do header some nessas telas e na /visao-geral, que têm o próprio.

## Primeiros passos (/primeiros-passos, 1º item do menu)

- Jornada de configuração gamificada para área nova (24/12/2026), inspirada no onboarding de um concorrente mas com 4
  personagens (artes do dono em `public/onboarding/`): **Oráculo** (Meta: token + contas), **Athena** (checkout: webhook +
  1ª venda), **Hermes** (script `track.js` + UTMs `utm_content={{ad.id}}`), **Atlas** (pixel/CAPI ou "depois") e tela final.
  Quiz antes (anúncio, funil, checkout); funil sem página (formulário/WhatsApp) dispensa o script. XP/nível só visual.
- Reaproveita os formulários de Integrações (`MetaConnect`, `CheckoutConnect` com `initialPlatform`, `CapiConnect`, `CopyBox`).
  O que dá para conferir é calculado na hora (`getOnboardingFacts`, `src/lib/onboarding/`); a página dá `router.refresh()` a
  cada 6 s para marcar sozinha. Só respostas e marcações manuais ficam em `onboarding_progress` (migration 0023).
- `/dashboard` redireciona para cá quando a área não tem Meta nem checkout e a jornada não foi concluída nem pulada; jornada
  começada mostra um convite no topo do Dashboard. Áreas que já funcionam nunca são redirecionadas.

## Visão Geral (/visao-geral, acima do Dashboard)

- Faturamento/vendas, investimento (Meta), ROAS e custo por compra do período contra o período anterior de mesma
  duração; série diária de pelo menos 14 dias terminando no fim do período (abas Vendas/Compras/Gasto/ROAS); vendas por
  estado; globo de pontos com as vendas no local do comprador. Dias em Brasília (`resolveReportPeriod`). Carga em
  `src/lib/overview/data.ts` (1 consulta de `purchases` aprovadas + 1 chamada `getAreaInsights` para a janela toda).
- Globo em canvas sem biblioteca (`visao-geral/globe.tsx`, projeção ortográfica, arrastar gira). Venda no Brasil cai no
  centro aproximado da UF (sem geocodificar cidade); fora, no centro do país. Pontos de terra e centros de país em
  `src/lib/overview/globe-data.json`, gerado por `scripts/gen-globe-data.mjs` (bibliotecas instaladas à parte, não são deps).

## Financeiro › Meus próximos recebimentos

- Agenda de quando o dinheiro de cada venda APROVADA cai na conta, de hoje até o maior prazo (30 dias).
  Prazos por plataforma e método em `RECEIVABLE_RULES` (`src/lib/receivables/calc.ts`, puro), chave = código
  da plataforma (`credit_card`, `pix_auto`…) ou rótulo normalizado ("Cartão"/"PIX"): PagTrust cartão D+14 /
  PIX D+2; Asaas cartão D+2 / PIX D+0; Cakto cartão D+15, boleto D+2, PIX D+1 **útil** (pula fim de semana,
  não feriado), PIX automático D+7, `pagaleve` (parcelamento no Pix) D+9, PicPay D+15, Apple/Google Pay D+30.
  Dias contados do dia da venda em Brasília; valor = bruto − taxa. Método sem regra fica fora (`skipped`).
  Séries do gráfico: cartão, PIX e outros. Título mostra só as plataformas com venda na área. Não segue o
  período do topo. Plataforma nova = uma entrada no registro.

## Área de demonstração (Demonstração · Método 47)

- Áreas em `demo_areas` não falam com a Meta/Vturb (`src/lib/demo/index.ts` responde números fictícios) e têm
  visitas, eventos, vendas e GA4 fictícios no banco. Usada para apresentar o painel (principalmente a Jornada do cliente).
- **Sempre preenchida:** `/api/cron/demo` (1x por dia, 09:10 UTC = 06:10 de Brasília) grava o que "aconteceu" desde a última
  linha e apaga o que passou de 60 dias (`DEMO_WINDOW_DAYS`). Gerador puro por dia em `src/lib/demo/generate.ts`:
  mesmo dia → mesmas linhas e ids `demo-…`, então rodar de novo não duplica (INSERT OR IGNORE). Mudar o algoritmo =
  trocar `VERSION` e recarregar com `scripts/seed-demo.ts` (apaga e regrava só os dados da área, não a área).

## Contratos e NFs (/contratos, Operação, só admin)

- Contratos e notas fiscais POR ÁREA (cliente). Arquivo no R2 (binding `DOCS`, bucket `dash-axds-docs`,
  privado), metadados em `area_documents` (migration 0016: tipo contrato/nota_fiscal/outro, nome, nº,
  data, valor, observação). Chave do objeto `areas/<area_id>/<id>`.
- Envio por rota própria `POST /api/documentos` (multipart, até 20 MB; server action tem limite de 5 MB):
  admin + área ativa + Origin do próprio painel. Formato pelos primeiros bytes (`sniffDocType`): PDF, XML de
  NF-e, PNG, JPG — HTML disfarçado de XML é recusado. Download `GET /api/documentos/<id>` sempre como anexo +
  `nosniff`. Apagar = server action (filtra por área), remove do R2. Tudo em `audit_log`
  (`documents.upload` / `documents.delete`). Código em `src/lib/documents/{model,index}.ts`.
- R2 foi habilitado na conta Cloudflare em 16/12/2026 (plano gratuito: 10 GB).

## Funil da oferta (/funil)

- Editor do desenho do funil (migration `0012_offer_funnels`): N funis por área, o desenho inteiro num JSON
  validado por zod (`FunnelDataSchema` em `src/lib/funnels/model.ts`, puro: setas órfãs saem, ids únicos, limites
  de tamanho). Editor próprio (HTML + SVG, sem biblioteca de diagrama) em `src/app/(panel)/funil/funnel-editor.tsx`.
- Números NUNCA são copiados para o JSON: calculados na hora (`getFunnelStats`) a partir de `purchases` aprovadas
  por `produto` e visitantes únicos de `events_log` por página (`normalizeUrl`), no período do seletor global.
- Bloco com URL mostra, da página (track.js): Page View (carregamentos + únicos), IC (visitantes únicos com
  `initiate_checkout` NAQUELA página) e WhatsApp (únicos com `whatsapp_click`, que o `track.js` manda 1x por
  carregamento ao clicar em link wa.me/api.whatsapp.com). `whatsapp_click` fica só no painel: não está no
  `WEB_EVENT_MAP`, então não vai para a API de Conversões.
- Taxa do bloco = valor ÷ soma dos blocos que apontam para ele; seta com ação "recusou" usa como base quem chegou ao
  bloco anterior menos quem comprou nele. Placar "quanto o lead já gastou" = soma dos blocos marcados (`inTotal`).

## Webinário (/webinario)

- N webinários por área (migration `0018_webinars`). Liga campanhas/leads/vendas pela **palavra do nome da campanha**
  (`campaign_term`, sem diferenciar maiúsculas) e a página de captura pela URL (`normalizeUrl`). Janela = início da
  captação (dia de Brasília) → fim do replay (ou do ao vivo, ou agora). Horários guardados em ISO UTC; a tela usa Brasília.
- Automático: investimento/cliques no link/impressões/leads de formulário da Meta (`getMetaEntities("ad")` filtrado pelo
  nome da campanha), acessos da página (page_view), `form_start`/`form_submit` (track.js, 1 de cada por carregamento, só o
  fato; também conta o evento `lead` do `tracker.lead`) e vendas aprovadas por `ad_id` das campanhas ou `utm_campaign` com
  o termo, separadas por hora em ao vivo / replay / fora (`salePhase`). "Entrou no formulário" da Meta = "—" (a Meta não
  informa aberturas do formulário instantâneo).
- Manual (digitado pela equipe): entrada no grupo, no grupo no dia, comparecimento ao vivo, máximo ao vivo, ao vivo no
  pitch, replay, MQL. Grupo vira automático na Fase 2 (Evolution: mensagem com ref → telefone ↔ visitante → link do grupo).
- Contas puras em `src/lib/webinars/model.ts` (sem base = null = "—"); carga em `src/lib/webinars/index.ts`; `audit_log`
  `webinar.create/update/delete`.

## Tracker (/tracker, Operação) — chat com IA (OpenAI)

- Decisão do dono (19/12/2026): usa a **API da OpenAI (GPT)**, não o Claude. SDK oficial `openai`, Responses API (`store: false`; a Chat Completions recusava modelos novos com 400)
  com ferramentas (function calling), laço de até 6 rodadas no próprio Worker (`src/lib/tracker/chat.ts`).
- Configuração da INSTÂNCIA (`tracker_settings`, migration 0020, linha única): chave cifrada, modelo (texto livre — o
  nome que a conta OpenAI tiver; nada fixo no código), avatar (data URL ≤ 300 KB, PNG/JPG/WebP pelos primeiros bytes) e
  liga/desliga. Só admin edita, em Integrações › Tracker; ao salvar confere chave+modelo com `GET /models/{modelo}`.
- Todos usam, por área: a rota `POST /api/tracker/chat` (Origin do painel, login, 40 perguntas/h por usuário) usa a
  área ATIVA da sessão — a IA nunca escolhe a área. Conversa só no navegador (sessionStorage por área), nada no servidor.
- Ferramentas só de leitura em `src/lib/tracker/tools.ts`: `resumo`, `campanhas` (Meta + vendas last click por ad_id),
  `vendas`, `leads`, `visitas`, `webinarios`. Períodos em dias de Brasília; contatos mascarados; até 50 linhas.

## Regras e cron (Fase 7)

- `/api/cron/rules` e `/api/cron/cleanup` (ambos diários), agendados em `vercel.json`.
  O de regras era de hora em hora, mas **o plano Hobby da Vercel só permite cron
  diário** — ficou às 09:00 UTC (06:00 BRT), antes do grosso da veiculação. Para voltar
  à frequência horária: plano Pro, ou um cron externo chamando a rota com o
  `Authorization: Bearer $CRON_SECRET`. Ambos exigem `Authorization: Bearer $CRON_SECRET` comparado em tempo
  constante e **falham fechados**: sem `CRON_SECRET` no env, a rota devolve 401.
- O motor (`src/lib/rules/engine.ts`) reaproveita `getMetaEntities` + `getLastClickByAd`,
  então não gera requisições extras à Meta além do cache normal.
- Ações **conservadoras**: só `pausar` (e apenas o que está ACTIVE) ou `notificar`.
  Nunca aumenta orçamento nem ativa nada. Tudo vai para `rule_executions` **e** `audit_log`.

## Design system (referência "Finex")

O front segue uma referência de tema escuro. **Dirigido por tokens** — mudanças
visuais entram pelo centro, nunca por classes soltas nas páginas.

| Camada | Onde | O que define |
|---|---|---|
| Tokens | `src/app/globals.css` | Cores HSL, raio, fontes, utilitários (`.micro-label`, `.stat-value`, `.display-title`, `.flashlight`, `.status-dot`, `.hairline-fade`) |
| Fontes | `src/app/layout.tsx` | Plus Jakarta Sans (corpo), Oswald (display), JetBrains Mono (rótulos/números) |
| Primitivos | `src/components/ui/` | `Card`/`SectionHeading`, `Button`/`PillGroup`, `Input`, `Flashlight` |
| Painel | `src/components/panel/` | `KpiCard`, `Sidebar`, `Header`, gráficos |

- **Assinaturas:** fundo `#020202` com listras diagonais a −45°; glows radiais
  ciano/roxo; cards `rounded-2xl` com borda branca a 10% que acende no acento no
  hover; rótulos micro em mono caixa-alta; valores em `font-light` com numerais
  tabulares; botões em pílula; títulos display em Oswald caixa-alta.
- **`Card` é componente de SERVIDOR.** O brilho que segue o cursor vive no
  `<Flashlight>`, wrapper cliente separado — não arrastar o sistema de cards para
  o bundle do browser.
- **Estilo "art déco" (opcional, pelo Branding):** `branding.style = 'deco'` (migration 0015) põe
  `data-style="deco"` no `<html>`: cards com moldura dourada, menu com item ativo em lâmina, Bebas Neue
  nos títulos/valores, Cinzel no rodapé. Artes de fundo (`bg_left_url`/`bg_right_url`, viram
  `--deco-bg-left/right`, escondidas no tema claro) e frase do rodapé (`footer_text`) também vêm do
  Branding. Todo o CSS fica no fim de `globals.css`, escopado em `:root[data-style="deco"]`; os
  componentes só levam ganchos (`app-sidebar`, `app-brand`, `nav-tile*`, `deco-ornament`, `app-footer`).
  As 4 colunas novas são lidas/gravadas em SQL direto (`getBranding`/`saveBranding`, com UPSERT da linha 1).
- **Zero hardcode continua valendo:** a cor primária sai de `--primary` e o
  branding da instância pode sobrescrevê-la. Os gráficos leem
  `hsl(var(--primary))` / `hsl(var(--accent-purple))` em vez de cores fixas, então
  acompanham tema e branding. O tema claro segue funcional.

## Convenções de código

- Next.js App Router + TS, pasta `src/`. Import alias `@/*`. npm (lockfile commitado).
- Supabase: dev **contra projeto cloud** (`supabase link` + `supabase db push`), sem Docker.
- Clientes Supabase: `src/lib/supabase/{client,server,admin}.ts` (browser/servidor/service_role).
- **Next.js 16 (breaking):** `cookies()`, `headers()`, `params`, `searchParams` são
  **assíncronos** (usar `await`). Middleware foi renomeado para **`proxy.ts`** (runtime
  nodejs, sem edge) — usar na Fase 2 para refresh de sessão + proteção de rotas. `next lint`
  removido (usar `eslint` direto). Sem `serverRuntimeConfig`/`publicRuntimeConfig` (usar env).

## Fluxo de trabalho (fases)

Construção **em fases**. Ao fim de cada fase: **commit** e **aguardar aprovação** antes da
próxima. Plano completo: `~/.claude/plans/concurrent-riding-sedgewick.md`.

- [x] **Fase 1** — Setup + schema + RLS + criptografia + rate limit.
- [x] **Fase 2** — Auth + shell do painel (sidebar, Áreas, tema, /setup).
- [x] **Fase 3** — Captura (snippet + /api/identify + /api/event).
- [x] **Fase 4** — Webhooks Hotmart/Kiwify.
- [x] **Fase 5** — Dashboard (KPIs, gráfico, regiões, feed em tempo real).
      *Pendência assumida:* o mapa (choropleth) foi adiado para a Fase 7 (página Geo) —
      o GEO da Vercel vem em ISO alpha-2 e o topojson usa ISO numérico; sem a tabela de
      conversão correta o mapa rotularia países errado. Por ora, recorte por região em
      tabela com barras de participação.
- [x] **Fase 6** — Campanhas (leitura + edição inline na Meta).
- [x] **Fase 7** — Financeiro, Regras, Admin, Geo, Vendas, Integrações.
      *Geo:* entregue como recorte por região (com nomes de país via
      `Intl.DisplayNames`, sem tabela hardcoded). O choropleth continua fora —
      ver a nota da Fase 5.
- [x] **Fase 8** — Empacotamento white label (branding, onboarding, docs).
- [x] **Fase 9** — Auditoria de segurança + deploy.

## Comandos úteis

```bash
npm run dev            # dev server (Turbopack)
npm run build          # build de produção
npm run lint           # eslint
npx supabase link      # linkar ao projeto Supabase (cloud)
npx supabase db push   # aplicar migrations no projeto linkado
```

Sem CLI: cole `supabase/setup.sql` no SQL Editor (aplica tudo) e depois
`supabase/validacao.sql` (confere). Regenere o `setup.sql` a cada migration nova.

## Disparo pela API oficial da Meta (WhatsApp Cloud API) — página /disparos

- Credencial por área em `meta_wa_integrations` (token cifrado; WABA ID + Phone Number ID), tela em
  Integrações. Cliente em `src/lib/meta-wa/client.ts`; fila/envio em `src/lib/meta-wa/dispatch.ts`.
- **Não envia conversões** (CAPI continua proibida): só mensagens de template aprovado pra contatos.
- 4 gatilhos automáticos (`wa_dispatch_rules`, 1 por área+gatilho, nascem DESLIGADOS): compra aprovada,
  PIX/boleto pendente, checkout abandonado, lead sem compra. O webhook de compra e o `/api/identify`
  só **enfileiram** em `wa_dispatch_log` (idempotente por regra+origem) e, com atraso 0, processam via
  `after()`. Atraso > 0 sai pelo `/api/cron/dispatch` (diário na Vercel Hobby; cron externo a cada 5 min
  com `Authorization: Bearer $CRON_SECRET` para minutos).
- Antes de enviar, reconfere: lista de bloqueio, mesmo template ao mesmo número nas últimas 24h, e se a
  pessoa já comprou (pula PIX/abandono/lead). Disparo manual: prévia do público + confirmação, máx. 500.
- Pendente: webhook de status da Meta (entregue/lido/falhou) — hoje o log mostra só "aceito pela Meta".

## Subir campanha pelo painel (/campanhas/nova)

- `src/lib/meta/create.ts`: cria campanha → conjunto → criativo → anúncio (objetivos: vendas, lead,
  tráfego, WhatsApp) e duplica campanha existente (`/{id}/copies`, deep_copy). Se um passo falha,
  apaga a campanha criada (nunca deixa meia-campanha). Imagem (JPG/PNG até 4 MB) ou vídeo (MP4/MOV até
  1 GB, só no formato único): o vídeo sobe em partes por `POST /api/meta/video` (start/transfer/finish do
  `/advideos`, tamanho de cada parte decidido pela Meta), a capa é um quadro do vídeo gerado no navegador e
  enviado como imagem, e o criativo (`video_data`) só é criado quando a Meta termina de processar (até 150 s).
- **Criativo dinâmico** (formato `dynamic`): conjunto PRÓPRIO com `is_dynamic_creative: true` e 1 anúncio, criativo com
  `asset_feed_spec` (até 10 imagens + 10 vídeos, 5 textos, 5 títulos; `ad_formats` SINGLE_IMAGE/SINGLE_VIDEO/AUTOMATIC_FORMAT).
  **Mídia flexível** (`flexible`): anúncio com `creative_asset_groups_spec` (1 grupo; textos `primary_text`/`headline`), só
  objetivo Vendas. Os dois só com destino no site. O `object_story_spec` enviado junto da mídia flexível não está na doc da
  Meta (ela mostra "...") — usamos `page_id` + `link_data`; conferir com uma campanha real.
- **Objetivo Lead** (24/12/2026): local da conversão **Site** (pixel + link, como antes) ou **Formulários instantâneos**:
  conjunto com `destination_type: ON_AD`, `promoted_object {page_id}` e `optimization_goal` `LEAD_GENERATION` ("Maximizar o
  número de leads") ou `QUALITY_LEAD` ("leads qualificados" — a Meta só aceita com a integração de CRM feita na conta).
  Criativo com `link: https://fb.me/` e botão `{type, value: {lead_gen_form_id}}` (só SIGN_UP, LEARN_MORE, APPLY_NOW,
  GET_QUOTE, SUBSCRIBE, DOWNLOAD); só imagem, vídeo ou carrossel. Se o token da conta falhar no criativo, tenta com o token
  da Página. Os formulários ATIVOS da página são listados (`GET /{page}/leadgen_forms`) e dá para criar um novo no próprio
  painel (`POST /{page}/leadgen_forms` com token da Página: perguntas prontas + até 5 personalizadas, política de
  privacidade, tela final; `locale PT_BR`; `audit_log` `meta.create_lead_form`). "Site + formulário" no mesmo conjunto não
  está na doc da API e não é oferecido. UI em `campanhas/nova/lead-form-section.tsx`.
- Páginas, pixels e campanhas vêm da própria conta (`promote_pages`, `adspixels`, `campaigns`).
- Criada PAUSADA; "Ativar assim que criar" exige confirmação e tudo vai para `audit_log`
  (`meta.create_campaign` / `meta.duplicate_campaign`). Público fixo: Brasil, idade e gênero.
