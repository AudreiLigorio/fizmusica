-- 082 — "Adicionar fotos" em duas opções + cupom (02/12/2026)
--
-- Pedido do Audrei: a compra de fotos depois da música passa a ter
--   • Fotos          — R$ 69,90, até 15 fotos (espelha a Retrospectiva)
--   • Fotos Premium  — R$ 99,90, até 25 fotos + QR Code + revisão
--                      (espelha a Retrospectiva Premium)
-- e as duas aceitam cupom.
--
-- Como os recursos chegam na música
--   O plano da música NÃO muda (o webhook desfaria — ver 081). As fotos já
--   vinham por `fotos_extra`; QR Code e revisão vêm por duas colunas novas,
--   gravadas no pagamento a partir do produto comprado (cópia do que foi
--   vendido: mexer no produto depois não mexe em quem já comprou).
--   Recurso efetivo = do plano OU extra (lib/planFeatures.ts).
--
--   Não é uma FK para `products`: uma segunda FK orders→products deixaria
--   ambíguo todo embed `products(...)` das consultas de pedido.

alter table orders add column if not exists qrcode_extra  boolean not null default false;
alter table orders add column if not exists revisao_extra boolean not null default false;

comment on column orders.qrcode_extra is
  'QR Code liberado por compra avulsa ("Adicionar fotos" premium). Efetivo = products.feat_qrcode OU este.';
comment on column orders.revisao_extra is
  'Revisão liberada por compra avulsa ("Adicionar fotos" premium). Efetivo = products.feat_revision OU este.';

insert into products (id, name, description, price, active, featured, "sortOrder", "updatedAt", category,
                      photo_limit, feat_lyrics_sync, feat_qrcode, feat_download, feat_revision,
                      loyalty_discos, credits_granted, credit_price, aceita_cupom)
values ('upgrade-fotos-premium', 'Adicionar fotos Premium',
        'Até 25 fotos no player, cartão com QR Code e ajustes inclusos. Para músicas de plano sem fotos.',
        99.90, false, false, 100, now(), 'UPGRADE',
        25, false, true, false, true,
        0, 0, null, true)
on conflict (id) do nothing;

-- A compra simples passa a aceitar cupom também.
update products set aceita_cupom = true where id = 'upgrade-fotos';
