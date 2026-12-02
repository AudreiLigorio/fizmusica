-- 081 — "Adicionar fotos à sua música" depois da compra (fase 3 do funil em
-- 4 telas, 02/12/2026)
--
-- Quem comprou um plano SEM fotos (Essencial) pode, depois, comprar as fotos
-- à parte. Decisão do Audrei: pelo VALOR CHEIO (R$ 69,90, o mesmo da
-- Retrospectiva), não pela diferença — cobrar a diferença ensinaria a comprar
-- o Essencial e "subir" depois, canibalizando o plano com fotos.
--
-- Como é guardado
--   A compra é um PEDIDO à parte (produto `upgrade-fotos`), vinculado à
--   música por `upgrade_de_pedido` — o mesmo desenho do pacote comprado no
--   funil (077). Assim ela passa pelo checkout, PIX, alerta de cobrança dupla
--   e conciliação que já existem, com o seu próprio registro em `payments`
--   (payments.orderId é único: uma segunda cobrança no mesmo pedido seria
--   tratada como pagamento duplicado).
--
--   Ao confirmar o pagamento (ensurePaymentPrep), a MÚSICA ganha
--   `fotos_extra`. O limite de fotos do pedido passa a ser o MAIOR entre o
--   do plano e `fotos_extra` (lib/photoLimit.ts, lib/planFeatures.ts). O
--   produto da música NÃO é trocado: o webhook reconcilia `orders.productId`
--   com o pagamento original a cada notificação e desfaria a troca.
--
-- `on delete set null` no vínculo: FK para `orders` sem cláusula já travou o
-- expurgo LGPD (048). `text` porque `orders.id` é TEXT neste banco.

alter table orders add column if not exists fotos_extra integer not null default 0;

alter table orders
  add column if not exists upgrade_de_pedido text
  references orders(id) on delete set null;

comment on column orders.fotos_extra is
  'Fotos liberadas por compra avulsa ("Adicionar fotos"). Limite efetivo = maior entre products.photo_limit e este valor.';
comment on column orders.upgrade_de_pedido is
  'Pedido de música que esta compra de "Adicionar fotos" melhora. Pedido com este campo NÃO é música: não aparece nas listas do cliente nem recebe e-mails de música.';

create index if not exists idx_orders_upgrade_de_pedido
  on orders (upgrade_de_pedido)
  where upgrade_de_pedido is not null;

-- Produto da compra. INATIVO de propósito: não aparece em vitrine nenhuma
-- (/produtos, /criar, home); só é vendido pela porta própria, a partir de uma
-- música já paga. Sem cupom (valor cheio), sem crédito, sem disco de
-- fidelidade (não é uma música nova).
insert into products (id, name, description, price, active, featured, "sortOrder", "updatedAt", category,
                      photo_limit, feat_lyrics_sync, feat_qrcode, feat_download, feat_revision,
                      loyalty_discos, credits_granted, credit_price, aceita_cupom)
values ('upgrade-fotos', 'Adicionar fotos',
        'Até 15 fotos de vocês passando com a música, no player. Para músicas de plano sem fotos.',
        69.90, false, false, 99, now(), 'UPGRADE',
        15, false, false, false, false,
        0, 0, null, false)
on conflict (id) do nothing;
