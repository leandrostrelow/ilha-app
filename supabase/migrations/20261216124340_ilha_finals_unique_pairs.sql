-- Find a completion of the nine games with three distinct partners per player.
-- Starting with the first unfilled slot skips permutations of unrelated games.
-- Six slots, at most eight additional pairs. Only the organiser RPC calls this.
create function private.ilhafinals_can_complete(remaining integer[], used_pairs jsonb)
returns boolean language plpgsql immutable strict security invoker set search_path='' as $$
declare
  slot integer := 0;
  candidate jsonb;
begin
  while slot < 6 and remaining[slot] = 0 loop
    slot := slot + 1;
  end loop;
  if slot = 6 then return true; end if;

  remaining[slot] := remaining[slot] - 1;
  for partner in slot+1..5 loop
    if remaining[partner] = 0 then continue; end if;
    candidate := jsonb_build_array(jsonb_build_array(slot, partner));
    if used_pairs @> candidate then continue; end if;
    remaining[partner] := remaining[partner] - 1;
    if private.ilhafinals_can_complete(remaining, used_pairs || candidate) then return true; end if;
    remaining[partner] := remaining[partner] + 1;
  end loop;
  return false;
end $$;
revoke all on function private.ilhafinals_can_complete(integer[], jsonb) from public, anon, authenticated;

-- Mutation core is reachable only through a trusted tournament wrapper.
create function private.ilhafinals_apply(p_action text, p_payload jsonb, p_expected_revision bigint, actor_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  event_row private.ilha_finals_2026%rowtype;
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

    -- JSONB array containment treats [a,b] and [b,a] as the same partnership.
    select coalesce(jsonb_agg(m->side), '[]'::jsonb) into used_pairs
    from jsonb_array_elements(games) m where (m->>'finished')::boolean;
    if used_pairs @> jsonb_build_array(pair) then
      raise exception 'Essa dupla já jogou. Escolha outro parceiro.' using errcode='22023';
    end if;
    used_pairs := used_pairs || jsonb_build_array(pair);
    for slot in 0..5 loop
      select count(*) into appearances from jsonb_array_elements(used_pairs) p
        where p @> to_jsonb(slot);
      remaining[slot] := 3 - appearances;
      if appearances>3 then
        raise exception 'Um dos jogadores já foi escalado três vezes.' using errcode='22023';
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
revoke all on function private.ilhafinals_apply(text,jsonb,bigint,uuid) from public, anon, authenticated, service_role;

-- Keep the current admin check in place until the PIN migration is applied.
create or replace function private.ilhafinals_action(p_action text, p_payload jsonb, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or public.current_user_role() is distinct from 'admin' then
    raise exception 'Acesso restrito à organização.' using errcode='42501';
  end if;
  return private.ilhafinals_apply(p_action,p_payload,p_expected_revision,auth.uid());
end $$;
