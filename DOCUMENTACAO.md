# FizMusica — Documentação do Projeto

> Plataforma de **músicas personalizadas**: o cliente conta sua história num wizard, paga, aprova a letra (gerada por IA), a música é composta (Suno via KIE.ai) e ele recebe num player próprio com fotos e QR Code. Painel administrativo completo e área do cliente com login sem senha.

Domínio: **https://fizmusica.com.br**

> Este documento é reescrito por completo a cada revisão grande (não é changelog incremental). Reflete o estado e as decisões vigentes em **2026-07-08**. Para o histórico de commits, `git log`. Para a visão fundacional original do produto, ver `docs/master_context_full/MASTER_CONTEXT_FULL.md` (não editar — é o documento de visão de 2026-05-31).

---

## 1. Visão geral / posicionamento

FizMusica transforma uma história pessoal em uma música personalizada — não é "site de homenagem": serve para qualquer intenção (celebrar, agradecer, emocionar, surpreender, se declarar, contar uma história, até uma piada interna). A opção **"Composição Livre"** existe destacada no topo do wizard justamente para deixar isso evidente ([project_fizmusica_posicionamento_2026-07-02]).

Fluxo central hoje:

1. **Wizard** (`/criar`): ocasião → subcategoria → perguntas abertas → estilo/voz/emoção → dados de contato → fotos (opcional).
2. **Produto** (`/produtos`) e **pagamento** (`/checkout`, Mercado Pago Bricks: cartão, PIX com QR na tela, boleto).
3. **Aprovar letra** — a IA (Gemini) gera a letra a partir das respostas do wizard; o cliente edita/revisa (até 3 reprocessamentos) e **aprova**. É esse clique que dispara a composição da música.
4. **Geração automática da música** (Suno via KIE.ai) — assíncrona, dispara no momento da aprovação da letra.
5. **Escolha da versão** — o cliente recebe (normalmente) 2 versões e escolhe a principal (pode trocar depois).
6. **Player público** (`/m/[slug]`) com letra sincronizada (LRC automático), fotos do cliente, QR Code — liberado só após aceitar o **Termo de Entrega Digital**.
7. **Avaliação** (`/feedback/[token]`) e possibilidade de pedir **revisão** se não gostar.

Objetivo de produto: evoluir de venda avulsa para **relacionamento/recorrência** (área do cliente, cupons de fidelidade, futuro: assinatura/playlist, datas especiais).

**Modelo de negócio quanto a direitos autorais:** a empresa entrega a música como presente/encomenda e **pode publicar** (catálogo próprio/playlist) caso o cliente autorize (`publication_consent`) — não vende exclusividade registrável. Uso comercial da Suno via KIE.ai foi **confirmado por escrito** com o suporte da KIE (sem documento de licença por música — a Suno não fornece isso a eles).

---

## 2. Tecnologias (stack)

| Camada | Tecnologia |
|---|---|
| Framework | **Next.js 16** (App Router, Server/Client Components, Route Handlers) |
| Linguagem | TypeScript, React 19 |
| Estilo | Tailwind CSS 4 |
| Banco de dados | **PostgreSQL** (via **Supabase**) |
| Acesso a dados | `@supabase/supabase-js` — **não há Prisma Client nem `pg` rodando em runtime**; `prisma/schema.prisma` e `prisma/migrations/*.sql` são só referência/histórico (ver §13) |
| Autenticação cliente | **Supabase Auth** (passwordless: magic link + Google OAuth) |
| Autenticação admin | Cookie HMAC próprio (`lib/admin-auth`) |
| Pagamentos | **Mercado Pago** (Checkout Bricks + API de pagamentos) |
| E-mails | **Resend** (domínio verificado, DKIM/SPF) |
| Armazenamento de arquivos | **Supabase Storage** (buckets) |
| Letra por IA | **Google Gemini** (`@google/genai`, AI Studio API key) |
| Música por IA | **KIE.ai** (agregador, gera via modelo Suno) |
| Título automático da música | Gemini (`lib/composer/title.ts`) |
| Carrossel/player | **Swiper.js 12** |
| QR Code | `qrcode` / `qrcode.react` |
| Validação | `zod` |
| Automação | **n8n Cloud** (webhooks de eventos → WhatsApp, futuro) |
| Observabilidade | **Sentry** (`@sentry/nextjs`) |
| CI | GitHub Actions (`next build` a cada push/PR) |

---

## 3. Hospedagem, região e infraestrutura

- **Aplicação (frontend + APIs):** **Vercel** (projeto `fizmusica`), plano Hobby.
- **Banco de dados + Auth + Storage:** **Supabase** (projeto `esjjcqwxcflppyqrixqt`), AWS us-west-1 (Oregon, EUA).
- **E-mail:** Resend, domínio `fizmusica.com.br`.
- **Deploy:** **GitHub é a fonte da verdade** — commit + push em `main` dispara auto-deploy na Vercel. `vercel --prod` (CLI) só em emergência ([feedback_deploy_via_github]). Tags `estavel-YYYY-MM-DD` marcam pontos de restauração (ex. `estavel-2026-07-01`). Rollback: "Promote to Production" no dashboard da Vercel, ou `git revert`/checkout de tag + push.
- **Cron:** `vercel.json` agenda `/api/cron/recovery` 1x/dia (limite do plano Hobby) — faz repescagem multi-toque, expurgo de fotos/lead não pago, expurgo das sessões do wizard e expurgo de fotos de pedido pago quando o link expira. **A repescagem e o expurgo são independentes dentro da rota:** o expurgo roda mesmo em dia sem carrinho abandonado (e mesmo se a busca de pedidos falhar). Já foi diferente — até 2026-08-17 a rota saía com `return` quando não havia pedido pra repescar, e o expurgo LGPD só acontecia em dia que tivesse e-mail pra enviar.
- **Node:** versão 22 fixada em `.nvmrc` (mesma do CI).
- **Conexão direta ao banco (`DATABASE_URL`/`DIRECT_URL`) não é alcançável** nem da máquina local nem da Vercel — o host é IPv6-only. Migrações SQL novas são aplicadas manualmente no **SQL Editor do Supabase**; verificação pós-migração via REST (`/rest/v1/<tabela>?select=<col>&limit=1` com service role → 200 se a coluna existe).

> **Residência de dados:** banco, contas e arquivos (incl. fotos de clientes) ficam nos **EUA** (Supabase/AWS us-west-1) — relevante para a Política de Privacidade (transferência internacional, LGPD art. 33).

---

## 4. Arquitetura

- **App Router**: páginas (`page.tsx`) e APIs (`route.ts`) em `app/`.
- **Dois clients Supabase** (`lib/supabase.ts`):
  - `supabase` (anon key) → só usado no **navegador** para `supabase.auth.*` (login). Não faz queries `.from()` — todo acesso a dado é server-side.
  - `createServerClient()` (service_role key, ignora RLS) → usado em **todas** as APIs/Server Components. Se a env var faltar, lança erro explícito (não cai silenciosamente pro anon — ver §11).
- **Proxy/Middleware** (`proxy.ts`): protege `/admin/*` por cookie admin. APIs `/api/admin/*` revalidam o cookie internamente (`verifyAdminToken`), pois o proxy não cobre `/api/*`.
- **Padrão recorrente "trigger → webhook → ingest → storage"**: usado pela integração Suno/KIE (e planejado para o futuro Teaser Premium). Sempre com resposta rápida ao webhook + processamento em `after()` (background).
- **Padrão "helper em `lib/`, chamado de todos os pontos de transição, idempotente"**: usado em `ensurePaymentPrep` (e-mail pós-pagamento), `notifyMusicReady` (aviso de música pronta), `logOrderEvent` (auditoria) — necessário porque a entrega tem **dois caminhos** (manual antigo + fluxo Suno novo) e automações que só ficam no caminho antigo quebram silenciosamente (ver §9.5).
- **Serviços** (`app/services/`): `emailService` (Resend, todos os templates num único `emailShell`), `orderService` (criação de pedido + webhook n8n).
- **Libs relevantes** (`lib/`): `admin-auth`, `imageValidation`, `paymentAlerts`, `date.ts` (helpers de data — ver §11), `orderEvents.ts` (auditoria), `revision.ts` (duplicação de pedido em revisão), `composer/` (letra por IA), `suno/` (música por IA), `payments/prep.ts` (`ensurePaymentPrep`).

---

## 5. Banco de dados — tabelas e dados do cliente

### `orders` (pedido)
- **nome, email, whatsapp** (PII)
- context, subcategory, musicalStyle, voiceType, emotion
- **honoreeName** (PII de terceiro), honoree_consent
- **Envio físico** (produto físico ainda não existe, mas colunas já preparadas): shipping_name, shipping_cep, shipping_address, shipping_number, shipping_complement, shipping_neighborhood, shipping_city, shipping_state, shipping_phone
- productId, deliveryOptionId, status (`PENDING`/`IN_PRODUCTION`/`DELIVERED`/`ABANDONED`), paymentStatus, photo_effect
- **photo_token** (uuid, acesso sem login às fotos pré-pagamento), **userId** (conta vinculada)
- `lyricsDraft`, `lyricsApproved`, `lyricsApprovedAt`, `lyricsReprocessCount` (fluxo de letra por IA)
- `sunoTaskId`, `sunoStatus` (`null`/`GENERATING`/`READY`/`RELEASED`/`FAILED`), `sunoError`, `sunoTracks` (jsonb)
- `is_revision`, `parent_order_id`, `revision_note` (fluxo de revisão)
- `sharing_term_accepted_at`, `sharing_term_version` (Termo de Entrega Digital)
- `publication_consent` (autorização de publicação — Catálogo)
- `terms_accepted_at`, `terms_version`
- `customer_ip`, `customer_state` (estimativa aproximada de estado por IP — ver §11)
- createdAt, updatedAt

### `order_answers` (respostas do wizard)
question, **answer** (texto livre — pode conter dado sensível), position, context, subcategory.

### `payments`
amount, status, **mpPaymentId**, mpPreferenceId, mpStatus, paidAt, `payer_email`, `productId`/`deliveryOptionId` (reconciliação — ver §8). **Relacionamento 1:1 com `orders` (FK `orderId` unique) — mas o Supabase/PostgREST embute como ARRAY mesmo assim** (`payments(...)` no `.select()` vira `[{...}]`, nunca objeto sozinho). Todo consumidor deve indexar `[0]` ou a API deve normalizar antes de responder — normalizado hoje em `/api/orders` e `/api/orders/[id]` ([feedback_payments_array_supabase]).

### `generated_music`
musicName, **personName**, lyrics, lyricsLrc, mp3Url, imageUrl, slug, views, `publishedAt`, `link_disabled_at` (expurgo de link — nunca apaga o MP3/letra, só marca desativado).

### `order_photos`
**url, storage_path** (fotos de pessoas reais — dado pessoal sensível), is_cover, sort_order, created_at. Capa é **sempre** a imagem gerada pela Suno (não uma foto do cliente) — ver §9.4.

### `order_claims`, `wizard_sessions`, `feedbacks`, `payment_alerts`, `revision_requests`, `order_events`, `purge_settings`, `purge_log`, `coupons`, `composer_settings`
Ver seções específicas (§8 pagamentos, §9 Suno, §10 letra, §12 LGPD/cupons, §14 auditoria).

### Wizard configurável (admin)
`wizard_occasions`, `wizard_subcategories`, `wizard_questions`, `wizard_question_options`, `products`, `product_delivery_options` (produto tem `photo_limit`, padrão 10).

### Supabase Auth (`auth.users`)
e-mail de login; via Google: nome e foto de perfil (user_metadata), provedor.

### Supabase Storage (buckets, todos `public=true`)
`order-photos` (fotos dos clientes + capa gerada pela IA), `product-images`, `songs` (MP3 das músicas).

---

## 6. Jornadas

### 6.1 Jornada do cliente (fluxo atual, pós-automação da Suno)

1. **Home** (`/`) → **Criar** (`/criar`): wizard com recuperação por `orderId` (não só localStorage — ver §6.3).
2. **Produtos** (`/produtos`): produto + prazo (ou dados de envio se físico), cupom (banner público ou digitado).
3. **Checkout** (`/checkout`): Mercado Pago Bricks. PIX mostra QR na tela e confirma sozinho (polling).
4. **Preparo** (`/preparar/[token]`, sem login, ou dentro de `/minha-musica` já logado): mini-funil guiado **Letra → Fotos → Aprovar & gerar**. A letra (gerada por Gemini a partir das respostas do wizard) é editável; o cliente pode pedir até 3 reprocessamentos por IA. Fotos são um **gate** (confirma ou pula explicitamente), mas não bloqueiam o fluxo. Aviso de irreversibilidade antes de aprovar: **depois de aprovar, nem letra nem fotos podem mais ser alteradas** (é nesse texto que houve uma correção — antes dizia algo que não era verdade sobre poder editar depois).
5. **Aprovação da letra dispara a geração da música** automaticamente (modo "auto"/"review" no admin; modo "manual" não dispara e aguarda o admin gerar/subir).
6. **Escolha da versão** (`/minha-musica`): quando a Suno libera (ou o admin libera manualmente), o cliente escolhe a versão principal entre as ~2 geradas — pode trocar depois. Ao escolher, o pedido vira `DELIVERED`.
7. **Termo de Entrega Digital**: antes de ouvir/baixar/gerar QR, precisa aceitar o termo (`/legal/entrega-digital`) — responsabilidade de compartilhamento é do cliente.
8. **Player público** (`/m/[slug]`): letra sincronizada (LRC automático), fotos do cliente em carrossel, QR Code.
9. **Avaliação** (`/feedback/[token]`): nota + comentários, enviado ~2h após entrega (cron).
10. **Não gostou?** → `/contestar/[orderId]`: pede revisão (texto livre); aceite pode ser manual (admin) ou automático (`revision_auto_accept`), o que **duplica o pedido** como um novo, pago e em produção, reaproveitando cadastro/fotos/letra antiga — cliente reaprova a letra (ou já pede ajuste específico) pra disparar a nova geração.

### 6.2 Jornada do admin

- **Dashboard** (`/admin`), **Pedidos** (`/admin/pedidos`, busca/filtros + coluna de estado estimado por IP), **Produção** (`/admin/producao`) — fila com cards recolhidos por padrão, destaque "⚠️ Precisa de ação" (revisão pendente / geração falhou / pronta pra liberar), fotos do cliente, efeito, painel Suno (gerar/ouvir/liberar/regenerar), formulário de produção (upload manual).
- **Produtos** (`/admin/produtos`), **Wizard** (`/admin/wizard`), **Compositor IA** (`/admin/compositor` — prompt/modelo/location do Gemini), **Operação** (`/admin/operacao` — modo de produção, expurgo, cupom auto-aceite de revisão), **Catálogo** (`/admin/musicas` — todas as músicas geradas, views, consentimento de publicação, status do link), **CRM** (`/admin/crm` — recuperação, análises com "mais pedidas" + "mais clicadas", avaliações), **Cupons** (`/admin/cupons`), **Logs & Alertas** (`/admin/logs` — duplicidade de pagamento, saldo Suno/KIE, consumo de Storage).
- Prévia "👁 Simular player" antes de entregar (`/admin/producao/preview/[orderId]`).

### 6.3 Recuperação de pedido

Fonte da verdade é o **`orderId`** (não só `localStorage`, que some em navegadores in-app no mobile — ex. link de e-mail abrindo dentro do app do Gmail):
- `/criar?orderId=X` reconstrói o wizard no resumo (busca `GET /api/orders/[id]`); se já pago, redireciona pra `/minha-musica`.
- `/produtos` "Voltar" preserva `orderId`.
- Banner na home (`ResumeMusicBanner`) aparece se há sessão local.
- E-mail de recuperação (cron, pedidos UNPAID 4h–7d) aponta pra `/criar?orderId=X` (cross-device).

### 6.4 Teste A/B do wizard: "campo primeiro" (versão B) — de 2026-11-26 a 2026-12-02 (encerrado)

> **Encerrado em 02/12/2026.** A B virou o fluxo de todo mundo (§6.6). `AB_HISTORIA.ativo = false` e o wizard começa sempre na história (`modoHistoria` nasce ligado). Ligar `ativo` de novo **não** traz a A de volta: hoje ele só controla o sorteio e o cookie. O que segue abaixo é o registro do teste.


**Por quê.** Em 24-25/11 o anúncio pamela-v4 trouxe ~230 visitas ao wizard e só 4 passaram da 1ª tela (mediana de saída: 3 s, quase ninguém rolava). Quem chegava direto (sem anúncio) ia bem até o fim (28 começaram → 11 pagaram em 45 dias). Ou seja: a jornada não é longa demais, o problema é a **primeira ação**. A B troca a escolha de tema por um campo aberto, como fazem concorrentes.

**Quem entra.** Só quem chega no `/criar` com `utm_` (anúncio) e **não** está retomando pedido (`orderId`/`sessao`/`editar`). Metade cai na A, metade na B. Visita pela home, app ou e-mail: sempre A.

**As duas versões** (passos internos do wizard entre parênteses):

| A (de sempre) | B (campo primeiro) |
|---|---|
| Recepção (banner da Pâmela) → tema → subtema (1) | Para quem é + "Conte a história" + dica de ocasião opcional + microfone (1) |
| 2-3 perguntas fixas do subtema (2) | Tema escolhido pela IA, trocável; **uma** pergunta escrita pela IA **só se** a história vier curta (2) |
| Estilo (3) | Estilo, **igual** (3) |
| Dados (4) | Refrão, **igual** (5) |
| Resumo + refrão + termos (5) | Dados + termos, **iguais** (4) — **depois** do refrão |
| /produtos → checkout | /produtos → checkout, **iguais** |

**Por que a B não quebra nada.** Ela grava os **mesmos campos** que a A (`context` e `subcategory` com os labels **reais** do catálogo, `answers`, estilo, dados). Só muda quais perguntas existem: `"Conte a história"` (constante `PERGUNTA_HISTORIA`) e, se houver, a pergunta extra da IA — gravadas em `order_answers` com `position` 0 e 1. A ordem é definida num lugar só (`perguntasDaHistoria()` em `lib/wizardHistoria.ts`), usado pelo wizard e por `buildSessionContext` (`lib/composer/context.ts`). Resultado: o contexto da prévia e o do pedido saem **iguais byte a byte**, e a letra da prévia é reaproveitada no pagamento (`aproveitarPrevia.ts`). Letra pós-pagamento, Suno, admin e player não mudam.

**Arquivos.**
- `lib/wizardHistoria.ts` — regras, constantes, sorteio, **chave liga/desliga** (`AB_HISTORIA.ativo`) e fração (`fracaoB`).
- `app/criar/page.tsx` — sorteio **no servidor** (cookie `fm_ab_historia`, 30 dias). No navegador a página chegaria como A e trocaria pra B depois do JS, justamente nos segundos em que o anúncio perde gente.
- `app/criar/HistoriaB.tsx` — só a apresentação das duas telas novas (+ faixa do exemplo da Pâmela e a troca de tema).
- `app/criar/CriarClient.tsx` — estado `modoHistoria`, `perguntaExtra`, `dicaOcasiao`; navegação da B em `nextStep`/`prevStep`; `enviarHistoria`, `pularPerguntaExtra`, `trocarTema`, `irParaGuiado`, `irParaDadosB`. A sessão grava `modoHistoria`/`perguntaExtra`/`dicaOcasiao`; retomada por `?orderId` reconhece a B pelas próprias respostas (`ehRespostaDaHistoria`).
- `app/api/wizard/historia/route.ts` + `lib/composer/classificarHistoria.ts` — Gemini escolhe o **número** da opção do catálogo (nunca escreve label) e decide a pergunta extra (nunca acima de 600 caracteres de história). **Desde 03/12/2026 (migração 083) a IA não escreve a pergunta extra:** escolhe o código de uma das `wizard_subcategories.perguntas_detalhe`, a lista que o Audrei edita em Admin › Wizard › ocasião › subcategoria (bloco "Só mais uma pergunta"). As escritas na hora saíam toscas ("…ao descobrir a gravidez ou o que você mais admira nela?"). Código inválido ou de outra ocasião = sem pergunta; lista vazia = sem pergunta. A lista começou com as perguntas não essenciais que ele já tinha escrito para o caminho guiado, menos as que pedem a história inteira ("Conte…"); é separada de `wizard_questions` para não alongar o caminho guiado. Catálogo em cache de 5 min. Teto por IP/dia na mesma tabela da prévia (`preview_rate_limit`, chave separada). Falhou → a tela pede a ocasião numa lista; a jornada nunca trava. Leva ~2 s aquecida e ~8 s na 1ª chamada depois de um tempo parado; por isso o 1º caractere digitado faz um `GET /api/wizard/historia`, que só aquece a função e os caches (sem IA).
- `app/admin/comportamento/page.tsx` — tabela "Teste A/B do wizard".

**Medição.** Evento `ab` (`historia-A`/`historia-B`, liberado em `/api/track`) marca a versão. `recepcao` ganhou detalhes da B: `historia_digitou` (sinal precoce), `historia_ouvir`, `historia_enviada`, `historia_tema_falhou`, `pergunta_extra`, `pergunta_pulada`, `tema_trocado`, `historia_guiado`, `historia_quero`. **Métrica que decide: viram o refrão.** Regras combinadas: rodar 7 dias sem parar antes; até 2 refrões grátis por pessoa (`preview_max_session`, já existia); rodada 2 = B com os dados ANTES do refrão, pra isolar o efeito dos dados.

**Saídas da B para o caminho de sempre.** "Prefere que a gente pergunte? Responder perguntas" e "Já tem a letra pronta? Cole aqui" desligam o modo e seguem a A (contam como B no teste: a pessoa viu a tela nova).

**Testes feitos antes de subir (local, envio do pedido interceptado no navegador):** B completa (história curta → pergunta extra → estilo → refrão → dados → payload), assinatura do contexto do pedido = assinatura da prévia (A e B); voltar em toda a B (4→5→3→2→1) preservando texto; avançar sem mudar o texto não chama a IA; trocar tema; pular pergunta; retomada por `?sessao=`; A completa igual a antes; HTML do servidor por versão (B não pisca como A); sorteio ~50/50; tema claro e escuro; `next build`. **Não testado:** pedido real criado pela B no banco (só o payload) e retomada por `?orderId` de um pedido B.

**Desligar:** `AB_HISTORIA.ativo = false` em `lib/wizardHistoria.ts` → todos voltam à A na próxima visita; sessões B em andamento continuam funcionando.

**Relacionado (25/11):** o `/criar` passou a ser renderizado no servidor por pedido (`connection()` em `app/criar/page.tsx`, ocasiões e planos em cache de 5 min na memória). Antes o HTML chegava com o `<body>` vazio e a tela só aparecia depois de ~500 KB de JS.

---

### 6.5 Revelação da letra no passo 5 — desde 2026-11-30

**Por quê.** No anúncio pamela-v4 (24-30/11), quem passava da 1ª tela quase sempre via o refrão (7 de 16), mas só 2 dos 7 chegavam ao pagamento. A tela do refrão era um "resumo" frio: título "Veja como ficou"/"Confira o resumo", três barrinhas cinza durante a espera e o refrão num quadro com o resto **borrado**. Decisão do Audrei: transformar em celebração e mostrar a **letra inteira**.

**Como ficou** (`app/criar/RevelacaoLetra.tsx`, usado nas versões A e B do wizard):
1. **Espera** (`ComposicaoSuspense`, 5-10 s enquanto o Gemini escreve): coração pulsando com anéis e frases trocando sozinhas com o nome de quem recebe ("Procurando a rima perfeita pra Juliana…").
2. **Revelação** (`RevelacaoLetra`): chuva de confete e corações por ~4 s (uma vez), título "A música pra **Nome** começou a nascer", letra inteira entrando linha a linha (atraso por linha com teto de 2,2 s), seções nomeadas em português, **refrão em destaque**, nome de quem recebe em rosa. Refrão que se repete igual aparece por inteiro só na 1ª vez; nas outras vira "♪ Refrão (repete)".
3. **"Imagina tocando"**: frases alternando ("Imagina Nome ouvindo isso pela primeira vez 💗", "Agora com melodia, voz e produção de verdade", "Fica pronta em minutos depois do pagamento") + **preço de entrada** ("A partir de R$ X", menor plano de música). Os cartões de ocasião/estilo/emoção/voz passaram para **depois** da letra. O botão do passo 5 vira **"Quero ouvir cantada →"** quando a letra foi revelada (o que ele faz não mudou: B vai para os dados, A finaliza o pedido).

**Limite de verdade — não remover.** Antes de pagar não existe música, só a letra. Nada na tela pode dizer ou sugerir "ouça a sua música".

**Servidor.** `POST /api/wizard/previa-letra` passou a devolver `secoes` (letra inteira, de `secoesDaLetra` em `lib/composer/refrao.ts`: mesmas regras do refrão — rótulo de seção vira título, anotação de produção entre colchetes some, linha vazia separa estrofes). `refrao` continua indo junto (fallback quando a letra não tem como ser separada). Testado em 29 letras reais do banco: nenhuma vazia, 28 com refrão identificado. **Risco assumido pelo Audrei:** a letra completa sai do servidor antes do pagamento (antes, de propósito, só o refrão saía); dá para copiá-la. O que se vende é a música cantada.

**Corrida corrigida junto.** Quem saía do passo 5 enquanto a letra era escrita e voltava disparava uma 2ª geração; a 1ª chegava depois e **trocava a letra no meio da leitura**. Agora cada pedido de prévia tem número (`previaReq` no `CriarClient`) e resposta de pedido antigo é descartada. As duas gerações ainda contam no teto da sessão (o servidor não sabe que a 1ª foi abandonada).

**Medição.** O degrau do funil continua `previa_letra:revelada` (o teste A/B §6.4 decide por ele, e ele acontece antes desta tela — por isso a mudança pôde entrar com o teste rodando). Novo sinal: `previa_letra:leu_tudo` quando o fim da letra entra na tela. A métrica que importa é **refrão → pagamento** (antes: 2 de 7 no anúncio). Com ~8 refrões por semana, leva semanas para ter número; não dá para provar em dias.

**Movimento.** Só CSS, sem biblioteca. Com `prefers-reduced-motion` a festa some e a letra aparece inteira e parada. Testado no celular e no desktop, tema claro e escuro, versões A e B.

**Próximo nível proposto (não feito):** tocar um trecho da **própria** música antes do pagamento (geração no Suno para quem viu a letra e deixou os dados) — junto com a rodada 2 do teste A/B, depois de 02/12.

### 6.6 Plano e contato na tela da letra — fase 1 do funil em 4 telas (2026-12-02)

**Por quê.** Na pamela-v4, 6 pessoas viram a letra pela versão B e só 1 abriu o pagamento. Entre a letra e o PIX havia três telas (dados → /produtos → pagamento), e a emoção da revelação esfriava no caminho. Funil-alvo combinado com o Audrei: **história → estilo → letra + planos → pagamento**. Esta é a fase 1. A fase 2 é o fluxo único (fim do A/B, com o "Me ajude a contar a história" em janela e os campos essenciais da ocasião na tela de estilo). A fase 3 é o "Adicionar fotos" pelo valor cheio.

**Como ficou** (`app/criar/PlanosNaLetra.tsx`, abaixo da letra revelada, nas versões A e B):
- **Todos os planos de música** aparecem: Essencial, Retrospectiva e Premium.
- **Quem chega com um plano escolhido** (anúncio, home, retomada) vê **só esse plano**, aberto, sob o título "Sua escolha", com um **"Trocar"** que abre a lista (desde 03/12/2026; antes a lista inteira voltava e a caixinha de plano do topo repetia a escolha — ela agora some no passo 5). Sem origem, aparece a lista sem nada marcado, e o botão diz **"Escolha o seu plano ↑"**: ao tocar, ele rola até os planos e avisa.
- **Pacote de créditos — escolha de verdade desde 03/12/2026.** Antes ele só entrava por um link que levava à /produtos, e quem tocava no pacote na home chegava à letra com ele "escolhido" no topo, nenhum plano marcado na lista e o botão cobrando R$ 49,90 de um pagamento sem vínculo com a música. Agora:
  - fora da lista dos planos (não é plano de música), mas aparece como cartão marcado quando é o escolhido, com "esta música + 9 pra criar depois", o preço por música e os itens do Essencial (é o que cada crédito paga — produto com `credit_price`);
  - é oferecido **dentro dos detalhes do Essencial** ("Vai fazer mais de uma? 10 músicas por R$ 49,90 · Escolher o pacote"). O link solto saiu;
  - "Ver como fica" do pacote mostra a prévia do Essencial, mas "Escolher" ali mantém o pacote;
  - no clique do botão, `handleFinalizar` cria o pedido da música e chama `POST /api/creditos/comprar` com `pedidoPendente` = esse pedido, indo **direto ao /checkout** do pacote (com `voltarPara`). Pago, o 1º crédito paga a música (vínculo `pacote_para_pedido`, migração 077). No app com compra bloqueada continua indo à /produtos.
- Os detalhes abrem ali mesmo, um plano por vez, com a lista ✓/✕ que agora vive em `lib/planoItens.ts`. A /produtos usa a mesma lista, então as duas telas nunca prometem coisas diferentes. "▶ Ver como fica" abre a `VerComoFica`.
- **Contato:** só nome e e-mail ("O link da música chega no seu e-mail."). Para quem está logado, o e-mail da conta aparece como texto. Os termos também ficam aqui.
- O botão fixo diz **"Quero ouvir cantada · R$ X →"**. O pedido nasce nesse clique e vai **direto ao /checkout** com o plano escolhido.
- Nestes casos o pedido ainda passa pela /produtos: nenhum plano escolhido, compra bloqueada no app (`useBloquearCompraNoApp`), produto com prazos de entrega ou produto físico. Cupom e crédito continuam funcionando, porque o checkout tem os dois.

**WhatsApp virou opcional** (`lib/validators/order.ts`, que aceita `""`; e o passo 4). No /checkout, se o pedido não tem WhatsApp, aparece um campo opcional "avisamos quando a música ficar pronta". Ele salva ao sair do campo, via `PATCH /api/orders/[id]`. **Desligado em 02/12/2026** (pedido do Audrei: menos campo antes do Pagar) pela constante `PEDIR_WHATS_NO_CHECKOUT` no topo de `app/checkout/page.tsx`; o código ficou, reativar é trocar para `true`. Hoje, portanto, o pedido novo sai sem WhatsApp.

**Na versão B** os dados saíram do fim do wizard (estilo → letra → pagamento). Sessão retomada no passo 4 cai no 5. A versão A segue igual até a fase 2.

**Medição.** `previa_letra:plano:<id>` ao escolher o plano na letra; `recepcao:historia_quero` (B) ou `previa_letra:quero_ouvir` (A) no clique do botão.

**Fase 2a — fluxo único (2026-12-02).** O A/B acabou: anúncio **e** orgânico começam em "Para quem é a música?" + "Conte a história".
- A 1ª tela não tem mais os atalhos de ocasião. O texto de exemplo diz que cabe pessoa, empresa, pet ou música própria. O contador só aparece depois de 3.500 caracteres (teto de 4.000). Abaixo dos botões: "Na próxima tela você escolhe o ritmo e já vê a sua letra completa, com rima."
- **"Me ajude a contar a história"** (botão com contorno, abaixo do "Continuar") abre a janela `app/criar/AjudaHistoria.tsx`: tema → subtema → as perguntas do admin, uma por vez, com barra de progresso. Se faltar, também pergunta o nome de quem recebe. No fim grava tema, subtema e respostas **exatamente** como a antiga versão A (`modoHistoria=false`) e vai pro estilo. Voltar do estilo reabre a janela na última pergunta. Se a pessoa desistir do guiado e escrever a história, o tema do guiado é descartado.
- **"Trocar" da ocasião** (`TemaEntendido`) abre a mesma janela: só tema e subtema para quem escreveu a história, ou o caminho completo para quem veio pelo guiado. Se a IA não achou a ocasião, a janela já abre sozinha, e escolhida a ocasião a pessoa segue direto pro estilo.
- `?tema=` do banner da home virou **dica** pra IA (`dicaOcasiao`) e é onde a janela abre. `?tema=Composição Livre` segue indo direto pra letra pronta.
- **A tela de dados (passo 4) saiu de todos os caminhos.** O estilo vai sempre pra letra, onde estão nome e e-mail. Sessão antiga parada no 4 volta pra letra. O "Corrigir meus dados" do resumo saiu, porque os campos estão na própria tela.
- Rótulo do topo: "Etapa 1 de 4 · Sua história", "2 de 4 · Estilo", "3 de 4 · Sua letra". O pagamento é a 4ª.
- Novos eventos: `recepcao:ajuda_concluida`. O evento `historia_guiado` agora marca a abertura da janela.

**Fase 2b — essenciais, sugestões e admin (2026-12-02).**
- **Migração 080.** `wizard_questions` ganhou `essencial` (boolean) e `opcoes` (text[]). `type='select'` (já existia no enum, nunca usado) vira **botões** com as `opcoes`. Em pergunta de texto, `opcoes` são **sugestões tocáveis**. Dados iniciais:
  - Chá revelação: a pergunta 3 virou "Menino ou menina?" (Menino / Menina / Ainda não sei), e entrou "Qual o nome do bebê?" com a sugestão "Ainda não escolhemos".
  - Homenagem a Família: sexo em botões, e o nome também é essencial.
  - Pedidos de namoro e de casamento: a frase do pedido, com sugestões.
- **Admin** (`/admin/wizard/…/{subtema}`): casa "Essencial", campo de opções ou sugestões (uma por linha) e tipo "Escolha (botões)". Essencial é **sempre obrigatória**, porque resposta vazia quebraria o pedido (`answer` exige texto) e mudaria o contexto da letra.
- **IA** (`classificarHistoria`, a mesma chamada que escolhe a ocasião) devolve também:
  - `essenciais`: os da ocasião que a história **não** respondeu, por código E1, E2…, nunca pelo texto da pergunta;
  - `ritmos`: até 3, da lista oficial;
  - `emocoes`: 6, da lista de 15.
  Resposta estranha mostra **todos** os essenciais da ocasião. Testado com Gemini real em 4 histórias: chá sem sexo pede os 2, chá com "menina, Helena" não pede nada, pedido de namoro pede a frase, despedida de pet traz emoções tristes e íntimas.
- **Tela de estilo:**
  - Bloco "Pra letra ficar certinha" no topo, só com os essenciais que faltam, validados antes do estilo.
  - Selo **"combina"** nos ritmos sugeridos. A IA não escolhe nada: é só sugestão.
  - **6 emoções** (as da IA; sem IA, as 6 primeiras) + "Ver todas as 15 emoções". Se a emoção escolhida não está entre as 6, a lista abre inteira.
- **"Trocar" a ocasião** chama `/api/wizard/historia` com `fixo` (a ocasião escolhida), e a IA confere os essenciais **dessa** ocasião. Enquanto isso, o "Continuar" espera.
- **Ordem no pedido e na prévia:** `perguntasDaHistoria(extra, essenciais)` = história → extra → essenciais. Fonte única no wizard e em `buildSessionContext` (sessão grava `essenciais`). Retomada por `?orderId` devolve as perguntas depois da história como essenciais, na mesma ordem (o contexto só depende da ordem).
- **Janela guiada:** pergunta de escolha vira botões (um toque responde e avança) e texto mostra as sugestões. Campo curto aceita 1 caractere (nome "Lu").

### 6.7 "Adicionar fotos" depois da compra — fase 3 do funil (2026-12-02)

**Decisão do Audrei:** quem comprou plano **sem fotos** (Essencial) compra as fotos à parte pelo **valor cheio**, **não pela diferença**. Cobrar a diferença ensinaria a comprar o Essencial e "subir" depois, canibalizando o plano com fotos.

**Duas opções + cupom (migração 082, pedido do Audrei no mesmo dia):**
- `upgrade-fotos` — **Fotos**, R$ 69,90, 15 fotos (espelha a Retrospectiva).
- `upgrade-fotos-premium` — **Fotos Premium**, R$ 99,90, 25 fotos + **QR Code** + **revisão** (espelha a Retrospectiva Premium). Inativo também.
- As duas com `aceita_cupom=true` (o checkout mostra o campo; a chave fica em Admin → Produtos). Cupom de 100% passa pelo `payments/free` → `ensurePaymentPrep` → libera igual. Atenção: cupons de 100% ativos (FIZMUSIC30M, sem validade) também liberam as fotos.
- QR Code e revisão chegam na música por `orders.qrcode_extra` / `orders.revisao_extra`, gravados no pagamento a partir do produto comprado (cópia do vendido). Recurso efetivo = do plano **OU** extra (`featuresFromProduct(produto, extras)`, `EXTRAS_COLUMNS`). Colunas e não FK pra `products` porque uma segunda FK orders→products deixaria ambíguo todo embed `products(...)`.
- Ids em `UPGRADE_IDS` / `ehProdutoDeFotos()`. O checkout e o `/criar` repetem os dois ids literais (importar `lib/fotosUpgrade` traria o módulo de e-mail pro cliente).
- `/adicionar-fotos/{token}` mostra as duas, cada uma com o próprio botão; só lista como vantagem o que a música ainda não tem. `POST /api/orders/adicionar-fotos` recebe `produto`; trocar de opção reaproveita o mesmo pedido em aberto (troca o `productId`).

O desconto de fidelidade **vale** (o checkout já mostra e o `payments/create` já cobra igual; tirar de um lado só faria o valor mostrado ser diferente do cobrado).

**Modelo (migração 081):**
- Produtos `upgrade-fotos` e `upgrade-fotos-premium` (**inativos**: não aparecem em vitrine nenhuma — não marcar "Ativo", senão viram plano no /produtos e no /criar e quem escolhe não consegue pagar; preço e recursos se mudam no admin de produtos), `loyalty_discos` 0, sem crédito.
- A compra é um **pedido à parte**, ligado à música por `orders.upgrade_de_pedido` (mesmo desenho do pacote no funil, migr. 077). Assim ela passa por checkout, PIX, alerta de duplo pagamento e conciliação que já existem, com o próprio registro em `payments` (que é 1:1 com o pedido).
- Ao confirmar o pagamento, a **música** ganha `orders.fotos_extra`. Limite efetivo de fotos = **maior** entre `products.photo_limit` e `fotos_extra` — em `getPhotoLimit`, `getPlanFeatures` e `featuresFromProduct(produto, fotosExtra)`. Novo leitor de recursos do plano **tem** que passar o `fotos_extra`, senão quem pagou não vê as fotos. O `productId` da música **não muda** (o webhook reconcilia com o pagamento original e desfaria a troca).

**Onde a liberação acontece (`lib/fotosUpgrade.ts`):**
- `aplicarUpgradeDoPedido` roda no **topo do `ensurePaymentPrep`** (antes do pacote): compra de fotos não tem letra, não gera disco nem `photo_token`. Idempotente pelo `update … where fotos_extra < N`: só um caminho ganha, registra `fotos_adicionadas` no histórico da música e manda o e-mail "Fotos liberadas" com o link `/pedido/{token da música}/fotos`.
- Cartão aprovado na hora (`payments/create`, o único caminho que não passa pelo prep) chama `aplicarUpgradeDoPedido` direto e **não** concede disco.
- Travas (`recusaDeUpgrade`) em `payments/create`, `payments/free` e `pagarPedidoComCredito`: compra de fotos só se paga com um produto de fotos, e produto de fotos só paga compra de fotos (o `productId` vem do navegador).

**Portas de venda** — todas levam a `/adicionar-fotos/{photo_token da música}` (sem login; prévia "Ver como fica" com fotos, preço, botão que chama `POST /api/orders/adicionar-fotos` e vai ao /checkout):
- **E-mail de entrega** (`sendMusicDeliveryEmail` → `adicionarFotos`, preenchido por `ofertaDeFotos` nos dois caminhos de entrega: `entregar` do admin e `notifyMusicReady`).
- **Música entregue na área do cliente** (`VersoesEntregues`, plano sem fotos e link ativo): cartão de destaque com fotos de exemplo, preço "a partir de" (`ofertaFotos`, calculado em `GET /api/orders` a partir de `opcoesDeFotos`) e botão cheio, logo depois do passo "Veja como ficou e mande". Desde 02/12/2026 a tela não tem abas: é uma sequência de passos numerados — Ouça e escolha → Suas fotos (resumo; o gerenciador abre numa janela em portal, `data-zona-escura`) → Veja como ficou e mande → Faça a surpresa (QR) → pedir para refazer. O aviso "Ajustamos o estilo" aparece uma vez por pedido (localStorage `fiz:aviso-estilo-visto`).
- **Próxima música pelo pacote** (03/12/2026, `ProximaPeloPacote` em `VersoesEntregues`): na música sem fotos (Essencial, e a paga com crédito, que vira Essencial), abaixo da oferta de fotos, um cartão menor "Faça a próxima por R$ 4,99" (`ofertaPacote` em `GET /api/orders`: o pacote ativo mais barato). O botão leva a `/criar?produto=<pacote>`, onde o pacote já é escolha de verdade. Quem tem saldo (`/api/creditos`) vê "Você tem N músicas no seu pacote" e "Criar a próxima" no lugar da oferta.
- **Barra de etapas do topo** (`JourneyProgress`, 03/12/2026): passou a ter as mesmas 4 etapas do rótulo "Etapa N de 4" do /criar — História · Estilo · Letra · Pagamento. Antes era Ocasião · Experiência · Finalização · Aproveite e ficava no 1 o wizard inteiro. /produtos e /checkout marcam 4; /sucesso marca tudo concluído (`current={5}`).
- **Página de enviar fotos** (`/pedido/{token}/fotos`): com limite 0 mostra a oferta em vez da grade que só dava erro.
- **Aviso antes da compra** (`PlanosNaLetra`): debaixo do plano sem fotos, "Quer fotos depois? Dá pra adicionar à parte, a partir de R$ 69,90 — o mesmo valor da Retrospectiva, que já vem com elas." (o e-mail de entrega também diz "a partir de").

**Elegível** (`elegivelParaFotos`): música paga, de plano sem fotos, com `fotos_extra` 0, que não é pacote nem outra compra de fotos. 47 músicas pagas eram elegíveis no dia da migração.

**A compra fica fora de:** lista de pedidos do cliente (`/api/orders`), repescagem (`cron/recovery`), fila de produção (já filtrava por `lyricsApproved`), funil (`track("pago")` não dispara). O `/sucesso` tem tela própria ("Fotos liberadas!" + "Enviar minhas fotos", e no premium conta que QR Code e revisão vieram junto); o checkout esconde crédito, a barra de etapas e o WhatsApp opcional (o cupom aparece desde a 082).

**Reembolso das fotos** (Política, §4.1: integral em 7 dias, desfaz a liberação): **não há automação** — o webhook não trata estorno. Ao reembolsar, zerar à mão os extras da música (`update orders set fotos_extra = 0, qrcode_extra = false, revisao_extra = false where id = '<música>'`). Premium com revisão já pedida: segue a regra geral de sob medida (Política §4.1).

Também nesta fase: o e-mail "pagamento confirmado" deixou de convidar o Essencial a "adicionar fotos" (prometia de graça o que agora custa R$ 69,90), e a página de fotos passou a não contar a capa da IA no limite (o servidor nunca contou; a tela escondia uma vaga).

## 7. Rotas (resumo)

### 7.1 Páginas públicas
`/`, `/criar`, `/produtos`, `/checkout`, `/sucesso`, `/entrar`, `/auth/callback`, `/minha-musica`, `/pedido/[token]/fotos`, `/preparar/[token]`, `/contestar/[orderId]`, `/m/[slug]`, `/feedback/[token]`, `/legal`, `/legal/[slug]`, `/quem-somos`, `/contato`, `/health`.

### 7.2 Páginas admin (protegidas por `proxy.ts`)
`/admin`, `/admin/login`, `/admin/pedidos(/[id])`, `/admin/producao(/preview/[orderId])`, `/admin/produtos`, `/admin/wizard(/[occasionId]/[subcategoryId])`, `/admin/compositor`, `/admin/operacao`, `/admin/musicas`, `/admin/crm`, `/admin/cupons`, `/admin/logs`.

### 7.3 APIs principais

**Pedidos/jornada:** `POST/GET /api/orders`, `GET/PATCH /api/orders/[id]`, `GET /api/orders/[id]/status`, `POST /api/orders/[id]/fotos`, `POST /api/orders/[id]/contestar`, `POST /api/orders/[id]/aceitar-entrega`, `GET/PUT /api/wizard-session`, `GET /api/wizard`, `POST /api/wizard/previa-letra` (letra antes de pagar: inteira desde 30/11, §6.5), `POST /api/wizard/historia` (versão B: tema e pergunta extra pela IA — §6.4), `GET /api/produtos`, `GET /api/preparar/[token]`.

**Letra por IA:** `GET/POST /api/orders/[id]/letra`, `POST /api/orders/[id]/letra/gerar`, `POST /api/orders/[id]/letra/reprocessar`, `POST /api/orders/[id]/letra/aprovar`.

**Música por IA:** `POST /api/suno/callback` (webhook KIE), `POST /api/orders/[id]/musica/escolher`, `GET /api/orders/[id]/musica/download`, `POST /api/admin/producao/[id]/suno` (ações: gerar/regenerar/liberar/sincronizar).

**Pagamentos:** `POST /api/payments/create`, `POST /api/payments/confirm`, `POST /api/payments/webhook`, `GET /api/payments/status`, `POST /api/payments/free` (pedido zerado por cupom 100% — ver §12.3).

**Cupons:** `POST /api/coupons/validate` (preview); relatório/lista em `GET /api/admin/cupons`.

**Conta/vínculo:** `POST /api/conta/claim`, `GET /api/conta/claim/confirm`, `GET/POST /api/conta/link-order`.

**Fotos:** `/api/pedido/[token]/fotos`, `/api/admin/pedidos/[id]/fotos`.

**Feedback:** `GET/POST /api/feedback/[token]`.

**Admin:** `/api/admin/auth`, `/api/admin/produtos/*`, `/api/admin/wizard/*`, `/api/admin/producao/[id]` (+ `/entregar`, `/upload-url`, `/aceitar-revisao`), `/api/admin/pedidos/[id]`, `/api/admin/payments/sync`, `/api/admin/payment-alerts/[id]`, `/api/admin/crm/*`, `/api/admin/compositor`, `/api/admin/operacao/purge`.

**Automação:** `GET /api/cron/recovery` (repescagem + expurgo), `GET /api/cron/feedback-emails`.

---

## 8. Pagamentos (Mercado Pago)

- **Checkout Bricks** no `/checkout`, cartão/PIX/boleto, parcelamento até 12x.
- **PIX na tela:** QR + copia-e-cola vêm na resposta do pagamento; polling (`/api/payments/status`) confirma sem sair da tela.
- **Retomada do PIX em aberto (2026-12-02):** ao reabrir o checkout, o PIX pendente do pedido só é reaproveitado se for do **mesmo plano** e de valor **não maior** que o da tela (`/api/payments/status` devolve `pagamento: {productId, amount}`). Antes, qualquer PIX pendente era retomado e a pessoa que trocava de plano via o QR (e o valor) do plano antigo, sem chegar ao formulário — o cancelamento do PIX anterior em `payments/create` nunca rodava. Agora, plano diferente → abre o formulário, e o novo PIX cancela o antigo.
- **Tela do PIX pensada pro celular (2026-12-02):** quem compra pelo anúncio está no celular e não consegue ler o QR da própria tela. A ação principal é **"Copiar código PIX"** com o valor em destaque e 3 passos de Copia e Cola; o QR fica embaixo, "Está no computador?". Se o navegador bloquear a cópia (navegador do Instagram), o código fica selecionado e aparece a dica de segurar o dedo.
- **Eventos do checkout** (evento `checkout`, em `site_events`): `pix_gerado`, `pix_retomado`, `pix_outro_plano`, `pix_copiado`, `pix_copia_falhou`, `erro_brick`, `erro_pagamento` — para enxergar onde o PIX morre (gerou e não copiou? copiou e não pagou?).
- **Vínculo pagamento↔pedido:** `external_reference = orderId`.
- **Anti-duplo-pagamento (3 camadas, 2026-06-16):**
  1. `payments/create` recusa (`409 alreadyPaid`) se o pedido já está `PAID`.
  2. Checkout, ao abrir, verifica o pedido e redireciona pra `/sucesso` se já pago.
  3. **Alerta de duplicidade** (`lib/paymentAlerts.ts`): se chegar um pagamento aprovado com `mpPaymentId` diferente do já registrado, grava em `payment_alerts`, avisa por e-mail, **não sobrescreve** o pagamento original. Tela `/admin/logs`.
- **Integridade produto/valor (2026-06-19)** — bug de "tela desatualizada" (cliente volta com bfcache, troca de produto, paga — pedido saía errado):
  1. `payments/create` **ignora preço vindo do cliente**, busca `products.price` no banco (server-authoritative); recebe `productId`, não `price`.
  2. Antes de gerar novo PIX, **cancela o PIX pendente anterior** (nunca existem 2 QRs pagáveis simultâneos).
  3. `payments.productId`/`deliveryOptionId` guardam o produto DAQUELE pagamento específico; na aprovação, o **pedido reconcilia** com o que foi realmente pago.
- **Valor exibido considera entrega + cupom** — bug corrigido 2026-07-05: `payments` chega como array do Supabase (ver §5); telas que faziam `.payments?.amount` sem `[0]` mostravam preço errado ou nem mostravam. Corrigido normalizando na API (`/api/orders` e `/api/orders/[id]`).
- Idempotency key do MP **não implementada de propósito** (fecharia a janela de corrida, mas atrapalharia retry de pagamento recusado).

---

## 9. Música por IA — Suno via KIE.ai

Maior integração do projeto. Provedor: **KIE.ai** (agregador multi-modelo, mais estável que wrapper direto da Suno), gera via modelo Suno v5, sem marca d'água, uso comercial autorizado por escrito.

### 9.1 Fluxo automático

1. Cliente aprova a letra (`POST /api/orders/[id]/letra/aprovar`) → `orders.status` vira `IN_PRODUCTION` **nesse exato momento** (independe do Suno funcionar ou não).
2. Se o modo de produção (`composer_settings.suno_mode`) não é `manual`, dispara `triggerSunoGeneration` em background (`after()`) — chama `POST https://api.kie.ai/api/v1/generate` (prompt = letra aprovada, style = estilo+emoção, vocalGender ← voiceType, title, callBackUrl, model padrão V5). Retorna `taskId`; `sunoStatus` vira `GENERATING`.
3. KIE processa (~1min) e chama o **webhook** `POST /api/suno/callback` com as faixas (2 versões geralmente). `lib/suno/ingest.ts` (`ingestSunoResult`) baixa os MP3s pro bucket `songs`, gera **LRC sincronizado automático** (via endpoint `get-timestamped-lyrics`, agrupando palavras por linha), define título/homenageado automáticos (Gemini, só se ainda vazio), baixa a **capa gerada pela IA** e a define como capa do pedido (nunca uma foto do cliente).
4. `sunoStatus` vira `RELEASED` (modo `auto` — libera direto pro cliente) ou `READY` (modo `review`/`manual` — aguarda o admin clicar "Liberar versões" no painel de Produção).
5. Cliente escolhe a versão principal (`POST /api/orders/[id]/musica/escolher`) → `orders.status` vira `DELIVERED`. Pode trocar a principal depois (idempotente).
6. **Fallback de polling**: se o webhook falhar/atrasar, botão "🔄 Sincronizar" (e auto-poll a cada 12s enquanto `GENERATING`) consulta `record-info` na KIE e processa do mesmo jeito (`ingestSunoResult` é reutilizado).

### 9.2 Duas camadas de status — não confundir

| Camada | Onde | Valores |
|---|---|---|
| **Etapa do pedido** (`orders.status`) | Abas no topo de `/admin/producao` | `PENDING` (Aguardando) / `IN_PRODUCTION` (Em produção) / `DELIVERED` (Entregue) |
| **Estado da música** (`orders.sunoStatus`) | Painel "Música por IA" dentro do pedido | `null` / `GENERATING` / `READY` / `RELEASED` / `FAILED` |

O clique em "Gerar" **não** move a etapa do pedido. O que move é aprovar a letra (→ Em produção) e a escolha/liberação da versão (→ Entregue). Um pedido pode estar "Em produção" com a música já "Pronta p/ liberar" — são independentes por design ([project_fizmusica_status_producao]).

### 9.3 Se der erro ou demorar

- **Falha do Suno** (qualquer momento): só `sunoStatus` vira `FAILED` com o motivo real do erro — **`orders.status` NÃO volta pra "Aguardando"**, continua "Em produção". Não há retry automático; precisa clique manual em "🔁 Gerar novamente". Mesma lógica pra revisão automática: o pedido de revisão já nasce "Em produção", só avança de verdade quando a letra é reaprovada.
- **Resposta tardia da API**: coberta por webhook (a qualquer momento) OU pelo botão/poll de sincronização — ambos convergem pro mesmo processamento (`ingestSunoResult`).

### 9.4 Regras de produto definidas ao longo do projeto

- **Ambas as versões ficam disponíveis** pro cliente (não é "admin escolhe 1") — o cliente escolhe e pode trocar depois.
- **Capa é sempre a imagem da IA**, nunca foto do cliente — fotos do cliente aparecem só no carrossel do player.
- **Fotos são gate, não bloqueio**: cliente precisa confirmar ou pular explicitamente antes de aprovar a letra, porque depois de aprovar nada mais pode ser alterado (gate de irreversibilidade).
- **3 modos de produção** (`composer_settings.suno_mode`, admin → Operação): `auto` (libera sozinho e avisa o cliente), `review` (gera mas espera admin liberar), `manual` (não dispara nada — admin gera manualmente ou sobe MP3).
- **Revisão reabre editável**: aceitar a revisão duplica o pedido com `lyricsApproved=false` e NÃO dispara a Suno — só quando o cliente reaprova (podendo aplicar a instrução da revisão, ex. "voz feminina", "mais lenta").
- **Segurança de download**: endpoint próprio (`/api/orders/[id]/musica/download`) entrega o MP3 com nome de arquivo amigável e **remove tags ID3** que expunham `suno.com/song/<id>` nos metadados do arquivo cru.
- **Fallback manual preservado**: conta oficial da Suno (Pro/Premier) continua disponível pro admin subir manualmente em casos sensíveis/publicação — a integração KIE é aditiva, não substitui.

### 9.5 Entrega tem dois caminhos — armadilha recorrente

Toda automação de "pedido pronto/entregue" (e-mail, cupom de fidelidade, criação da linha de feedback) precisa rodar em **ambos** os caminhos: o antigo manual (`POST /api/admin/producao/[id]/entregar`) e o novo da Suno (liberação automática ou escolha de versão). Já quebrou 3 vezes por esquecer um dos dois: e-mail de música pronta, e-mail de feedback, cupom de fidelidade — todos corrigidos extraindo a lógica pra um helper em `lib/` chamado nos dois pontos, sempre idempotente ([project_fizmusica_entrega_dois_caminhos]).

---

## 10. Letra por IA (Gemini)

- Gerada a partir do contexto do pedido (respostas do wizard) via `lib/composer/gemini.ts` (`generateLyrics`/`generateLyricsStream`, streaming em tempo real na tela do cliente).
- Autenticação: `GEMINI_API_KEY` (AI Studio) — **não** Vertex AI (política da organização bloqueia download de chave de service account). Chave precisa estar em modo "Paid" (créditos pré-pagos, não basta ter billing só no projeto GCP).
- Modelo configurável em `/admin/compositor` (prompt, modelo, location) — `composer_settings`, com prompt-seed default caso a tabela esteja vazia.
- Cliente pode gerar, editar manualmente, e pedir até **3 reprocessamentos por IA** antes de aprovar.
- Aprovação é o gatilho da geração musical (ver §9.1) e trava a letra (não editável depois).
- Custo ≈ R$0,01/letra.

---

## 11. Datas, geolocalização e outras particularidades técnicas

- **Fuso horário:** colunas `timestamp without time zone` no banco (ex. `orders.createdAt`) vêm sem `Z` no JSON — em componentes client (`"use client"`, rodando no fuso do navegador), `new Date(...)` interpretaria como hora local errada (~3h de diferença). Sempre usar os helpers de `lib/date.ts` (`fmtDateBR`, `fmtTimeBR`, `fmtDateTimeBR`, `dbTime`) ao exibir data do banco — nunca `new Date(valorDoBanco)` direto.
- **Estimativa de estado por IP:** `orders.customer_ip`/`customer_state` — capturado na criação do pedido, geolocalizado em background via ip-api.com (gratuito, sem chave). É uma **estimativa aproximada** (faixa de IP do provedor, não endereço) — declarada na Política de Privacidade como finalidade nova de um dado já coletado (IP já era logado por segurança).
- **Payments como array:** ver §5 e §8 — relacionamento 1:1 do Supabase sempre chega como array no embed do PostgREST, nunca normaliza sozinho.
- **Grandfathering de gates novos:** ao adicionar um gate/filtro sobre uma coluna nova (ex. o gate de `lyricsApproved` na fila de Produção), sempre fazer uma migração de dados retroativa nos registros legados — já aconteceu de 19 pedidos pagos anteriores à feature sumirem da fila por ficarem com o valor default da coluna nova.

---

## 12. LGPD, expurgo, cupons e Catálogo

### 12.1 Expurgo (retenção de dados)
- **Fotos/lead de pedido NÃO pago:** expurgo automático (cron diário) — fotos (obrigatório LGPD, imagem de terceiro sem compra) e lead (interesse legítimo, prazo declarado). Os prazos são parametrizáveis em `/admin/operacao` (`purge_settings`); em produção hoje: `photos_days = 15`, `lead_days = 15` — unificados de propósito (2026-08-23): apagar só a foto e deixar o cadastro do pedido vivo por mais tempo não fazia sentido. Relatório em `purge_log` — **linha por execução, inclusive execução que não apagou nada**, e é isso que dá pra usar como sinal de saúde: buraco de dias no log significa que o cron não rodou.
- **Sessões do wizard** (`wizard_sessions`, jornada sem login): apagadas pelo **mesmo `lead_days`** dos pedidos — de propósito, porque dois prazos separados poderiam divergir e a história sobreviveria ao pedido que ela duplica. Guardam respostas, dados de contato e a letra da prévia, então são dado pessoal como qualquer outro. Efeito colateral assumido: link de recuperação `/criar?sessao=…` com mais de 15 dias deixa de funcionar. O contador de prévias por IP (`preview_rate_limit`, único derivado de IP do sistema) é limpo aos 7 dias.
- **Pedido PAGO nunca expurga por completo** (CDC/fiscal, 5 anos).
- **MP3/letra NUNCA são apagados**, mesmo quando o link expira — a Licença de Uso já garante à empresa o direito de reter a obra ("propriedade exclusiva", pode integrar "playlists e catálogos musicais"), independente de opt-in. O que existia antes (apagar o MP3 "em definitivo") contradizia esse direito.
- **Quando o link expira** (`music_enabled`/`music_days`, painel Operação): `generated_music.link_disabled_at` é marcado (não apaga nada) e, **no mesmo evento**, as **fotos do pedido são removidas** (arquivo + linha, capa da IA inclusa) — decisão foi "mesmo evento", não "mesmo prazo", porque fotos (imagem de pessoa real) são tratadas de forma mais sensível que a obra musical nos termos legais.
- Link desativado mostra tela "não está mais disponível" (não 404 cru) em `/m/[slug]`.

### 12.2 Autorização de publicação
- Cliente opta (`orders.publication_consent`) se autoriza a música ser publicada em catálogo/playlist futura. Com opt-in, a obra pode ser divulgada com nomes/história reais tal como na letra (sem precisar anonimizar). **Nunca revela quem pagou, nunca usa fotos do cliente**, mesmo com opt-in.
- **Catálogo** (`/admin/musicas`): lista todas as músicas geradas (link ativo ou desativado) com views, consentimento de publicação, código do pedido — decisão manual futura de curadoria de playlist, não automática.

### 12.2.0 Nome: SpotFiz (antes "Rede Fiz Música") — 2026-10-10
- A Rede passou a se chamar **SpotFiz**: aba do app (no lugar de "Músicas"), título no topo da aba (acima da busca), home, perguntas frequentes, página pública `/rede/[id]`, prévia do link e os **termos** (01, 02, 03, 05, 07, 09). Nas definições dos termos: *"SpotFiz (antes chamado "Rede Fiz Música", também referido como "Rede")"* — mantém válidas as autorizações dadas com o nome antigo e deixa as frases curtas ("sai da Rede") corretas.
- Nomes avaliados e descartados: SpotMusic (já existe um app com esse nome na Play), Play Music (produto do Google), Discover Music (genérico, inglês, não cabe na aba).
- **Pendente:** ficha da Play Store (`docs/play-store/ficha-e-formularios.md`) ainda diz "Rede Fiz Música" — atualizar depois da aprovação do teste fechado.
- **Sem total de músicas na tela por enquanto** (decisão do Audrei): sem "· N músicas", sem números nas pílulas de filtro, sem "(N restantes)" e sem "de N" nas posições. Os totais continuam calculados na API.

### 12.2.1 Denunciar música da Rede (2026-10-07)
- Exigência da política de conteúdo gerado por usuário da Play Store; vale igual no site.
- Botão **"Denunciar esta música"**: bandeira discreta no player cheio (só música da Rede de OUTRA pessoa) e link no pé de `/rede/[id]`. Modal `app/components/DenunciarMusica.tsx`, motivos em `lib/denuncia.ts` (ódio, sexual, nome/imagem sem autorização, direitos autorais, outro com texto obrigatório). **Funciona sem conta.**
- `POST /api/rede/denunciar`: só aceita música que está na Rede; IP guardado só como hash; no máximo 5 denúncias por IP em 24h e uma por música. Grava em `music_reports` (migração 066, `on delete cascade`, RLS sem policy), registra `musica_denunciada` em `order_events` e manda e-mail ao admin (`sendMusicReportNotification`).
- **A denúncia não tira nada do ar sozinha** (senão um concorrente derrubaria qualquer música). Quem decide é o admin no Catálogo: selo "🚩 N denúncias" com os motivos, filtro "Só denunciadas", e os botões **tirar da Rede / voltar à Rede / manter**. Toda decisão encerra as denúncias abertas.
- "Tirar da Rede" grava `orders.rede_oculta = true` — flag do ADMIN, separada do `publication_consent` (escolha do CLIENTE, nunca alterada aqui). **Na Rede = `publication_consent` E `status = DELIVERED` E NÃO `rede_oculta`.** Essa regra está repetida em: catálogo, letra do catálogo, contagem de plays, playlists, `/api/audio`, aplauso, `/rede/[id]` (404) e nos agentes de conteúdo (storyboard, roteiro, generate, video-ingredients, video-partes, publish). Ponto novo que decida "está na Rede" tem que conferir as três.
- O dono continua ouvindo a própria música oculta (caminho do dono em `/api/audio`); na área dele some o selo "na Rede" e o compartilhar.

### 12.2.2 Aplauso da Rede (regra vigente desde 2026-10-09)
- Medidor de 1 a 10 palmas por pessoa por música (`music_applause`, uma linha por pessoa). Sem cota diária. A soma das palmas alimenta o ranking/destaque da Rede.
- **Ajustável (para mais ou para menos, mínimo 1) só na primeira hora** depois do PRIMEIRO aplauso; depois fica fixo. Ajustar não renova o prazo. Regra no banco (`aplaudir`, migração 067); a API devolve `editavelAte` e responde 409 `travado` fora da janela.
- Na tela (`AplausoBarra.tsx`): dentro da hora mostra "ajustar até HH:MM"; depois, um 🔒 e, ao tocar, a explicação (o ranking é feito com as palmas, mudar depois seria injusto). Visitante não arrasta: vê o total e "Toque para aplaudir" (abre o convite de conta).
- O medidor trata o dedo direto (posição na largura = 0–10). **Não usar `<input type=range>` invisível sobre o desenho**: no iPhone ele só responde tocando a alça, e o "aumentar" passou 3 semanas sem funcionar por isso.
- Funções `aplaudir`/`aplauso_estado` são SECURITY DEFINER e só o `service_role` executa — até a 067 o `anon` podia chamá-las direto e aplaudir em nome de qualquer usuário.

### 12.2.3 Minhas músicas publicadas (2026-10-09)
- Aba Músicas, só logado, abaixo das playlists (`MinhasPublicadas.tsx`). Um cartão por música ENTREGUE: situação (🌐 na Rede / 🔒 só você / 🙈 tirada pela equipe), 👏 palmas (sem as do próprio dono, como no destaque), ▶ reproduções, posição em reproduções (total de sempre) e no ranking do Top 10 (reproduções de 30 dias — mesma ordem de `app/api/catalog`; mudou lá, mudar em `app/api/minhas-musicas/desempenho`).
- Publicar abre o `PublicacaoConsent` completo (consentimento com valor legal, não interruptor). Tirar da Rede é direto, com confirmação. Música com `rede_oculta` não é republicável por aqui.

### 12.3 Cupons
- Tabela `coupons` (código, tipo %/valor, valor mínimo, limite de usos, validade, ativo).
- Aparecem em 4 jornadas: e-mail de repescagem dia-3 (auto-aplica via link), campo no checkout, banner público em `/produtos`, cupom de fidelidade pós-entrega.
- **Cupom público não se auto-aplica** — só desconta se o cliente digitar/aplicar manualmente (correção feita após bug de auto-aplicação indevida).
- Validação de preview via `/api/coupons/validate`; autoridade final é sempre o `checkout/create`, que revalida.
- **Atribuição por pedido:** ao criar a cobrança, `orders.coupon_code` + `orders.discount_amount` são gravados (todos os métodos, inclusive PIX). É a base do relatório e da contagem de usos.
- **Usos = pedidos PAGOS com aquele `coupon_code` (derivado, não contador).** Antes existia `coupons.used_count` incrementado só no cartão aprovado na hora — PIX (confirm + webhook) nunca contava, e em produção o EUQUERO tinha 6 conversões reais aparecendo como 0. Correção 2026-07-11: `countCouponUses()` em `lib/coupons.ts` conta `orders` PAGOS com o código; `checkCouponActive`/`getActivePublicCoupon` e o limite `max_uses` passam a usar isso. O campo `used_count` no banco ficou **obsoleto** (não é mais lido nem escrito). A tela `/admin/cupons` recebe o valor derivado pela API.
- **Relatório de conversão por cupom** (`/admin/cupons`, `GET /api/admin/cupons`): por cupom mostra vendas pagas, receita, desconto concedido e testes grátis (R$ 0), derivado de `orders` PAGOS + `payments`. Serve pra **comissão de influenciador/youtuber** — um código único por youtuber (`JOAO20`) faz cada linha ser a conversão dele.
- **Cupom que zera o total (100%) → caminho "pedido grátis":** o Mercado Pago não cobra R$ 0. Quando um cupom válido zera o total, o checkout troca o Brick do MP por um botão "Concluir pedido grátis" → `POST /api/payments/free`. O endpoint revalida o cupom no servidor, exige `finalTotal === 0`, marca o pedido PAGO, registra `payments` de R$ 0 (`mpPaymentId = FREE-<orderId>`, vira "teste grátis" no relatório) e roda `ensurePaymentPrep` (idempotente). Quantidade de testes é controlada pelo `max_uses` do cupom. Uso pensado: youtuber testar a plataforma antes de fechar parceria.

---

## 13. Banco de dados — nota sobre Prisma

`prisma/schema.prisma` e `prisma/migrations/*.sql` existem só como **referência/documentação** — não há `PrismaClient` nem `pg` client rodando em runtime em lugar nenhum do código. Toda leitura/escrita é via `@supabase/supabase-js`. Migrações novas: escrever o `.sql`, aplicar manualmente no SQL Editor do Supabase, verificar via REST antes de subir código dependente (ver §3).

---

## 14. Auditoria (histórico de ações do pedido)

Tabela `order_events` (append-only): `orderId, type, detail, actor ('cliente'|'admin'|'system'), created_at`, via helper `lib/orderEvents.ts` (nunca quebra o fluxo principal se falhar). 13 pontos instrumentados: pedido criado, pagamento confirmado, letra aprovada/reprocessada, foto enviada/removida, capa definida, termo de entrega aceito, revisão solicitada/aceita, versão principal alterada, música gerada/liberada. Exibido em "📜 Histórico do pedido" em `/admin/pedidos/[id]` — serve de respaldo em caso de contestação.

Motivo de existir: campos como `lyricsApprovedAt` só guardam o estado **atual** — se o cliente reprocessar a letra várias vezes ou trocar a versão principal, o banco sobrescreve sem rastro do "antes". `order_status_history` (tabela antiga do schema) nunca foi usada — esqueleto morto, substituído por `order_events`.

---

## 15. Autenticação

### Cliente — passwordless (Supabase Auth)
Link mágico (`signInWithOtp`) e Google (`signInWithOAuth`). `/auth/callback` é página client (não `route.ts`) que chama `verifyOtp` no navegador — rota server não propagava a sessão. `AuthHashHandler` (layout raiz) captura o token em qualquer página (fluxo implícito pode cair na home) e redireciona pra `/minha-musica`.

### Login com Facebook — pronto, mas escondido (2026-09-28)
Botão em `/entrar`, `/sucesso` e `/preparar/[token]` (`app/components/BotaoFacebook.tsx`), mesmo fluxo OAuth do Google; testado em produção e o mesmo e-mail caiu na mesma conta. App da Meta **separado** do app de conteúdo do Instagram (ID `1648139246875446`, só `email` + `public_profile`). Conta do Facebook sem e-mail volta para `/entrar?erro=sem-email` com explicação.

**Escondido** até `NEXT_PUBLIC_FACEBOOK_LOGIN=1`: enquanto o app não é publicado, só quem tem função nele consegue entrar, e o cliente comum veria um erro da Meta. Publicar exige **portfólio empresarial verificado**, e não existe verificação por CPF. **Parado até abrir MEI.** Retomada: verificar o portfólio com o Cartão CNPJ → religar o app ao portfólio → questionário de tratamento de dados e uso permitido → Publicar → variável na Vercel.

### Admin — cookie HMAC próprio
Senha (`ADMIN_PASSWORD`) → token assinado HMAC-SHA256, cookie httpOnly 7 dias. `proxy.ts` protege `/admin/*`; `/api/admin/*` revalida internamente.

### Quem pode criar conta (e o risco que isso trouxe)
Desde a abertura da área ao visitante, **conta sem compra é legítima** — quem quer guardar favoritos na Rede precisa de uma. O `/entrar` não recusa mais e-mail sem pedido.

A checagem de pedido (`/api/conta/check-email`) continua existindo, mas mudou de papel: não é barreira, é **detector de erro de digitação**. Quem escreve `gmial` receberia o link normalmente, criaria uma segunda conta vazia e acharia que perdeu as músicas. Por isso o aviso aparece **antes de qualquer e-mail sair**, o botão de enviar fica desabilitado enquanto ele está na tela, e prosseguir exige um segundo clique em "Criar minha conta"; corrigir o e-mail refaz a checagem.

⚠️ **Atenção operacional:** o volume de e-mail para endereços desconhecidos deixou de ser zero. O domínio é jovem e já esteve na caixa de spam. Se a entrega dos transacionais piorar, este é o primeiro lugar a investigar — freios possíveis, do mais barato ao mais drástico: captcha só no caminho "criar conta", limite por IP no `check-email`, ou voltar a exigir pedido (e então trocar os convites de favoritar por "Criar minha música"). Nota: o login com Google nunca teve essa trava — a assimetria entre os dois botões foi o que motivou a mudança.

### Vínculo de pedido à conta
Mesmo e-mail → automático. E-mail diferente e pedido recente (<24h, não vinculado) → popup na área linka e iguala o e-mail (jornada recém-paga já é a prova). E-mail diferente em geral → reivindicação confirmada por e-mail de compra. E-mail com erro de digitação → admin corrige no detalhe do pedido (bloqueado após `PAID`, evita sequestro de pedido por quem souber o `orderId`).

---

## 16. Segurança

- **RLS (Row Level Security) habilitado em todas as tabelas** (`public` schema) desde 2026-06-23, sem policies de leitura pública onde não precisa — como todo acesso sensível já era via `service_role` (que ignora RLS), habilitar RLS sem policy simplesmente bloqueia 100% do acesso anônimo/autenticado direto ao Supabase REST, sem quebrar o app. Exceções com `public read` mantidas de propósito (catálogo inofensivo): `products`, `wizard_*`.
- **Storage:** policies de leitura/escrita pública removidas dos buckets (upload sempre via `service_role` ou signed URL); bucket é `public=true` só pra servir arquivo via `getPublicUrl`, não pra listar/gravar.
- **Funções com `search_path` fixado** (`set_updated_at`, `increment_coupon_use`, `increment_music_views`) — corrige warning "Function Search Path Mutable". Obs.: `increment_coupon_use` ficou **obsoleta** desde 2026-07-11 (usos de cupom agora são derivados, ver §12.3) — a função ainda existe no banco mas não é mais chamada.
- **Upload de fotos defensivo** (`lib/imageValidation`): validação por magic bytes (assinatura real do arquivo), só JPEG/PNG/WebP (sem SVG, evita XSS), nome aleatório no servidor (sem path traversal). Limite de fotos por pedido parametrizável por produto (`photo_limit`, padrão 10).
- **Anti-hijack de e-mail:** `PATCH /api/orders/[id]` bloqueia troca de e-mail depois de `PAID`.
- **Fallback de `createServerClient()` removido**: antes caía pro anon key se a service role faltasse (silenciosamente mostraria telas vazias); agora lança erro explícito.
- **Pendências de segurança:** CSP (Content-Security-Policy) ainda não configurado — cuidado ao implementar, pode quebrar o Brick do Mercado Pago (carrega scripts/iframes de múltiplos domínios).

---

## 17. Observabilidade e deploy

- **Sentry ativo** (`@sentry/nextjs`), configs de server/edge/client, `sendDefaultPii:false`, Session Replay desligado, source maps habilitados (via `SENTRY_AUTH_TOKEN` na Vercel) — stack traces legíveis, release atrelado ao commit.
- **CI** (GitHub Actions, `.github/workflows/ci.yml`): roda `next build` a cada push/PR pra `main`, com env vars fake só pra permitir a construção dos clients (Supabase/Resend/MP são instanciados no carregamento do módulo e quebrariam sem env — build não faz request de rede real).
- **Deploy = GitHub → Vercel** (ver §3). Rotina no fim de cada sessão de trabalho: revisar erros novos no Sentry, verificar se o build passou, priorizar por impacto (🔴 pagamento/login/banco/500 > 🟠 wizard/upload/player > 🟡 layout/performance > 🟢 visual).

---

## 17.1 Performance, custo e crescimento (análise de 2026-08-28)

Levantamento feito a pedido do Audrei, com números medidos em produção — não estimados.

**Como o conteúdo é servido hoje.** Cloudflare está na frente do **Vercel** (HTML/JS). O **áudio não passa por ele**: os MP3 saem direto do Supabase Storage, que tem CDN próprio (também Cloudflare). Funciona, mas essa camada não é controlada por nós.

**Resolvido nesta rodada:**
- **Capas eram link externo que expira** (`fd6776a`) — o ingest baixava o áudio pro nosso bucket mas guardava a capa apontando pra `musicfile.kie.ai` / `tempfile.aiquickdraw.com`. Não era lentidão, era **perda de dado**: 2 capas já tinham morrido (viraram quadrado preto). 104 resgatadas via `scripts/backfill-capas.mjs`; as 2 perdidas viraram `null` (caem no gradiente da marca).
- **Catálogo sem cache** (`722f80c`) — a rota era `force-dynamic` e cada visitante disparava 4 consultas + montagem completa. Agora a parte compartilhada é cacheada 60s em memória e só a personalização (favorito, slug, apelido próprio) roda por requisição.

- **Letra viajava na listagem** (`7444f42`) — eram 76% do payload e a lista não usa letra. Agora sai por `/api/catalog/letra?orderId=` só quando o player vai tocar. Medido: **150.219 → 37.800 bytes (75% menor)**; projeção para 5.000 músicas caiu de ~9,7 MB para ~2,7 MB. A trava de publicação é repetida na rota nova de propósito — ela é acessível direto por URL.

- **Sem paginação** (`69665d4`) — o catálogo vinha inteiro. Agora páginas de 40 com "Mostrar mais": **23 KB por página, e esse número não cresce com o catálogo**. Obrigou busca e filtro a subirem pro servidor (não dá pra buscar no que não foi carregado), as contagens das pílulas a virarem facetas do servidor, e o embaralhamento a virar estável por semente (senão a página 2 repete ou pula música). A Rede passou a excluir os pedidos do próprio usuário — é o que o subtítulo dela sempre prometeu, e sem isso a música dele era contada duas vezes ("Todas · 113" quando o número real era 68).

**Pendência restante:**

1. **`cache-control: no-cache` nos arquivos do Storage.** O `cacheControl` de 1 ano passou a ser gravado no upload e o metadata guarda certo (`max-age=31536000`, conferido), mas o Supabase **serve `no-cache` mesmo assim** — aparenta ser limite de plano/Smart CDN, não do código. O CDN ainda cacheia (`cf-cache-status: REVALIDATED`), então a banda está protegida; o custo é uma revalidação por play. Para resolver de verdade: plano do Supabase com Smart CDN, ou pôr o nosso Cloudflare na frente do Storage.

**Limite conhecido do desenho atual:** o cache em memória guarda o catálogo inteiro por instância (sem letras, ~38 KB para 68 músicas). Na casa das dezenas de milhares de músicas isso passa a pesar e a filtragem/paginação precisa descer pro banco (índices + `range`). Não é o horizonte próximo.

**Referência de escala (como o Spotify resolve):** catálogo cacheado em vez de recalculado (item 2 aqui, já feito), nada carregado inteiro (itens 1 e 2 pendentes) e áudio fragmentado servido de CDN próximo ao ouvinte — este último é exagero para o volume atual.

---

## 18. Design system e padrões de UX (referência rápida)

- **Premissa: toda página nova leva `<Header />` e `<Footer />`** (pedido do Audrei, 2026-08-28, depois de uma auditoria achar `/contestar/[orderId]` com Header mas sem Footer — corrigido no commit `70cdff7`). É o padrão de partida; só foge dele quem tiver um motivo de UX deliberado, e esse motivo entra na lista abaixo, não fica implícito:
  - `/m/[slug]` — player público do presente, imersivo de propósito (é a "surpresa").
  - `/auth/callback` — spinner transitório, redireciona sozinho em menos de 1s.
  - `/criar`, `/produtos`, `/checkout` no **mobile** — tela cheia sem distração (ver item de fluxo logo abaixo); no desktop os três têm Header/Footer normais.
  - `/feedback/[token]` — formulário curto de uma tela só, sem navegação pra não distrair de responder.
  - `/teste-qr` — ferramenta interna, não é página de produto.
  Nova exceção precisa do mesmo padrão: nome da página + motivo, registrado aqui.
- **Paleta:** fundo `#07060d`, gradiente de marca `linear-gradient(135deg, #f0196b, #d946ef)` (rosa→roxo), orbs ambiente com blur.
- **Tema escolhido pelo cliente (desde 2026-10-01):** ☀️ Claro, 🌙 Escuro ou 📱 Automático (padrão, segue o celular). Interruptor no topo (computador) e em "Aparência" no menu ☰ (celular). Topo (web) e barra de abas (celular) mudam junto com a página — menus sempre em sintonia. **Sempre escuros:** players (`/m/`, `/rede/[id]`) e admin (`lib/tema.ts`, `PREFIXOS_SEMPRE_ESCUROS`). O tema é aplicado por script no `<head>` antes da pintura (sem piscar). O claro "repinta" por CSS em `app/globals.css` sob `[data-tema="claro"]` no `<html>` — as cores do site estão escritas tela a tela; o passo saudável seguinte é migrar para tokens. **Regra:** toda tela nova do cliente é conferida nos DOIS temas. Paleta clara: fundo `#fbf7f4`, texto `#1f1a24`, secundário `#4a4351`, borda `#e3d8dc`, rosa de ação `#c2185b`. ⚠️ Seletor que o processador de CSS não entende (ex.: `:has()` com lista) faz o bloco inteiro sumir sem erro — conferir no CSS gerado.
- **Cards com hover flutuante:** `translateY(-10px) scale(1.02)` + sombra rosa intensa + borda `rgba(240,25,107,0.35)`.
- **Mobile "tela cheia" em fluxos** (wizard, produtos, checkout): `fixed inset-0` sem Header/Footer, progresso no topo, botão de ação fixo na base (glass blur). Desktop: `lg:static` com Header/Footer normais. Pelo mesmo motivo, essas três telas **não** ganham a barra de navegação persistente (`BarraHome` — Home/Pedidos/Criar/Músicas/Carreira, presente em Home/Quem somos/Contato/Legal desde 2026-08-27): página institucional convida a pessoa a explorar o site; funil de compra deve minimizar saídas, não oferecer 5 caminhos pra fora dele. Confirmado com o Audrei em 2026-08-28 — decisão consciente, reavaliar caso a caso se o site ganhar novas telas de conversão.
- **Regra firme de posição do botão "Voltar":** no **mobile** fica no **topo**; no **desktop** fica **embaixo**. Aplicar em toda tela nova de fluxo.
- **Links de termos legais abrem na MESMA aba** (não `target="_blank"`) — permite `router.back()`/bfcache preservar o estado da tela de origem.
- **Admin responsivo:** sidebar `hidden lg:flex` desktop, bottom nav fixo mobile (`lg:hidden fixed bottom-0`), tabelas `hidden lg:block` / cards `lg:hidden`.
- **iOS Safari:** `overflow-x: hidden` em `html, body` + `font-size: 16px !important` em inputs (evita zoom automático que quebra o layout). `dvh` em vez de `vh`/`min-h-screen` puro (evita faixa preta no rodapé em iOS).

---

## 19. Como trabalhamos (preferências registradas)

- **"Pensa antes de fazer"**: para features grandes ou que mudam jornada/dado, apresentar o plano/decisões e esperar confirmação antes de codar; construir em fases revisáveis. Mudanças pequenas/óbvias (texto, ajuste visual, fix) podem ir direto.
- **Doc legal por feature**: toda funcionalidade nova que colete/trate dado, mude jornada, pagamento, fotos, compartilhamento ou entrega gera item de backlog pra revisar a documentação legal correspondente (Termos, Privacidade, Licença, Autorização de Publicação).
- **Deploy via GitHub**: commit + push é o padrão; `vercel --prod` só emergência.

---

## 20. Pendências (backlog)

- **Branding do login Google** (subiu de prioridade em 2026-08-27): a tela de consentimento diz "Prosseguir para `esjjcqwxcflppyqrixqt.supabase.co`". Era cosmético enquanto só cliente logava — quem já comprou confia na marca. Com a área aberta ao visitante, quem vê essa tela é um **estranho vindo de anúncio**, e a URL aleatória mata a confiança no pior momento. Correção: (1) grátis — Google Auth Platform → Branding: nome do app "Fiz Música" + logo + domínio autorizado; (2) se o `*.supabase.co` persistir, Supabase Custom Domain (pago) pra o callback virar `auth.fizmusica.com.br`. Ambos são configuração de painel, não código.
- CSP (Content-Security-Policy) — cuidado com o Brick do Mercado Pago.
- Contador de expiração do QR PIX + botão "gerar novo".
- WhatsApp Business Cloud (Meta) + n8n — finalizar workflow.
- Padronizar templates de e-mail do Supabase Auth (hoje "Confirm signup" ainda no default, sem o layout da marca).
- Fase 3 — recorrência/monetização: lembretes de data especial, desconto recorrente, indicação, assinatura/playlist de músicas.
- **Teaser Premium** (planejado, não codado): vídeo vertical 9:16 pra Reels/TikTok como diferencial do plano Premium — arquitetura decidida (template + JSON de cena normalizado, render via API de montagem tipo JSON2Video/Shotstack, ~R$1/render, emojis Google Noto), mas recomendação é validar por teste concierge (vender como add-on manual pra clientes reais e medir se postam) antes de construir o módulo.
- **Revisão legal:** Termos citarem que música da Rede pode ser retirada após denúncia (feature no ar desde 2026-10-07, seção 12.2.1).
- **Login com Facebook** — pronto e escondido; parado até abrir MEI (ver seção 15).
- **Revisão legal:** Política de Privacidade citar a exclusão de conta pelo próprio cliente (e o login com Facebook, quando voltar).
- **App Android** — ver seção 22 e `docs/app-android.md`. Base e exclusão de conta no ar; aguardando verificação do Play Console. Decisões em aberto: preço no app, descontos no app, iPhone.
- Revisão jurídica final por advogado dos textos legais atualizados (IA na produção, licença, privacidade).
- **Revisão legal (teste A/B do wizard, 2026-11-26, §6.4):** na versão B a história e o nome do homenageado vão ao Gemini (classificar o tema e gerar o refrão) ANTES de qualquer dado de contato e do aceite dos termos, que agora ficam na tela de dados, depois do refrão. Na A a prévia também já rodava antes do aceite (passo 5), mas a B adiciona uma chamada nova (`/api/wizard/historia`). Conferir se a Política de Privacidade cobre o uso de IA na criação ANTES da contratação.

## 21. Publicação nas redes (agentes de conteúdo)

O painel `/admin/conteudo` gera a peça, aprova e publica. Ao aprovar, a mesma história vira **três peças** (Instagram, TikTok, YouTube), ligadas por `derivado_de` — cada uma com texto próprio da rede, reaproveitando o vídeo de graça.

**O que publica sozinho, e por quê o resto não:**

| Rede | Estado | O que falta |
|---|---|---|
| Instagram | ✅ API ativa (Graph API, token de 60 dias no env) | — |
| TikTok | ⚠️ código pronto, aguardando aprovação | Content Posting API aprovada no portal → `TIKTOK_PUBLISH_SCOPE=1` → reconectar a conta |
| YouTube | ❌ manual | OAuth do Google + YouTube Data API |

**TikTok — dois estágios e duas travas.** O Login Kit (aprovado) só autentica; publicar exige a **Content Posting API**, aprovação separada. Duas limitações que não são contornáveis por código:

1. Enquanto o app não passar pela **auditoria** do TikTok, tudo que ele publica fica em **modo privado**, mesmo pedindo `PUBLIC_TO_EVERYONE`. O escopo libera o envio; a auditoria é que libera o público.
2. **Foto** só entra por `PULL_FROM_URL`, que exige verificar a posse do domínio no portal — o arquivo mora no `supabase.co`, domínio que não é nosso. Então **peça de TikTok sem vídeo continua indo à mão**.

O fluxo implementado em `lib/content/publishers/tiktok.ts` segue a ordem obrigatória da doc: `creator_info/query` (é dele que sai a lista de privacidades válidas da conta) → `video/init` (FILE_UPLOAD, pedaço único; o mínimo por chunk é 5 MB e nossos vídeos cabem inteiros) → `PUT` no `upload_url` → `status/fetch` até sair de `PROCESSING_UPLOAD`. As cenas são geradas por IA e a voz é sintética, então o post vai com `is_aigc: true`.

Pedir `video.publish` antes da aprovação faz o TikTok recusar a tela de autorização **inteira** — quebraria até o login que hoje funciona. Por isso o escopo é ligado por `TIKTOK_PUBLISH_SCOPE=1`, não por padrão.

**Tela de publicação do TikTok** (`app/admin/conteudo/PublicarTiktokModal.tsx`): não é capricho de UX — as diretrizes de compartilhamento são parte do App Review e exigem, antes de qualquer post, mostrar de qual conta o vídeo sai, deixar a privacidade ser **escolhida à mão (sem padrão)**, oferecer comentário/dueto/costura **desmarcados**, respeitar o que a conta já bloqueou, coletar a declaração de conteúdo comercial (com os rótulos "Promotional content"/"Paid partnership") e exibir o consentimento ("Music Usage Confirmation", mais "Branded Content Policy" quando for parceria paga). Título pré-preenchido que não dá pra editar é **proibido** — por isso a legenda gerada pela IA vem editável. Parceria paga não pode ser privada. Enquanto o escopo não sai, a tela abre em **modo prévia** (conta real via `user.info.basic`, publicar desativado) — é ela que o vídeo demo do review mostra.

**Dois modos de envio.** Além do Direct Post (`video.publish` + auditoria), existe o **modo caixa de entrada** (`/v2/post/publish/inbox/video/init/`, escopo `video.upload`, habilitado por padrão no produto): o app entrega só o arquivo e a legenda/privacidade/postagem acontecem dentro do TikTok, por você. É o caminho que dá post **público sem esperar auditoria** — a restrição de "cliente não auditado publica privado" vale para o que o APP publica, não para o que você publica no app. Limite: 5 envios pendentes a cada 24h. No painel é o botão `📲 mandar pro app`, e ele **não** marca a peça como publicada: quem registra isso é o `✔️ já postei`, depois que o post existe.

**Onde a API não publica, a tela entrega o material** (`⬇️ arquivo`, `📋 legenda`) e o botão `✔️ já postei` registra o que foi ao ar. Esse registro não é cosmético: o descarte dos ingredientes de vídeo (cenas, narração, trilha) só roda quando a **família inteira** foi publicada — sem ele, o storage cresceria para sempre e o painel mentiria sobre onde a história está.

---

## 22. App Android (em andamento)

Plano completo em [`docs/app-android.md`](docs/app-android.md) (análise de 2026-09-26).

- **Objetivo:** tudo dentro do app, inclusive a compra; web desktop e mobile continuam iguais. Um código só: o site detecta que está no app e só muda o pagamento.
- **Agora: TWA** (site em tela cheia pelo Chrome). Cada deploy atualiza web e app juntos. **Depois: Flutter**, se retenção, uso e compras pelo app validarem. A troca vira atualização do mesmo app só se o **identificador do pacote** e a **chave de assinatura** forem os mesmos desde o primeiro dia.
- **Pagamento no app: só Google Play Billing** (15%, programa de pequenas empresas). Música é conteúdo digital, então o Google exige a cobrança dele; site segue Mercado Pago sem taxa do Google. Links externos ("pagar no site") só chegam ao Brasil em 30/09/2027 — tarefa mensal agendada monitora. A validação da Play será o **7º ponto de pagamento**: automações de "pago" precisam rodar nele.
- **App da Play sempre escuro (2026-10-09):** dentro do app o tema é fixo no escuro e a linha "Aparência" some do menu; o site segue com Claro/Escuro/Automático. Detecção pelo mesmo sinal do canal (referrer `android-app://com.fizmusica.app` → sessionStorage), aplicada no script do `<head>` (`lib/tema.ts`) para não piscar claro.
- **Mudança 2026-10-09 — app vende pelo Mercado Pago (risco assumido pelo Audrei):** bloqueio de compra no app desligado pela chave `BLOQUEAR_COMPRA_NO_APP` em `lib/canal.ts` (voltar para `true` se a Play apontar). Faturamento alternativo exige CNPJ — a conta pessoal não se qualifica. Detalhes em `docs/app-android.md`.
- **Onde paramos (2026-09-29):** identificador `com.fizmusica.app`, abre em `/minha-musica`, host `www.fizmusica.com.br`. No ar: base do app (manifest, ícones, offline, canal app/web em `site_events.canal`) e **exclusão de conta** (Carreira → Excluir minha conta; página pública `/excluir-conta`). Aguardando a verificação de identidade da conta pessoal no Play Console; depois: gerar o TWA (Bubblewrap), `assetlinks.json`, loja e teste fechado de 12 testadores por 14 dias. Passo a passo em `docs/app-android.md` → "Onde paramos".
- **Regra até o Flutter:** toda lógica de negócio passa por `/api` (hoje: zero server actions).

---

*Documento reescrito a partir da memória consolidada do projeto (32 registros) + inspeção do código-fonte em 2026-07-08. Para detalhes de implementação, consulte os arquivos citados (`app/`, `lib/`, `prisma/migrations/`) — este documento descreve o "porquê" e as decisões; o código é sempre a fonte de verdade sobre o "como" atual.*
