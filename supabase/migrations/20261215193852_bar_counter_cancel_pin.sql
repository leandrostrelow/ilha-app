-- O PIN do caixa é provisionado separadamente. Só o hash fica no banco.
create table private.bar_counter_cancel_secret (
  singleton boolean primary key default true check (singleton),
  pin_hash text not null
);
create table private.bar_counter_cancel_attempts (
  user_id uuid primary key,
  failures integer not null default 0 check (failures between 0 and 5),
  blocked_until timestamptz
);
alter table private.bar_counter_cancel_secret enable row level security;
alter table private.bar_counter_cancel_attempts enable row level security;
revoke all on private.bar_counter_cancel_secret, private.bar_counter_cancel_attempts
  from public, anon, authenticated;

-- A função anterior mantém a transação, o estoque, a auditoria e a idempotência.
-- Os clientes só podem chegar a ela pela conferência da senha, inclusive via REST.
revoke execute on function public.bar_cancel_counter_sale(uuid,text,timestamptz,uuid)
  from public, anon, authenticated;

create function private.bar_cancel_counter_sale_with_pin(
  p_order_id uuid, p_reason text, p_expected_updated_at timestamptz, p_request_id uuid, p_pin text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  stored_hash text;
  attempts private.bar_counter_cancel_attempts%rowtype;
  sale public.bar_orders%rowtype;
begin
  if actor is null or public.has_bar_permission('bar.orders') is not true then
    raise exception 'Seu acesso do Bar não permite cancelar vendas de balcão.' using errcode = '42501';
  end if;
  select pin_hash into stored_hash from private.bar_counter_cancel_secret where singleton;
  if not found then
    return jsonb_build_object('code', 'PIN_NOT_CONFIGURED');
  end if;

  -- Serializa tentativas da mesma conta. Devolver o erro sem exceção preserva o contador.
  insert into private.bar_counter_cancel_attempts(user_id) values(actor)
    on conflict (user_id) do nothing;
  select * into strict attempts from private.bar_counter_cancel_attempts
    where user_id = actor for update;
  if attempts.blocked_until > clock_timestamp() then
    return jsonb_build_object('code', 'PIN_LOCKED');
  elsif attempts.blocked_until is not null then
    attempts.failures := 0;
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4}$'
     or extensions.crypt(p_pin, stored_hash) is distinct from stored_hash then
    attempts.failures := attempts.failures + 1;
    update private.bar_counter_cancel_attempts
      set failures = attempts.failures,
          blocked_until = case when attempts.failures >= 5 then clock_timestamp() + interval '5 minutes' end
      where user_id = actor;
    return jsonb_build_object('code', case when attempts.failures >= 5 then 'PIN_LOCKED' else 'INVALID_PIN' end);
  end if;
  delete from private.bar_counter_cancel_attempts where user_id = actor;
  sale := public.bar_cancel_counter_sale(p_order_id, p_reason, p_expected_updated_at, p_request_id);
  return to_jsonb(sale);
end;
$$;

create function public.bar_cancel_counter_sale_with_pin(
  p_order_id uuid, p_reason text, p_expected_updated_at timestamptz, p_request_id uuid, p_pin text
)
returns jsonb
language sql security invoker set search_path = ''
as $$
  select private.bar_cancel_counter_sale_with_pin(p_order_id, p_reason, p_expected_updated_at, p_request_id, p_pin);
$$;
revoke all on function private.bar_cancel_counter_sale_with_pin(uuid,text,timestamptz,uuid,text),
  public.bar_cancel_counter_sale_with_pin(uuid,text,timestamptz,uuid,text) from public, anon, authenticated;
grant execute on function private.bar_cancel_counter_sale_with_pin(uuid,text,timestamptz,uuid,text),
  public.bar_cancel_counter_sale_with_pin(uuid,text,timestamptz,uuid,text) to authenticated;
