-- Masculino: só trocar o formato antes da primeira escalação. Não converte
-- nem apaga partidas, sessões ou histórico de auditoria em andamento.
do $$
begin
  perform 1 from private.ilha_finals_2026 where singleton and matches = '[]'::jsonb for update;
  if not found then
    raise exception 'Já há uma escalação no masculino. Verifique o placar antes de mudar o formato.';
  end if;
end $$;

-- Os dois torneios usam índices a partir de zero. O feminino mantém seis
-- atletas e três participações. O masculino passa a ter sete atletas e duas.
create or replace function private.ilhafinals_can_complete(remaining integer[], used_pairs jsonb)
returns boolean language plpgsql immutable strict security invoker set search_path='' as $$
declare
  slot integer := array_lower(remaining,1);
  last_slot integer := array_upper(remaining,1);
  candidate jsonb;
begin
  while slot <= last_slot and remaining[slot] = 0 loop
    slot := slot + 1;
  end loop;
  if slot > last_slot then return true; end if;

  remaining[slot] := remaining[slot] - 1;
  for partner in slot+1..last_slot loop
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

-- Placar = dois sets e o desempate. Um par zerado representa uma etapa
-- ainda não disputada. Uma parcial válida não tem vencedor.
create function private.ilhafinals_masc_winner(points jsonb)
returns text language plpgsql immutable security invoker set search_path='' as $$
declare
  a integer;
  b integer;
  blue_sets integer := 0;
  played integer := 0;
  high integer;
  low integer;
begin
  if coalesce(points::text,'') !~ '^\[\[[0-6], [0-6]\], \[[0-6], [0-6]\], \[[0-9]{1,3}, [0-9]{1,3}\]\]$' then
    raise exception 'Confira os games dos dois sets e os pontos do tie-break.' using errcode='22023';
  end if;
  for i in 0..1 loop
    a := (points->i->>0)::integer;
    b := (points->i->>1)::integer;
    if (i > played and greatest(a,b) > 0) or (a=6 and b=6) then
      raise exception 'Complete um set por vez, até 6 games contra no máximo 5.' using errcode='22023';
    end if;
    if greatest(a,b)=6 then
      played := played+1;
      if a=6 then blue_sets := blue_sets+1; end if;
    end if;
  end loop;

  a := (points->2->>0)::integer;
  b := (points->2->>1)::integer;
  high := greatest(a,b);
  low := least(a,b);
  if played<2 or blue_sets<>1 then
    if high<>0 then
      raise exception 'Só há tie-break quando cada equipe vence um set.' using errcode='22023';
    end if;
    if played<2 then return null; end if;
    return case when blue_sets=2 then 'blue' else 'red' end;
  end if;
  if high<7 or high-low<2 then return null; end if;
  if high>7 and high-low<>2 then
    raise exception 'Acima de 7 pontos, o tie-break termina com dois de diferença.' using errcode='22023';
  end if;
  return case when a>b then 'blue' else 'red' end;
end $$;
revoke all on function private.ilhafinals_masc_winner(jsonb) from public, anon, authenticated, service_role;

-- Mutation core is reachable only through a trusted tournament wrapper.
create or replace function private.ilhafinals_apply(p_action text, p_payload jsonb, p_expected_revision bigint, actor_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  event_row private.ilha_finals_2026%rowtype;
  games jsonb;
  game jsonb;
  n integer;
  side text;
  pair jsonb;
  winner text;
  slot integer;
  appearances integer;
  used_pairs jsonb;
  remaining integer[] := array_fill(2, array[7], array[0]);
  points jsonb;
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
       or coalesce(pair::text,'') !~ '^\[[0-6], [0-6]\]$' or pair->0 = pair->1 then
      raise exception 'Escolha dois jogadores diferentes da mesma equipe.' using errcode='22023';
    end if;
    if game is null or (game->>'finished')::boolean then
      if n>=7 then
        raise exception 'Os sete jogos foram encerrados.' using errcode='22023';
      end if;
      if n>0 then
        winner := private.ilhafinals_masc_winner(game->'score');
        if winner is distinct from side then
          raise exception 'A equipe que venceu o último jogo escala primeiro.' using errcode='22023';
        end if;
      end if;
      n := n+1;
      game := '{"blue":null,"red":null,"blueReady":false,"redReady":false,"startedAt":null,"score":[[0,0],[0,0],[0,0]],"finished":false}';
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
    for slot in 0..6 loop
      select count(*) into appearances from jsonb_array_elements(used_pairs) p
        where p @> to_jsonb(slot);
      remaining[slot] := 2 - appearances;
      if appearances>2 then
        raise exception 'Um dos jogadores já foi escalado duas vezes.' using errcode='22023';
      elsif 2-appearances>7-n then
        raise exception 'Essa dupla impediria alguém de completar dois jogos.' using errcode='22023';
      end if;
    end loop;
    if not private.ilhafinals_can_complete(remaining, used_pairs) then
      raise exception 'Escolha outra dupla para que todos joguem duas vezes com parceiros diferentes.' using errcode='22023';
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
    if p_payload - 'score' <> '{}'::jsonb then
      raise exception 'Dados inválidos.' using errcode='22023';
    end if;
    points := p_payload->'score';
    winner := private.ilhafinals_masc_winner(points);
    if p_action='score' and winner is not null then
      raise exception 'Encerre o jogo para registrar o resultado final.' using errcode='22023';
    elsif p_action<>'score' and winner is null then
      raise exception 'Complete os dois sets e o tie-break, se necessário.' using errcode='22023';
    end if;
    game := game || jsonb_build_object('score',points,'finished',winner is not null);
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
