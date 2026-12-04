-- Optional daily beer leaderboard. Configuration never changes sales or receipts.
alter table public.bar_products
  add column beer_volume_ml integer
    check (beer_volume_ml between 1 and 10000);
comment on column public.bar_products.beer_volume_ml is
  'Volume por unidade de cerveja para o ranking TV. NULL exclui o produto. A configuração atual também vale para os lançamentos do dia.';

alter table public.bar_tv_event_art
  add column beer_ranking_enabled boolean not null default false,
  add column beer_ranking_duration_seconds smallint not null default 20
    check (beer_ranking_duration_seconds between 5 and 300);
comment on column public.bar_tv_event_art.beer_ranking_enabled is
  'Exibe o ranking público de cervejas lançadas no dia civil de São Paulo; independente das artes do carrossel.';

-- Preserve later Day Use/security fixes in this shared trigger. Only bar.menu's
-- existing four field allowlists acquire the new presentation setting.
do $migration$
declare
  definition text := pg_get_functiondef('public.guard_bar_staff_table_write()'::regprocedure);
  needle text := $$- 'menu_sort_order' -$$;
begin
  if (length(definition) - length(replace(definition, needle, ''))) / length(needle) <> 4 then
    raise exception 'Revisar guard_bar_staff_table_write antes de adicionar o volume de cerveja.';
  end if;
  execute replace(definition, needle, $$- 'menu_sort_order' - 'beer_volume_ml' -$$);
end;
$migration$;

-- This unexposed schema contains one deliberately public, read-only projection.
-- The public invoker wrapper cannot access raw tabs. The definer is necessary
-- only to project a staff-enabled top list without granting access to orders.
create schema if not exists bar_tv_private;
revoke all on schema bar_tv_private from public;
grant usage on schema bar_tv_private to anon, authenticated, service_role;

create function bar_tv_private.daily_beer_ranking()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  settings public.bar_tv_event_art%rowtype;
  day_key date := (statement_timestamp() at time zone 'America/Sao_Paulo')::date;
  day_start timestamptz;
  day_end timestamptz;
  entries jsonb := '[]'::jsonb;
begin
  select * into settings from public.bar_tv_event_art where id is true;
  if settings.beer_ranking_enabled is true then
    day_start := day_key::timestamp at time zone 'America/Sao_Paulo';
    day_end := (day_key + 1)::timestamp at time zone 'America/Sao_Paulo';

    with dated_items as (
      -- The indexed original item timestamp determines the day, never payment,
      -- tab opening/closing, edits or a copied financial split timestamp.
      select item.*
        from public.bar_order_items item
       where item.created_at >= day_start and item.created_at < day_end
         and (item.split_source_item_id is null or item.split_source_item_id = item.id)
         and item.billing_only is false and item.status <> 'CANCELADO'
      union all
      select item.*
        from public.bar_order_items original
        join public.bar_order_items item on item.split_source_item_id = original.id and item.id <> original.id
       where original.created_at >= day_start and original.created_at < day_end
         and original.status <> 'CANCELADO'
         and item.billing_only is false and item.status <> 'CANCELADO'
    ), identified as (
      select item.order_id, item.created_at, item.id,
             item.quantity * product.beer_volume_ml as volume_ml,
             left(regexp_replace(btrim(coalesce(nullif(btrim(item.customer_name), ''), orders.customer_name)), '[[:cntrl:]]', ' ', 'g'), 48) as display_name,
             regexp_replace(coalesce(
               nullif(btrim(item.customer_phone), ''),
               case when nullif(btrim(item.customer_name), '') is null
                          or lower(btrim(item.customer_name)) = lower(btrim(orders.customer_name))
                    then orders.customer_phone end,
               ''), '[^0-9]', '', 'g') as phone
        from dated_items item
        join public.bar_orders orders on orders.id = item.order_id
        join public.bar_products product on product.id = item.product_id
       where product.beer_volume_ml is not null
         and orders.status <> 'CANCELADA'
         and orders.payment_status <> 'CANCELADO'
         and orders.source <> 'BALCAO'
    ), normalized as (
      select *, case when length(phone) in (12, 13) and left(phone, 2) = '55' then substr(phone, 3) else phone end as local_phone
        from identified
       where nullif(btrim(display_name), '') is not null
         and lower(display_name) !~ '^(balc[aã]o|cliente|comanda( [#0-9]+)?|mesa( [#0-9]+)?|sem nome|consumidor final)$'
    ), keyed as (
      select *, case when local_phone ~ '^[1-9][0-9]{9,10}$' then 'phone:' || local_phone
                     else 'order:' || order_id::text || ':' || lower(display_name) end as person_key
        from normalized
    ), totals as (
      select person_key,
             (array_agg(display_name order by created_at desc, id desc))[1] as display_name,
             round(sum(volume_ml), 3) as total_ml
        from keyed
       group by person_key
      having sum(volume_ml) > 0
    ), ranked as (
      select dense_rank() over (order by total_ml desc) as rank, display_name, total_ml, person_key
        from totals
    ), top_entries as (
      select * from ranked order by total_ml desc, display_name, person_key limit 20
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'rank', rank, 'display_name', display_name, 'total_ml', total_ml
           ) order by total_ml desc, display_name, person_key), '[]'::jsonb)
      into entries from top_entries;
  end if;

  return jsonb_build_object(
    'enabled', coalesce(settings.beer_ranking_enabled, false),
    'day', day_key,
    'updated_at', statement_timestamp(),
    'duration_seconds', coalesce(settings.beer_ranking_duration_seconds, 20),
    'entries', entries
  );
end;
$function$;
revoke all on function bar_tv_private.daily_beer_ranking() from public;
grant execute on function bar_tv_private.daily_beer_ranking() to anon, authenticated, service_role;

create function public.public_bar_beer_ranking()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $function$
  select bar_tv_private.daily_beer_ranking();
$function$;
revoke all on function public.public_bar_beer_ranking() from public;
grant execute on function public.public_bar_beer_ranking() to anon, authenticated, service_role;
comment on function public.public_bar_beer_ranking() is
  'TV: somente nome de exibição, posição e ml de cerveja lançada hoje. Cancelamentos e parcelas só financeiras não contam. Sem data arbitrária, telefones, IDs, preços ou pagamentos. Desligado retorna lista vazia.';
