-- Provision a bcrypt hash separately. Authenticated administrators need a
-- short-lived tournament token in addition to their normal Ilha sign-in.
create table private.ilha_finals_2026_pin (
  singleton boolean primary key default true check (singleton),
  pin_hash text not null check (length(pin_hash)=60 and left(pin_hash,4)='$2a$')
);
create table private.ilha_finals_2026_attempts (
  user_id uuid primary key,
  failures integer not null default 0 check (failures between 0 and 5),
  blocked_until timestamptz
);
create table private.ilha_finals_2026_sessions (
  token_hash bytea primary key,
  user_id uuid not null,
  expires_at timestamptz not null
);
alter table private.ilha_finals_2026_pin enable row level security;
alter table private.ilha_finals_2026_attempts enable row level security;
alter table private.ilha_finals_2026_sessions enable row level security;
revoke all on private.ilha_finals_2026_pin, private.ilha_finals_2026_attempts,
  private.ilha_finals_2026_sessions from public, anon, authenticated;

-- Keep the original transaction and admin check, but remove direct access.
revoke execute on function public.ilhafinals_action(text,jsonb,bigint),
  private.ilhafinals_action(text,jsonb,bigint) from public, anon, authenticated;

create function private.ilhafinals_unlock(p_pin text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid := auth.uid();
  attempts private.ilha_finals_2026_attempts%rowtype;
  stored_hash text;
  token uuid;
begin
  if actor_id is null or public.current_user_role() is distinct from 'admin' then
    raise exception 'Acesso restrito à organização.' using errcode='42501';
  end if;
  select pin_hash into stored_hash from private.ilha_finals_2026_pin where singleton;
  if not found then return '{"error":"unavailable"}'::jsonb; end if;

  -- Serialize attempts per administrator. A normal response preserves failed attempts.
  insert into private.ilha_finals_2026_attempts(user_id) values(actor_id)
    on conflict (user_id) do nothing;
  select * into strict attempts from private.ilha_finals_2026_attempts
    where user_id=actor_id for update;
  if attempts.blocked_until > clock_timestamp() then
    return '{"error":"locked"}'::jsonb;
  elsif attempts.blocked_until is not null then
    attempts.failures := 0;
  end if;
  if p_pin is null or octet_length(p_pin) not between 1 and 64
    or extensions.crypt(p_pin,stored_hash) is distinct from stored_hash then
    attempts.failures := attempts.failures+1;
    update private.ilha_finals_2026_attempts
      set failures=attempts.failures,
          blocked_until=case when attempts.failures>=5 then clock_timestamp()+interval '5 minutes' end
      where user_id=actor_id;
    return jsonb_build_object('error',case when attempts.failures>=5 then 'locked' else 'invalid' end);
  end if;
  update private.ilha_finals_2026_attempts set failures=0, blocked_until=null where user_id=actor_id;
  delete from private.ilha_finals_2026_sessions where expires_at<=clock_timestamp();
  token := gen_random_uuid();
  -- Bind the session to this PIN version. Rotating the hash revokes all tokens.
  insert into private.ilha_finals_2026_sessions(token_hash,user_id,expires_at)
    values(extensions.digest(token::text || stored_hash,'sha256'),actor_id,clock_timestamp()+interval '8 hours');
  return jsonb_build_object('token',token);
end $$;

create function private.ilhafinals_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_token uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not exists (
    select 1 from private.ilha_finals_2026_sessions s cross join private.ilha_finals_2026_pin p
    where s.user_id=auth.uid() and s.expires_at>clock_timestamp()
      and s.token_hash=extensions.digest(p_token::text || p.pin_hash,'sha256')
  ) then
    raise exception 'Confirme a senha do torneio para continuar.' using errcode='42501';
  end if;
  return private.ilhafinals_action(p_action,p_payload,p_expected_revision);
end $$;

create function public.ilhafinals_unlock(p_pin text)
returns jsonb language sql security invoker set search_path='' as $$
  select private.ilhafinals_unlock(p_pin);
$$;
create function public.ilhafinals_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_token uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select private.ilhafinals_action(p_action,p_payload,p_expected_revision,p_token);
$$;
revoke all on function private.ilhafinals_unlock(text), public.ilhafinals_unlock(text),
  private.ilhafinals_action(text,jsonb,bigint,uuid), public.ilhafinals_action(text,jsonb,bigint,uuid)
  from public, anon, authenticated;
grant execute on function private.ilhafinals_unlock(text), public.ilhafinals_unlock(text),
  private.ilhafinals_action(text,jsonb,bigint,uuid), public.ilhafinals_action(text,jsonb,bigint,uuid)
  to authenticated;
