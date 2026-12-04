-- BEER SCORE: volume first, then who reached that volume earliest.
-- Read-only projection: keeps settings, sales, receipts, grants and public fields unchanged.
create or replace function bar_tv_private.daily_beer_ranking()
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
      select item.*, item.created_at as counted_at
        from public.bar_order_items item
       where item.created_at >= day_start and item.created_at < day_end
         and (item.split_source_item_id is null or item.split_source_item_id = item.id)
         and item.billing_only is false and item.status <> 'CANCELADO'
      union all
      select item.*, original.created_at as counted_at
        from public.bar_order_items original
        join public.bar_order_items item on item.split_source_item_id = original.id and item.id <> original.id
       where original.created_at >= day_start and original.created_at < day_end
         and original.status <> 'CANCELADO'
         and item.billing_only is false and item.status <> 'CANCELADO'
    ), identified as (
      select item.order_id, item.created_at, item.id, item.counted_at,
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
             round(sum(volume_ml), 3) as total_ml,
             max(counted_at) filter (where volume_ml > 0) as reached_at
        from keyed
       group by person_key
      having sum(volume_ml) > 0
    ), ranked as (
      -- The latest counted beer is when this person reached their current total.
      -- Original timestamps survive physical splits; exact simultaneous totals
      -- use an internal stable key solely to keep positions unique.
      select row_number() over (order by total_ml desc, reached_at, person_key collate "C") as rank,
             display_name, total_ml
        from totals
    ), top_entries as (
      select * from ranked order by rank limit 20
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'rank', rank, 'display_name', display_name, 'total_ml', total_ml
           ) order by rank), '[]'::jsonb)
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

comment on function bar_tv_private.daily_beer_ranking() is
  'BEER SCORE diário: maior volume, depois horário do último lançamento original contado, e chave interna estável em igualdade exata. Não altera vendas nem expõe chaves/horários privados.';
