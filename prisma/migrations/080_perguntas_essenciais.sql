-- 080 — perguntas ESSENCIAIS do wizard, tipo "escolha" e sugestões tocáveis
--
-- Fase 2b do funil em 4 telas (02/12/2026). Desde a fase 2a todo mundo
-- começa contando a história num campo aberto, e a IA escolhe a ocasião. Mas
-- algumas ocasiões têm um dado sem o qual a letra sai errada (chá revelação
-- sem o sexo do bebê, pedido de namoro sem a frase do pedido). Pergunta
-- marcada como `essencial` aparece no topo da tela de estilo SÓ quando a
-- história não trouxe a informação (a IA diz o que falta), e também no
-- caminho guiado da janela "Me ajude a contar a história".
--
-- `type = 'select'` (já existia no enum do admin, nunca usado) vira botões
-- com as `opcoes`. Em pergunta de texto, `opcoes` são SUGESTÕES tocáveis que
-- preenchem o campo. Todo essencial é obrigatório: resposta vazia quebraria
-- o pedido (order_answers.answer exige texto) e mudaria o contexto da letra
-- entre a prévia e o pedido.

alter table wizard_questions add column if not exists essencial boolean not null default false;
alter table wizard_questions add column if not exists opcoes text[] not null default '{}';

-- Chá revelação: a pergunta 3 juntava sexo e nome num texto só. Vira duas.
update wizard_questions q set
  label = 'Menino ou menina?', type = 'select', essencial = true, required = true,
  opcoes = array['Menino', 'Menina', 'Ainda não sei']
from wizard_subcategories s
where s.id = q.subcategory_id
  and s.label = 'Chá Revelação - Revelar com música'
  and q.label = 'Revele agora o sexo e também o nome do bebe se tiver...';

insert into wizard_questions (subcategory_id, label, placeholder, type, required, sort_order, essencial, opcoes)
select s.id, 'Qual o nome do bebê?', '', 'text', true,
       coalesce((select max(sort_order) + 1 from wizard_questions where subcategory_id = s.id), 0),
       true, array['Ainda não escolhemos']
from wizard_subcategories s
where s.label = 'Chá Revelação - Revelar com música'
  and not exists (select 1 from wizard_questions x where x.subcategory_id = s.id and x.label = 'Qual o nome do bebê?');

-- Bebê que já nasceu (Gravidez Revelação › Homenagem a Família).
update wizard_questions q set type = 'select', essencial = true, required = true, opcoes = array['Menino', 'Menina']
from wizard_subcategories s
where s.id = q.subcategory_id and s.label = 'Homenagem a Família' and q.label = 'Qual o sexo do bebê?';

update wizard_questions q set essencial = true, required = true
from wizard_subcategories s
where s.id = q.subcategory_id and s.label = 'Homenagem a Família' and q.label = 'Qual o nome do recém nascido?';

-- Pedidos: a frase do pedido não pode faltar na letra.
update wizard_questions q set essencial = true, required = true,
  opcoes = array['Quer namorar comigo?', 'Aceita ser minha namorada?', 'Aceita ser meu namorado?']
from wizard_subcategories s
where s.id = q.subcategory_id and s.label = 'Pedido em Namoro' and q.label = 'Agora, faça o seu pedido de namoro...';

update wizard_questions q set essencial = true, required = true,
  opcoes = array['Quer casar comigo?', 'Aceita se casar comigo?']
from wizard_subcategories s
where s.id = q.subcategory_id and s.label = 'Pedido em Casamento' and q.label = 'Agora, faça o seu pedido de casamento...';
