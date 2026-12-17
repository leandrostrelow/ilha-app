-- Masculino: só trocar o formato antes da primeira escalação. Não converte
-- nem apaga partidas, sessões ou histórico de auditoria em andamento.
do $$
begin
  perform 1 from private.ilha_finals_2026 where singleton and matches = '[]'::jsonb for update;
  if not found then
    raise exception 'Já há uma escalação no masculino. Verifique o placar antes de mudar o formato.';
  end if;
end $$;

-- O bônus do BEER SCORE é uma escolha única da organização. Não há
-- acesso às comandas e a escolha não ocupa uma posição entre os jogos.
alter table private.ilha_finals_2026
  drop constraint ilha_finals_2026_matches_check,
  add constraint ilha_finals_2026_matches_check check (jsonb_array_length(matches) between 0 and 12),
  add column beer_team text check (beer_team in ('blue','red'));
alter table private.ilha_finals_2026_audit
  add column beer_team text check (beer_team in ('blue','red'));

-- O desempate em 5 x 5 vale o sexto game. Pontos do tie-break não são games.
create or replace function private.ilhafinals_masc_winner(points jsonb)
returns text language plpgsql immutable security invoker set search_path='' as $$
declare
  a integer;
  b integer;
begin
  if coalesce(points::text,'') !~ '^\[[0-6], [0-6]\]$' or points='[6,6]'::jsonb then
    raise exception 'Informe um set até 6 games contra no máximo 5.' using errcode='22023';
  end if;
  a := (points->>0)::integer;
  b := (points->>1)::integer;
  if a=6 then return 'blue'; end if;
  if b=6 then return 'red'; end if;
  return null;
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
  remaining integer[] := array_fill(3, array[8], array[0]);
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

  if p_action='bonus' then
    side := p_payload->>'team';
    if p_payload - 'team' <> '{}'::jsonb or side is null or side not in ('blue','red') then
      raise exception 'Escolha a equipe do bônus.' using errcode='22023';
    end if;
    if event_row.beer_team=side then
      raise exception 'Essa equipe já recebeu o bônus.' using errcode='22023';
    end if;
    event_row.beer_team := side;
  elsif p_action='clear_bonus' then
    if p_payload <> '{}'::jsonb or event_row.beer_team is null then
      raise exception 'Não há bônus a remover.' using errcode='22023';
    end if;
    event_row.beer_team := null;
  elsif p_action='lineup' then
    side := p_payload->>'team';
    pair := p_payload->'players';
    if p_payload - 'team' - 'players' <> '{}'::jsonb
       or side is null or side not in ('blue','red')
       or coalesce(pair::text,'') !~ '^\[[0-7], [0-7]\]$' or pair->0 = pair->1 then
      raise exception 'Escolha dois jogadores diferentes da mesma equipe.' using errcode='22023';
    end if;
    if game is null or (game->>'finished')::boolean then
      if n>=12 then
        raise exception 'Os doze jogos foram encerrados.' using errcode='22023';
      end if;
      if n>0 then
        winner := private.ilhafinals_masc_winner(game->'score');
        if winner is distinct from side then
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
    for slot in 0..7 loop
      select count(*) into appearances from jsonb_array_elements(used_pairs) p
        where p @> to_jsonb(slot);
      remaining[slot] := 3 - appearances;
      if appearances>3 then
        raise exception 'Um dos jogadores já foi escalado três vezes.' using errcode='22023';
      elsif 3-appearances>12-n then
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
    if p_payload - 'score' <> '{}'::jsonb then
      raise exception 'Dados inválidos.' using errcode='22023';
    end if;
    points := p_payload->'score';
    winner := private.ilhafinals_masc_winner(points);
    if p_action='score' and winner is not null then
      raise exception 'Encerre o jogo para registrar o resultado final.' using errcode='22023';
    elsif p_action<>'score' and winner is null then
      raise exception 'Para encerrar, uma equipe precisa chegar a 6 games.' using errcode='22023';
    end if;
    game := game || jsonb_build_object('score',points,'finished',winner is not null);
  else
    raise exception 'Ação inválida.' using errcode='22023';
  end if;

  if p_action in ('lineup','start','score','finish','correct') then
    games := jsonb_set(games,array[(n-1)::text],game);
  end if;
  update private.ilha_finals_2026 set matches=games, beer_team=event_row.beer_team,
    revision=revision+1, updated_at=clock_timestamp()
    where singleton returning * into event_row;
  insert into private.ilha_finals_2026_audit(revision,actor,action,matches,updated_at,beer_team)
    values(event_row.revision,actor_id,p_action,games,event_row.updated_at,event_row.beer_team);

  -- The same sanitized result goes to the caller and spectators.
  if jsonb_array_length(games)=1 and not (
    (games#>>'{0,blueReady}')::boolean and (games#>>'{0,redReady}')::boolean
  ) then
    games := jsonb_set(games,'{0}',(games->0)||'{"blue":null,"red":null}'::jsonb);
  end if;
  projection := jsonb_build_object('matches',games,'revision',event_row.revision,'updated_at',event_row.updated_at);
  if event_row.beer_team is not null then
    projection := projection || jsonb_build_object('bonus',jsonb_build_object('team',event_row.beer_team));
  end if;
  update public.ilha_finals_2026_snapshot set snapshot=projection where singleton;
  return projection;
end $$;
revoke all on function private.ilhafinals_apply(text,jsonb,bigint,uuid) from public, anon, authenticated, service_role;
