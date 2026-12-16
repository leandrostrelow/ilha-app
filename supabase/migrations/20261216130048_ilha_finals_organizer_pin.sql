-- This lock authorizes only Ilha Finals. No club sign-in or role is required.
-- Provision a bcrypt hash separately. One shared counter serializes attempts,
-- independent of untrusted request headers, browser sessions and account IDs.
create table private.ilha_finals_2026_pin (
  singleton boolean primary key default true check (singleton),
  pin_hash text not null check (length(pin_hash)=60 and left(pin_hash,4)='$2a$'),
  failures integer not null default 0 check (failures between 0 and 5),
  blocked_until timestamptz
);
create table private.ilha_finals_2026_sessions (
  token_hash bytea primary key,
  actor uuid not null default gen_random_uuid(),
  expires_at timestamptz not null
);
alter table private.ilha_finals_2026_pin enable row level security;
alter table private.ilha_finals_2026_sessions enable row level security;
revoke all on private.ilha_finals_2026_pin, private.ilha_finals_2026_sessions
  from public, anon, authenticated;

-- No app role can use the old RPCs to bypass the PIN.
revoke execute on function public.ilhafinals_action(text,jsonb,bigint),
  private.ilhafinals_action(text,jsonb,bigint) from public, anon, authenticated, service_role;

create function private.ilhafinals_unlock(p_pin text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  lock_row private.ilha_finals_2026_pin%rowtype;
  token uuid;
begin
  select * into lock_row from private.ilha_finals_2026_pin where singleton for update;
  if not found then return '{"error":"unavailable"}'::jsonb; end if;
  if lock_row.blocked_until > clock_timestamp() then
    return '{"error":"locked"}'::jsonb;
  elsif lock_row.blocked_until is not null then
    lock_row.failures := 0;
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4}$'
    or extensions.crypt(p_pin,lock_row.pin_hash) is distinct from lock_row.pin_hash then
    lock_row.failures := lock_row.failures+1;
    update private.ilha_finals_2026_pin
      set failures=lock_row.failures,
          blocked_until=case when lock_row.failures>=5 then clock_timestamp()+interval '1 minute' end
      where singleton;
    -- Return the error normally so the failed attempt is committed.
    return jsonb_build_object('error',case when lock_row.failures>=5 then 'locked' else 'invalid' end);
  end if;
  update private.ilha_finals_2026_pin set failures=0, blocked_until=null where singleton;
  delete from private.ilha_finals_2026_sessions where expires_at<=clock_timestamp();
  token := gen_random_uuid();
  -- A new PIN hash invalidates all tokens. Audit uses a separate session UUID.
  insert into private.ilha_finals_2026_sessions(token_hash,expires_at)
    values(extensions.digest(token::text || lock_row.pin_hash,'sha256'),clock_timestamp()+interval '8 hours');
  return jsonb_build_object('token',token);
end $$;

create function private.ilhafinals_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_token uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid;
begin
  select s.actor into actor_id
    from private.ilha_finals_2026_sessions s cross join private.ilha_finals_2026_pin p
    where s.expires_at>clock_timestamp()
      and s.token_hash=extensions.digest(p_token::text || p.pin_hash,'sha256');
  if not found then
    raise exception 'Confirme a senha do torneio para continuar.' using errcode='42501';
  end if;
  return private.ilhafinals_apply(p_action,p_payload,p_expected_revision,actor_id);
end $$;

-- Resolve private references at creation time, without granting anonymous
-- schema usage or exposing other private functions.
create function public.ilhafinals_unlock(p_pin text)
returns jsonb language sql security invoker set search_path=''
return private.ilhafinals_unlock(p_pin);
create function public.ilhafinals_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_token uuid)
returns jsonb language sql security invoker set search_path=''
return private.ilhafinals_action(p_action,p_payload,p_expected_revision,p_token);

revoke all on function private.ilhafinals_unlock(text), public.ilhafinals_unlock(text),
  private.ilhafinals_action(text,jsonb,bigint,uuid), public.ilhafinals_action(text,jsonb,bigint,uuid)
  from public, anon, authenticated;
grant execute on function private.ilhafinals_unlock(text), public.ilhafinals_unlock(text),
  private.ilhafinals_action(text,jsonb,bigint,uuid), public.ilhafinals_action(text,jsonb,bigint,uuid)
  to anon, authenticated;
