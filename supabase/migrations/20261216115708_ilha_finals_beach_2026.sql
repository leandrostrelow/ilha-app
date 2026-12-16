-- Ilha Finals 2026. Player IDs are fixed per-side roster slots 0..5.
-- The only public row is the projection. Sealed pairs and audit never leave private.
create table private.ilha_finals_2026 (
  singleton boolean primary key default true check (singleton),
  revision bigint not null default 0,
  matches jsonb not null default '[]' check (jsonb_array_length(matches) between 0 and 9),
  updated_at timestamptz not null default now()
);
create table private.ilha_finals_2026_audit (
  revision bigint primary key,
  actor uuid not null,
  action text not null,
  matches jsonb not null,
  updated_at timestamptz not null
);
create table public.ilha_finals_2026_snapshot (
  singleton boolean primary key default true check (singleton),
  snapshot jsonb not null
);
alter table private.ilha_finals_2026 enable row level security;
alter table private.ilha_finals_2026_audit enable row level security;
alter table public.ilha_finals_2026_snapshot enable row level security;
revoke all on private.ilha_finals_2026, private.ilha_finals_2026_audit,
  public.ilha_finals_2026_snapshot from public, anon, authenticated;
grant select on public.ilha_finals_2026_snapshot to anon, authenticated;
create policy ilha_finals_read on public.ilha_finals_2026_snapshot
  for select to anon, authenticated using (true);

insert into private.ilha_finals_2026 default values;
insert into public.ilha_finals_2026_snapshot(snapshot)
  select jsonb_build_object('matches',matches,'revision',revision,'updated_at',updated_at)
  from private.ilha_finals_2026;

create function public.ilhafinals_public_state()
returns jsonb language sql stable security invoker set search_path='' as $$
  select snapshot from public.ilha_finals_2026_snapshot where singleton;
$$;

create function private.ilhafinals_action(p_action text, p_payload jsonb, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  event_row private.ilha_finals_2026%rowtype;
  actor_id uuid := auth.uid();
  games jsonb;
  game jsonb;
  n integer;
  side text;
  pair jsonb;
  previous_score jsonb;
  winner text;
  slot integer;
  appearances integer;
  points jsonb;
  blue integer;
  red integer;
  projection jsonb;
begin
  if actor_id is null or public.current_user_role() is distinct from 'admin' then
    raise exception 'Acesso restrito à organização.' using errcode='42501';
  end if;
  select * into strict event_row from private.ilha_finals_2026 where singleton for update;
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
      raise exception 'Escolha dois jogadores diferentes da mesma equipe.' using errcode='22023';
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

    -- With repeat partners allowed, the schedule is feasible iff each slot
    -- needs at most one appearance per remaining game. There are 2*(9-n) slots.
    for slot in 0..5 loop
      select count(*) into appearances from jsonb_array_elements(games) as m
        where (m->side) @> to_jsonb(slot);
      if pair @> to_jsonb(slot) then appearances := appearances+1; end if;
      if appearances>3 then
        raise exception 'Um dos jogadores já foi escalado três vezes.' using errcode='22023';
      elsif 3-appearances>9-n then
        raise exception 'Essa dupla impediria alguém de completar três jogos.' using errcode='22023';
      end if;
    end loop;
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
        raise exception 'O vencedor deve ter seis games e o adversário, de zero a cinco.' using errcode='22023';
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
  update private.ilha_finals_2026 set matches=games, revision=revision+1, updated_at=clock_timestamp()
    where singleton returning * into event_row;
  insert into private.ilha_finals_2026_audit(revision,actor,action,matches,updated_at)
    values(event_row.revision,actor_id,p_action,games,event_row.updated_at);

  -- The same sanitized result goes to the caller and spectators.
  if jsonb_array_length(games)=1 and not (
    (games#>>'{0,blueReady}')::boolean and (games#>>'{0,redReady}')::boolean
  ) then
    games := jsonb_set(games,'{0}',(games->0)||'{"blue":null,"red":null}'::jsonb);
  end if;
  projection := jsonb_build_object('matches',games,'revision',event_row.revision,'updated_at',event_row.updated_at);
  update public.ilha_finals_2026_snapshot set snapshot=projection where singleton;
  return projection;
end $$;

create function public.ilhafinals_action(p_action text, p_payload jsonb, p_expected_revision bigint)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select private.ilhafinals_action(p_action,p_payload,p_expected_revision);
$$;
revoke all on function private.ilhafinals_action(text,jsonb,bigint), public.ilhafinals_action(text,jsonb,bigint),
  public.ilhafinals_public_state() from public, anon, authenticated;
grant execute on function public.ilhafinals_public_state() to anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.ilhafinals_action(text,jsonb,bigint),
  public.ilhafinals_action(text,jsonb,bigint) to authenticated;
