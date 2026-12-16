-- Women's Ilha Finals, distinct state and permissions for /finalsfem.
-- The wire keys blue/red represent the Rosa/Lilás roster slots (0..5).
-- Only the stateless schedule solver is shared with the men's tournament.
create table private.ilha_finals_fem_2026 (
  singleton boolean primary key default true check (singleton),
  revision bigint not null default 0,
  matches jsonb not null default '[]' check (jsonb_array_length(matches) between 0 and 9),
  updated_at timestamptz not null default now()
);
create table private.ilha_finals_fem_2026_audit (
  revision bigint primary key,
  actor uuid not null,
  action text not null,
  matches jsonb not null,
  updated_at timestamptz not null
);
create table public.ilha_finals_fem_2026_snapshot (
  singleton boolean primary key default true check (singleton),
  snapshot jsonb not null
);
alter table private.ilha_finals_fem_2026 enable row level security;
alter table private.ilha_finals_fem_2026_audit enable row level security;
alter table public.ilha_finals_fem_2026_snapshot enable row level security;
revoke all on private.ilha_finals_fem_2026, private.ilha_finals_fem_2026_audit,
  public.ilha_finals_fem_2026_snapshot from public, anon, authenticated;
grant select on public.ilha_finals_fem_2026_snapshot to anon, authenticated;
create policy ilha_finals_fem_read on public.ilha_finals_fem_2026_snapshot
  for select to anon, authenticated using (true);

insert into private.ilha_finals_fem_2026 default values;
insert into public.ilha_finals_fem_2026_snapshot(snapshot)
  select jsonb_build_object('matches',matches,'revision',revision,'updated_at',updated_at)
  from private.ilha_finals_fem_2026;

create function public.ilhafinalsfem_public_state()
returns jsonb language sql stable security invoker set search_path='' as $$
  select snapshot from public.ilha_finals_fem_2026_snapshot where singleton;
$$;

revoke all on function public.ilhafinalsfem_public_state() from public, anon, authenticated;
grant execute on function public.ilhafinalsfem_public_state() to anon, authenticated;

-- This lock authorizes only the women’s event. No club sign-in or role is required.
-- Provision a bcrypt hash separately. One shared counter serializes attempts,
-- independent of untrusted request headers, browser sessions and account IDs.
create table private.ilha_finals_fem_2026_pin (
  singleton boolean primary key default true check (singleton),
  pin_hash text not null check (length(pin_hash)=60 and left(pin_hash,4)='$2a$'),
  failures integer not null default 0 check (failures between 0 and 5),
  blocked_until timestamptz
);
create table private.ilha_finals_fem_2026_sessions (
  token_hash bytea primary key,
  actor uuid not null default gen_random_uuid(),
  expires_at timestamptz not null
);
alter table private.ilha_finals_fem_2026_pin enable row level security;
alter table private.ilha_finals_fem_2026_sessions enable row level security;
revoke all on private.ilha_finals_fem_2026_pin, private.ilha_finals_fem_2026_sessions
  from public, anon, authenticated;

create function private.ilhafinalsfem_unlock(p_pin text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  lock_row private.ilha_finals_fem_2026_pin%rowtype;
  token uuid;
begin
  select * into lock_row from private.ilha_finals_fem_2026_pin where singleton for update;
  if not found then return '{"error":"unavailable"}'::jsonb; end if;
  if lock_row.blocked_until > clock_timestamp() then
    return '{"error":"locked"}'::jsonb;
  elsif lock_row.blocked_until is not null then
    lock_row.failures := 0;
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4}$'
    or extensions.crypt(p_pin,lock_row.pin_hash) is distinct from lock_row.pin_hash then
    lock_row.failures := lock_row.failures+1;
    update private.ilha_finals_fem_2026_pin
      set failures=lock_row.failures,
          blocked_until=case when lock_row.failures>=5 then clock_timestamp()+interval '1 minute' end
      where singleton;
    -- Return the error normally so the failed attempt is committed.
    return jsonb_build_object('error',case when lock_row.failures>=5 then 'locked' else 'invalid' end);
  end if;
  update private.ilha_finals_fem_2026_pin set failures=0, blocked_until=null where singleton;
  delete from private.ilha_finals_fem_2026_sessions where expires_at<=clock_timestamp();
  token := gen_random_uuid();
  -- A new PIN hash invalidates all tokens. Audit uses a separate session UUID.
  insert into private.ilha_finals_fem_2026_sessions(token_hash,expires_at)
    values(extensions.digest(token::text || lock_row.pin_hash,'sha256'),clock_timestamp()+interval '8 hours');
  return jsonb_build_object('token',token);
end $$;

create function private.ilhafinalsfem_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_token uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid;
  event_row private.ilha_finals_fem_2026%rowtype;
  games jsonb;
  game jsonb;
  n integer;
  side text;
  pair jsonb;
  previous_score jsonb;
  winner text;
  slot integer;
  appearances integer;
  used_pairs jsonb;
  remaining integer[] := array_fill(3, array[6], array[0]);
  points jsonb;
  blue integer;
  red integer;
  projection jsonb;
begin
  select s.actor into actor_id
    from private.ilha_finals_fem_2026_sessions s cross join private.ilha_finals_fem_2026_pin p
    where s.expires_at>clock_timestamp()
      and s.token_hash=extensions.digest(p_token::text || p.pin_hash,'sha256');
  if not found then
    raise exception 'Confirme a senha do torneio para continuar.' using errcode='42501';
  end if;
  select * into strict event_row from private.ilha_finals_fem_2026 where singleton for update;
  if p_expected_revision is distinct from event_row.revision then
    raise exception 'O placar mudou. Atualize antes de continuar.' using errcode='40001';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'Dados inválidos.' using errcode='22023';
  end if;

  games := event_row.matches;
  game := games->-1;
  n := jsonb_array_length(games);

  if p_action='lineup' then
    side := p_payload->>'team';
    pair := p_payload->'players';
    if p_payload - 'team' - 'players' <> '{}'::jsonb
       or side is null or side not in ('blue','red')
       or coalesce(pair::text,'') !~ '^\[[0-5], [0-5]\]$' or pair->0 = pair->1 then
      raise exception 'Escolha duas pessoas diferentes da mesma equipe.' using errcode='22023';
    end if;
    if game is null or (game->>'finished')::boolean then
      if n=9 then
        raise exception 'Os nove jogos foram encerrados.' using errcode='22023';
      end if;
      if n>0 then
        previous_score := game->'score';
        winner := case when (previous_score->>0)::int > (previous_score->>1)::int then 'blue' else 'red' end;
        if winner<>side then
          raise exception 'A equipe que venceu o último jogo escala primeiro.' using errcode='22023';
        end if;
      end if;
      n := n+1;
      game := '{"blue":null,"red":null,"blueReady":false,"redReady":false,"startedAt":null,"score":[0,0],"finished":false}';
    end if;
    if (game->>(side||'Ready'))::boolean then
      raise exception 'Essa equipe já confirmou a dupla.' using errcode='22023';
    end if;

    -- JSONB array containment treats [a,b] and [b,a] as the same partnership.
    select coalesce(jsonb_agg(m->side), '[]'::jsonb) into used_pairs
    from jsonb_array_elements(games) m where (m->>'finished')::boolean;
    if used_pairs @> jsonb_build_array(pair) then
      raise exception 'Essa dupla já jogou. Escolha outra parceria.' using errcode='22023';
    end if;
    used_pairs := used_pairs || jsonb_build_array(pair);
    for slot in 0..5 loop
      select count(*) into appearances from jsonb_array_elements(used_pairs) p
        where p @> to_jsonb(slot);
      remaining[slot] := 3 - appearances;
      if appearances>3 then
        raise exception 'Alguém dessa dupla já completou três jogos.' using errcode='22023';
      elsif 3-appearances>9-n then
        raise exception 'Essa dupla impediria alguém de completar três jogos.' using errcode='22023';
      end if;
    end loop;
    if not private.ilhafinals_can_complete(remaining, used_pairs) then
      raise exception 'Escolha outra dupla para que todos joguem três vezes com parceiros diferentes.' using errcode='22023';
    end if;
    game := game || jsonb_build_object(side,pair,side||'Ready',true);

  elsif p_action='clear' then
    if p_payload <> '{}'::jsonb or game is null or game->>'startedAt' is not null then
      raise exception 'Só é possível limpar uma escalação antes do início.' using errcode='22023';
    end if;
    games := games - (n-1);

  elsif p_action='start' then
    if p_payload <> '{}'::jsonb or game is null or game->>'startedAt' is not null
       or not ((game->>'blueReady')::boolean and (game->>'redReady')::boolean) then
      raise exception 'Confirme as duas duplas antes de iniciar.' using errcode='22023';
    end if;
    game := game || jsonb_build_object('startedAt',clock_timestamp());

  elsif p_action in ('score','finish','correct') then
    if game->>'startedAt' is null or (game->>'finished')::boolean <> (p_action='correct') then
      raise exception 'O jogo não permite essa alteração de placar.' using errcode='22023';
    end if;
    points := p_payload->'score';
    if coalesce(points::text,'') !~ '^\[[0-6], [0-6]\]$' then
      raise exception 'Informe os games de cada equipe de 0 a 6.' using errcode='22023';
    end if;
    blue := (points->>0)::int;
    red := (points->>1)::int;
    if p_action='score' then
      if p_payload - 'score' <> '{}'::jsonb or greatest(blue,red)>5 then
        raise exception 'Para registrar o sexto game, encerre o jogo.' using errcode='22023';
      end if;
    else
      if p_payload - 'score' <> '{}'::jsonb or blue=red or greatest(blue,red)<>6 then
        raise exception 'A dupla vencedora deve ter seis games e a outra, de zero a cinco.' using errcode='22023';
      end if;
      game := game || '{"finished":true}'::jsonb;
    end if;
    game := game || jsonb_build_object('score',points);
  else
    raise exception 'Ação inválida.' using errcode='22023';
  end if;

  if p_action <> 'clear' then
    games := jsonb_set(games,array[(n-1)::text],game);
  end if;
  update private.ilha_finals_fem_2026 set matches=games, revision=revision+1, updated_at=clock_timestamp()
    where singleton returning * into event_row;
  insert into private.ilha_finals_fem_2026_audit(revision,actor,action,matches,updated_at)
    values(event_row.revision,actor_id,p_action,games,event_row.updated_at);

  -- The same sanitized result goes to the caller and spectators.
  if jsonb_array_length(games)=1 and not (
    (games#>>'{0,blueReady}')::boolean and (games#>>'{0,redReady}')::boolean
  ) then
    games := jsonb_set(games,'{0}',(games->0)||'{"blue":null,"red":null}'::jsonb);
  end if;
  projection := jsonb_build_object('matches',games,'revision',event_row.revision,'updated_at',event_row.updated_at);
  update public.ilha_finals_fem_2026_snapshot set snapshot=projection where singleton;
  return projection;
end $$;
-- Resolve private references at creation time, without granting anonymous
-- schema usage or exposing other private functions.
create function public.ilhafinalsfem_unlock(p_pin text)
returns jsonb language sql security invoker set search_path=''
return private.ilhafinalsfem_unlock(p_pin);
create function public.ilhafinalsfem_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_token uuid)
returns jsonb language sql security invoker set search_path=''
return private.ilhafinalsfem_action(p_action,p_payload,p_expected_revision,p_token);

revoke all on function private.ilhafinalsfem_unlock(text), public.ilhafinalsfem_unlock(text),
  private.ilhafinalsfem_action(text,jsonb,bigint,uuid), public.ilhafinalsfem_action(text,jsonb,bigint,uuid)
  from public, anon, authenticated;
grant execute on function private.ilhafinalsfem_unlock(text), public.ilhafinalsfem_unlock(text),
  private.ilhafinalsfem_action(text,jsonb,bigint,uuid), public.ilhafinalsfem_action(text,jsonb,bigint,uuid)
  to anon, authenticated;
