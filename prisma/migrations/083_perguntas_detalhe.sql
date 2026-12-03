-- 083 — "Só mais uma pergunta" sai de uma LISTA do admin, não da IA
--
-- Desde a fase 2a (02/12/2026), quando a história vem curta, a tela "Só mais
-- uma pergunta" mostrava uma pergunta ESCRITA PELA IA na hora. O Audrei achou
-- as perguntas toscas (ex.: "Como vocês reagiram ao descobrir a gravidez ou o
-- que você mais admira nela?" — duas perguntas numa). Agora cada subcategoria
-- tem a sua lista de perguntas de detalhe, escritas no admin
-- (Wizard › ocasião › subcategoria). A IA só decide SE pergunta e QUAL da
-- lista; nunca escreve o texto. Lista vazia = sem pergunta extra.
--
-- Lista separada de `wizard_questions` de propósito: aquelas são as perguntas
-- do caminho guiado ("Me ajude a contar a história"), feitas TODAS em
-- sequência. Uma pergunta de detalhe nova não deve alongar o caminho guiado.

alter table wizard_subcategories add column if not exists perguntas_detalhe text[] not null default '{}';

-- Ponto de partida: as perguntas NÃO essenciais que o Audrei já escreveu pra
-- cada subcategoria (texto dele, editável no admin). Ficam de fora as que
-- pedem a história inteira ("Conte…", "Conta…", "Preencha…"): na tela de
-- detalhe a pessoa JÁ contou a história, e repetir o pedido seria a mesma
-- tela duas vezes. A Composição Livre não tem pergunta extra.
update wizard_subcategories s set perguntas_detalhe = coalesce((
  select array_agg(q.label order by q.sort_order)
  from wizard_questions q
  where q.subcategory_id = s.id
    and not q.essencial
    and q.type <> 'select'
    and q.label !~* '^\s*(conte|conta|preencha)\M'
), '{}')
from wizard_occasions o
where o.id = s.occasion_id
  and o.label <> 'Composição Livre'
  and s.perguntas_detalhe = '{}';
