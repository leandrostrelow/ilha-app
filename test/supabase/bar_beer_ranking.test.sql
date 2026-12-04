begin;
create extension if not exists pgtap with schema extensions;
select plan(40);

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

-- Every write in this suite is rolled back in the disposable CI database.
update public.bar_products set beer_volume_ml = null;
update public.bar_tv_event_art set beer_ranking_enabled = false, beer_ranking_duration_seconds = 20;
select is(public.public_bar_beer_ranking()->>'enabled', 'false', 'ranking inicia desligado');
select is(public.public_bar_beer_ranking()->'entries', '[]'::jsonb, 'desligado não retorna nomes nem volumes');
select is(public.public_bar_beer_ranking()->>'day', (statement_timestamp() at time zone 'America/Sao_Paulo')::date::text, 'usa o dia civil de São Paulo');
select ok(has_function_privilege('anon','public.public_bar_beer_ranking()','EXECUTE'), 'TV anônima tem acesso ao resumo');
select ok(not has_table_privilege('anon','public.bar_orders','SELECT'), 'TV não recebe acesso às comandas');
select ok(not has_table_privilege('anon','public.bar_order_items','SELECT'), 'TV não recebe acesso aos itens privados');

insert into public.bar_products(id,name,sku,category,beer_volume_ml) values
('78000000-0000-4000-8000-000000000001','Cerveja sintética 350','CI-BEER-350','Cervejas',350),
('78000000-0000-4000-8000-000000000002','Cerveja sintética 600','CI-BEER-600','Cervejas',600),
('78000000-0000-4000-8000-000000000003','Sem volume confirmado','CI-BEER-UNKNOWN','Cervejas',null),
('78000000-0000-4000-8000-000000000004','Água sintética','CI-BEER-WATER','Águas',null);

create temporary table beer_test_day as select
  ((statement_timestamp() at time zone 'America/Sao_Paulo')::date)::timestamp at time zone 'America/Sao_Paulo' as start_at;
insert into public.bar_orders(id,customer_name,customer_phone,status) values
('79000000-0000-4000-8000-000000000001','Ana Exemplo','27990001001','ABERTA'),
('79000000-0000-4000-8000-000000000002','Ana Exemplo','5527990001001','FECHADA'),
('79000000-0000-4000-8000-000000000003','Bruno Exemplo','27990001002','ABERTA'),
('79000000-0000-4000-8000-000000000004','Ana Exemplo','27990001001','ABERTA'),
('79000000-0000-4000-8000-000000000005','Ana Exemplo',null,'ABERTA'),
('79000000-0000-4000-8000-000000000006','Cancelada Exemplo',null,'CANCELADA'),
('79000000-0000-4000-8000-000000000007','Fronteira Exemplo',null,'ABERTA'),
('79000000-0000-4000-8000-000000000008','Sem Consumo',null,'ABERTA'),
('79000000-0000-4000-8000-000000000009','Rateio Origem',null,'ABERTA'),
('79000000-0000-4000-8000-000000000010','Rateio Destino',null,'ABERTA'),
('79000000-0000-4000-8000-000000000011','Cancelado Pagamento',null,'ABERTA'),
('79000000-0000-4000-8000-000000000012','Fração Exemplo',null,'ABERTA'),
('79000000-0000-4000-8000-000000000013',null,null,'ABERTA');
update public.bar_orders set payment_status='CANCELADO' where id='79000000-0000-4000-8000-000000000011';
update public.bar_orders set payment_status='PAGO', closed_at=now() where id='79000000-0000-4000-8000-000000000002';

insert into public.bar_order_items(id,order_id,product_id,product_name,quantity,created_at,status)
select ('7a000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
       ('79000000-0000-4000-8000-'||lpad(order_no::text,12,'0'))::uuid,
       ('78000000-0000-4000-8000-'||lpad(product_no::text,12,'0'))::uuid,
       'Produto sintético',qty,d.start_at+delta::interval,status
from (values
 (1,1,1,2::numeric,'1 hour','ENTREGUE'),
 (2,2,1,1,'2 hours','ENTREGUE'),
 (3,3,2,1,'3 hours','SOLICITADO'),
 (4,4,2,1,'3 hours','ENTREGUE'),
 (5,5,2,1,'3 hours','ENTREGUE'),
 (6,6,1,9,'3 hours','ENTREGUE'),
 (7,7,1,1,'0 seconds','ENTREGUE'),
 (8,8,1,1,'-0.000001 seconds','ENTREGUE'),
 (9,8,1,1,'24 hours','ENTREGUE'),
 (10,8,1,9,'2 hours','CANCELADO'),
 (11,8,3,9,'2 hours','ENTREGUE'),
 (12,8,4,9,'2 hours','ENTREGUE'),
 (13,9,2,1,'4 hours','ENTREGUE'),
 (14,10,2,1,'5 hours','ENTREGUE'),
 (15,11,1,9,'2 hours','ENTREGUE'),
 (16,12,1,.5,'2 hours','ENTREGUE'),
 (17,13,1,9,'2 hours','ENTREGUE'),
 (18,2,1,9,'-2 hours','ENTREGUE')
) v(n,order_no,product_no,qty,delta,status) cross join beer_test_day d;
update public.bar_order_items set customer_name='Carla Exemplo' where id='7a000000-0000-4000-8000-000000000004';
update public.bar_order_items set split_source_item_id='7a000000-0000-4000-8000-000000000013',split_group_id='7b000000-0000-4000-8000-000000000001' where id in ('7a000000-0000-4000-8000-000000000013','7a000000-0000-4000-8000-000000000014');
update public.bar_order_items set billing_only=true where id='7a000000-0000-4000-8000-000000000014';
update public.bar_tv_event_art set beer_ranking_enabled=true;

create temporary table beer_ranking_snapshot as select public.public_bar_beer_ranking() as data;
select is((select (data->'entries'->0->>'total_ml')::numeric from beer_ranking_snapshot),1050::numeric,'mesmo telefone com e sem 55 soma comandas abertas e pagas');
select is((select data->'entries'->0->>'display_name' from beer_ranking_snapshot),'Ana Exemplo','maior volume vem primeiro');
select is((select count(*) from beer_ranking_snapshot,jsonb_array_elements(data->'entries') e where e->>'display_name'='Ana Exemplo'),2::bigint,'homônimo sem telefone não é agregado a outro cliente');
select is((select (e->>'total_ml')::numeric from beer_ranking_snapshot,jsonb_array_elements(data->'entries') e where e->>'display_name'='Carla Exemplo'),600::numeric,'pessoa de item em mesa compartilhada não herda o telefone do titular');
select is((select (e->>'total_ml')::numeric from beer_ranking_snapshot,jsonb_array_elements(data->'entries') e where e->>'display_name'='Bruno Exemplo'),600::numeric,'cerveja lançada ainda não paga conta');
select is((select (e->>'total_ml')::numeric from beer_ranking_snapshot,jsonb_array_elements(data->'entries') e where e->>'display_name'='Fronteira Exemplo'),350::numeric,'item exatamente à meia-noite entra no dia');
select is((select count(*) from beer_ranking_snapshot,jsonb_array_elements(data->'entries') e where e->>'display_name'='Sem Consumo'),0::bigint,'exclui ontem por microssegundo, amanhã, cancelados e produtos sem volume');
select is((select count(*) from beer_ranking_snapshot,jsonb_array_elements(data->'entries') e where e->>'display_name'='Cancelada Exemplo'),0::bigint,'comanda cancelada não conta');
select is((select count(*) from beer_ranking_snapshot,jsonb_array_elements(data->'entries') e where e->>'display_name'='Cancelado Pagamento'),0::bigint,'pagamento cancelado não conta');
select is((select (e->>'total_ml')::numeric from beer_ranking_snapshot,jsonb_array_elements(data->'entries') e where e->>'display_name'='Rateio Origem'),600::numeric,'cerveja rateada conta uma vez na origem física');
select is((select count(*) from beer_ranking_snapshot,jsonb_array_elements(data->'entries') e where e->>'display_name'='Rateio Destino'),0::bigint,'cópia financeira billing_only não duplica cerveja');
select is((select (e->>'total_ml')::numeric from beer_ranking_snapshot,jsonb_array_elements(data->'entries') e where e->>'display_name'='Fração Exemplo'),175::numeric,'quantidade fracionada conserva ml');
select is((select count(distinct e->>'rank') from beer_ranking_snapshot,jsonb_array_elements(data->'entries') e where (e->>'total_ml')::numeric=600),4::bigint,'mesmo volume recebe posições únicas pelo desempate');
select ok((select not exists(select 1 from jsonb_array_elements(data->'entries') e,jsonb_object_keys(e) k where k not in ('rank','display_name','total_ml')) from beer_ranking_snapshot),'resumo não expõe IDs, telefones, preços nem pagamentos');

update public.bar_products set beer_volume_ml=400 where id='78000000-0000-4000-8000-000000000001';
select is((public.public_bar_beer_ranking()->'entries'->0->>'total_ml')::numeric,1200::numeric,'volume corrigido inclui lançamentos anteriores de hoje');
update public.bar_order_items set status='CANCELADO' where id in ('7a000000-0000-4000-8000-000000000001','7a000000-0000-4000-8000-000000000002');
select is((public.public_bar_beer_ranking()->'entries'->0->>'total_ml')::numeric,600::numeric,'cancelamento atualiza classificação sem manter volume indevido');
update public.bar_tv_event_art set beer_ranking_enabled=false;
select is(public.public_bar_beer_ranking()->'entries','[]'::jsonb,'desativar oculta dados imediatamente');
select throws_ok($$update public.bar_products set beer_volume_ml=0 where id='78000000-0000-4000-8000-000000000001'$$,'23514',null,'zero não é volume válido');
select throws_ok($$update public.bar_products set beer_volume_ml=10001 where id='78000000-0000-4000-8000-000000000001'$$,'23514',null,'volume acima do limite é recusado');
select throws_ok($$update public.bar_tv_event_art set beer_ranking_duration_seconds=4$$,'23514',null,'duração curta inválida é recusada');

-- Equal volumes are ordered by the final ORIGINAL counted item, not name,
-- tab opening, first beer, payment time, or later physical split creation.
insert into public.bar_products(id,name,sku,category,beer_volume_ml) values
('78000000-0000-4000-8000-000000000005','Cerveja sintética 330','CI-BEER-TIE-330','Cervejas',330);
insert into public.bar_orders(id,customer_name,status) values
('79000000-0000-4000-8000-000000000101','Zulu Primeiro','ABERTA'),
('79000000-0000-4000-8000-000000000102','Alfa Depois','ABERTA'),
('79000000-0000-4000-8000-000000000103','Empate Z','ABERTA'),
('79000000-0000-4000-8000-000000000104','Empate A','ABERTA'),
('79000000-0000-4000-8000-000000000105','Origem do Rateio Tie','ABERTA'),
('79000000-0000-4000-8000-000000000106','Rateio Antecipado','ABERTA');
insert into public.bar_order_items(id,order_id,product_id,product_name,quantity,created_at,status)
select ('7a000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
       ('79000000-0000-4000-8000-'||lpad(order_no::text,12,'0'))::uuid,
       '78000000-0000-4000-8000-000000000005'::uuid,
       'Cerveja sintética de desempate',qty,d.start_at+delta::interval,status
from (values
 (101,101,2::numeric,'2 hours','ENTREGUE'),
 (102,102,1,'1 hour','ENTREGUE'),
 (103,102,1,'3 hours','ENTREGUE'),
 (104,103,2,'5 hours','ENTREGUE'),
 (105,104,2,'5 hours','ENTREGUE'),
 (106,105,1,'30 minutes','ENTREGUE'),
 (107,106,2,'6 hours','ENTREGUE'),
 (108,101,9,'8 hours','CANCELADO')
) v(n,order_no,qty,delta,status) cross join beer_test_day d;
update public.bar_order_items
   set split_source_item_id='7a000000-0000-4000-8000-000000000106',split_group_id='7b000000-0000-4000-8000-000000000002'
 where id in ('7a000000-0000-4000-8000-000000000106','7a000000-0000-4000-8000-000000000107');
update public.bar_tv_event_art set beer_ranking_enabled=true;
create temporary table beer_tie_snapshot as select public.public_bar_beer_ranking() as data;
select is((select data->'entries'->0->>'display_name' from beer_tie_snapshot),'Rateio Antecipado','rateio físico usa horário original, não criação posterior da cópia');
select is((select data->'entries'->1->>'display_name' from beer_tie_snapshot),'Zulu Primeiro','vence quem chegou ao volume antes, mesmo começando depois e com nome posterior');
select is((select data->'entries'->2->>'display_name' from beer_tie_snapshot),'Alfa Depois','primeiro pedido mais cedo não antecipa o momento de atingir o total');
select is((select data->'entries'->3->>'display_name' from beer_tie_snapshot),'Empate Z','igualdade de horário usa chave interna estável');
select is((select data->'entries'->4->>'display_name' from beer_tie_snapshot),'Empate A','último critério garante posição única mesmo no mesmo instante');
select is((select array_agg((e->>'rank')::integer order by ordinality) from beer_tie_snapshot,jsonb_array_elements(data->'entries') with ordinality as entry(e,ordinality)),
          (select array_agg(n) from beer_tie_snapshot,generate_series(1,jsonb_array_length(data->'entries')) n),'todas as posições são únicas e consecutivas');
select is(public.public_bar_beer_ranking()->'entries',(select data->'entries' from beer_tie_snapshot),'consultas repetidas mantêm ordem estável');
select ok((select not exists(select 1 from jsonb_array_elements(data->'entries') e,jsonb_object_keys(e) k where k not in ('rank','display_name','total_ml')) from beer_tie_snapshot),'desempate não expõe horários, IDs ou chave de identificação');

insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data) values
('7c000000-0000-4000-8000-000000000001','ci-beer-menu@tests.invalid','{"provider":"email"}','{}'),
('7c000000-0000-4000-8000-000000000002','ci-beer-orders@tests.invalid','{"provider":"email"}','{}');
insert into public.profiles(id,email,full_name,role,permissions,active) values
('7c000000-0000-4000-8000-000000000001','ci-beer-menu@tests.invalid','Menu sintético','bar','["bar.menu"]',true),
('7c000000-0000-4000-8000-000000000002','ci-beer-orders@tests.invalid','Comandas sintético','bar','["bar.orders"]',true)
on conflict(id) do update set email=excluded.email,full_name=excluded.full_name,
  role=excluded.role,permissions=excluded.permissions,active=excluded.active;
insert into public.protected_access_accounts(email,full_name,role,permissions,active) values
('ci-beer-menu@tests.invalid','Menu sintético','bar','["bar.menu"]',true),
('ci-beer-orders@tests.invalid','Comandas sintético','bar','["bar.orders"]',true)
-- remember_protected_profile already creates these rows during the profile
-- writes above in the complete migration chain. Keep the fixture deterministic
-- both with that trigger and in the focused synthetic harness.
on conflict(email) do update set full_name=excluded.full_name,role=excluded.role,
  permissions=excluded.permissions,active=excluded.active;
select set_config('request.jwt.claim.sub','7c000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"7c000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select lives_ok($$update public.bar_products set beer_volume_ml=350 where id='78000000-0000-4000-8000-000000000001'$$,'bar.menu pode configurar ml sem receber acesso a preços');
select throws_ok($$update public.bar_products set sale_price=99 where id='78000000-0000-4000-8000-000000000001'$$,'42501',null,'bar.menu continua sem poder alterar preço');
select lives_ok($$update public.bar_tv_event_art set beer_ranking_enabled=true,updated_by='7c000000-0000-4000-8000-000000000001'$$,'bar.menu pode ligar ranking independente de mídia');
reset role;
select set_config('request.jwt.claim.sub','7c000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"7c000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
-- Execute as the table owner so the field guard is exercised even when RLS
-- correctly prevents a bar.orders-only direct UPDATE from reaching a row.
select throws_ok($$update public.bar_products set beer_volume_ml=600 where id='78000000-0000-4000-8000-000000000001'$$,'42501',null,'bar.orders sem menu não pode configurar volume');
select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claims','{"role":"anon"}',true);
set local role anon;
select lives_ok($$select public.public_bar_beer_ranking()$$,'TV funciona sem sessão administrativa');
select throws_ok($$update public.bar_tv_event_art set beer_ranking_enabled=false$$,'42501',null,'anônimo não pode ligar ou desligar');
reset role;
select * from finish();
rollback;
