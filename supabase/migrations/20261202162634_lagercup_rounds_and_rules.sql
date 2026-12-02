-- Lager Cup: three blind rounds in window 2, updated event date and category slots.

create or replace function private.lagercup_seed_state()
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  players jsonb; games jsonb := '[]'; blank jsonb := '[[null,null],[null,null],[null,null],[null,null],[null,null],[null,null]]';
  i integer; w integer; cat text; c integer; seq integer;
begin
  select jsonb_agg(jsonb_build_object('id',id,'team_id',team,'category',category,'name',name) order by ord) into players
  from (values
    (1,'r-a-1','ressaca','A','Evandro'),(2,'r-a-2','ressaca','A','Alexandre'),(3,'r-a-3','ressaca','A','Xapoka'),
    (4,'r-a-4','ressaca','A','Renato'),(5,'r-a-5','ressaca','A','Beto Loss'),(6,'r-a-6','ressaca','A','Douglas Zortéa'),
    (7,'r-b-1','ressaca','B','Bruno Spalenza'),(8,'r-b-2','ressaca','B','Machado'),(9,'r-b-3','ressaca','B','Jean'),
    (10,'r-b-4','ressaca','B','Pedro Borghi'),(11,'r-b-5','ressaca','B','Dair'),(12,'r-b-6','ressaca','B','Fernando'),
    (13,'c-a-1','cachaca','A','Leandro'),(14,'c-a-2','cachaca','A','Nichio'),(15,'c-a-3','cachaca','A','Magola'),
    (16,'c-a-4','cachaca','A','Gustavo'),(17,'c-a-5','cachaca','A','Nitz'),(18,'c-a-6','cachaca','A','Pretti'),
    (19,'c-b-1','cachaca','B','Ivan'),(20,'c-b-2','cachaca','B','Felipe'),(21,'c-b-3','cachaca','B','PP'),
    (22,'c-b-4','cachaca','B','Farouk'),(23,'c-b-5','cachaca','B','Moacir'),(24,'c-b-6','cachaca','B','Enio')
  ) as v(ord,id,team,category,name);
  for i in 1..12 loop
    w := case when i <= 6 then 1 else 2 end;
    -- Match numbers follow play order: A+A on court 1, B+B on court 2.
    cat := case when w = 2 then 'A+B' when i % 2 = 1 then 'A+A' else 'B+B' end;
    c := case when i % 2 = 1 then 1 else 2 end; seq := (i + 1) / 2;
    games := games || jsonb_build_array(jsonb_build_object('id',i,'number',i,'window',w,'category',cat,'court',c,'sequence',seq,
      'scheduled_at',null,'status','awaiting_lineup','players',jsonb_build_object('ressaca','[]'::jsonb,'cachaca','[]'::jsonb),
      'score',jsonb_build_object('ressaca',0,'cachaca',0),'tiebreak',null,'winner',null,'points',case when w=1 then 1 else 3 end,'names_snapshot',null));
  end loop;
  return jsonb_build_object(
    'event',jsonb_build_object('slug','lagercup-2026','name','Lager Cup','edition',2026,'start_date','2026-12-05','end_date','2026-12-05',
      'location','Ilha Tênis Colatina','timezone','America/Sao_Paulo','court_count',2,'super_set_games',8,'no_ad',true,'tiebreak_at',7,'tiebreak_target',7,'started_at',null),
    'teams',jsonb_build_array(jsonb_build_object('id','ressaca','name','Ressaca','color','#C00058','crest','/lagercup/assets/ressaca-logo.png'),
      jsonb_build_object('id','cachaca','name','Cachaça','color','#263FC5','crest','/lagercup/assets/cachaca-logo.png')),
    'players',players,
    'windows',jsonb_build_array(
      jsonb_build_object('number',1,'revealed',false,'revealed_at',null,'lineups',jsonb_build_object('ressaca',blank,'cachaca',blank)),
      jsonb_build_object('number',2,'revealed',false,'revealed_at',null,'revealed_rounds','[]'::jsonb,'lineups',jsonb_build_object('ressaca',blank,'cachaca',blank)),
      jsonb_build_object('number',3,'revealed',false,'revealed_at',null,'lineups',jsonb_build_object('ressaca','[[null,null]]'::jsonb,'cachaca','[[null,null]]'::jsonb))),
    'matches',games,
    'decider',jsonb_build_object('id',13,'number',13,'window',3,'category','A+B','court',1,'sequence',7,'scheduled_at',null,
      'status','awaiting_lineup','players',jsonb_build_object('ressaca','[]'::jsonb,'cachaca','[]'::jsonb),'score',jsonb_build_object('ressaca',0,'cachaca',0),
      'tiebreak',null,'winner',null,'points',0,'names_snapshot',null,'enabled',false));
end $$;

-- Used on save/reveal and every start, including a reopened game.
create or replace function private.lagercup_assert_round_ready(p_state jsonb,p_round integer)
returns void language plpgsql immutable set search_path='' as $$
begin
  if p_round is null or p_round not between 1 and 3 then raise exception 'Rodada inválida.' using errcode='22023'; end if;
  if exists(select 1 from jsonb_array_elements(p_state->'matches') x where x->>'window'='1' and x->>'status'<>'finished') then
    raise exception 'Encerre os seis jogos da primeira janela antes de montar ou iniciar a segunda.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements(p_state->'matches') x where x->>'window'='2'
    and (x->>'number')::integer < 7+(p_round-1)*2 and x->>'status'<>'finished') then
    raise exception 'Encerre os dois jogos de cada rodada anterior antes de avançar.' using errcode='22023';
  end if;
end $$;

create or replace function private.lagercup_project(p_state jsonb, p_revision bigint, p_updated_at timestamptz)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare s jsonb := private.lagercup_recalculate(p_state); wins jsonb:='[]'; w jsonb; pairs jsonb; team text; i integer;
begin
  for w in select value from jsonb_array_elements(s->'windows') loop
    if not (w->>'revealed')::boolean then w:=w-'lineups';
    elsif w->>'number'='2' then
      -- A previous reveal must never expose the next round's private choices.
      foreach team in array array['ressaca','cachaca'] loop
        pairs:=w#>array['lineups',team];
        for i in 0..5 loop
          if not coalesce(w->'revealed_rounds','[]'::jsonb) @> jsonb_build_array(i/2+1) then
            pairs:=jsonb_set(pairs,array[i::text],'[null,null]'::jsonb);
          end if;
        end loop;
        w:=jsonb_set(w,array['lineups',team],pairs);
      end loop;
    end if;
    wins:=wins||jsonb_build_array(w);
  end loop;
  s:=jsonb_set(s,'{windows}',wins);
  return s||jsonb_build_object('revision',p_revision,'updated_at',p_updated_at);
end $$;

create or replace function private.lagercup_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_slug text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e private.lagercup_events%rowtype; s jsonb; v jsonb; w jsonb; m jsonb; other jsonb; arr jsonb; item jsonb; snapshot_names jsonb;
  team text; pid text; reason text; round_no integer; pair_index integer; round_pairs jsonb; n integer; idx integer; win integer; mid integer; c integer; completed1 integer; old_revealed boolean;
  used boolean; rules_changed boolean; text_value text; dt timestamptz; new_revision bigint; updated timestamptz:=clock_timestamp();
begin
  perform private.lagercup_assert_admin();
  if p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'Dados da operação inválidos.' using errcode='22023'; end if;
  select * into e from private.lagercup_events where slug=p_slug for update;
  if not found then raise exception 'Edição não encontrada.' using errcode='P0002'; end if;
  if p_expected_revision is null or p_expected_revision <> e.revision then
    raise exception 'Outra pessoa atualizou o torneio. Atualize a tela e confira os dados antes de salvar.' using errcode='40001';
  end if;
  s:=private.lagercup_recalculate(e.state); reason:=nullif(trim(p_payload->>'reason'),'');
  if length(coalesce(reason,''))>1000 then raise exception 'Motivo muito longo.' using errcode='22023'; end if;
  select count(*) into completed1 from jsonb_array_elements(s->'matches') x where x->>'window'='1' and x->>'status'='finished';

  if p_action='save_event' then
    v:=s->'event';
    foreach text_value in array array['name','location','timezone','start_date','end_date'] loop
      if p_payload ? text_value then
        if jsonb_typeof(p_payload->text_value) is distinct from 'string' then raise exception 'Texto inválido para %.',text_value using errcode='22023'; end if;
        v:=jsonb_set(v,array[text_value],p_payload->text_value);
      end if;
    end loop;
    foreach text_value in array array['edition','no_ad','tiebreak_at','tiebreak_target'] loop
      if p_payload ? text_value then v:=jsonb_set(v,array[text_value],p_payload->text_value); end if;
    end loop;
    if length(trim(coalesce(v->>'name','')))<1 or length(v->>'name')>100 or length(trim(coalesce(v->>'location','')))<1 or length(v->>'location')>160 then raise exception 'Nome e local são obrigatórios.' using errcode='22023'; end if;
    if not exists(select 1 from pg_catalog.pg_timezone_names where name=v->>'timezone') then raise exception 'Fuso horário inválido.' using errcode='22023'; end if;
    if not (coalesce(v->>'edition','') ~ '^\d{4}$') or (v->>'edition')::integer<2026 or (v->>'edition')::integer>2100 then raise exception 'Edição inválida.' using errcode='22023'; end if;
    if not (coalesce(v->>'start_date','') ~ '^\d{4}-\d{2}-\d{2}$') or not (coalesce(v->>'end_date','') ~ '^\d{4}-\d{2}-\d{2}$') then raise exception 'Use datas no formato AAAA-MM-DD.' using errcode='22023'; end if;
    if (v->>'start_date')::date>(v->>'end_date')::date then raise exception 'A data final deve ser igual ou posterior à data inicial.' using errcode='22023'; end if;
    if jsonb_typeof(v->'no_ad') is distinct from 'boolean' or coalesce(v->>'tiebreak_at','')<>'7' or not (coalesce(v->>'tiebreak_target','') ~ '^\d{1,2}$') or (v->>'tiebreak_target')::integer not between 5 and 21 then raise exception 'Regras inválidas: Super Set 8, tie-break em 7 a 7.' using errcode='22023'; end if;
    rules_changed:=(v->'no_ad' is distinct from s#>'{event,no_ad}') or (v->'tiebreak_at' is distinct from s#>'{event,tiebreak_at}') or (v->'tiebreak_target' is distinct from s#>'{event,tiebreak_target}');
    if rules_changed and s#>>'{event,started_at}' is not null then raise exception 'As regras só podem mudar antes do início do torneio.' using errcode='22023'; end if;
    s:=jsonb_set(s,'{event}',v);
  elsif p_action='save_team' then
    team:=p_payload->>'team_id'; if team not in ('ressaca','cachaca') or team is null then raise exception 'Equipe inválida.' using errcode='22023'; end if;
    idx:=case when team='ressaca' then 0 else 1 end; v:=s->'teams'->idx;
    foreach text_value in array array['name','color','crest'] loop
      if p_payload ? text_value then
        if jsonb_typeof(p_payload->text_value) is distinct from 'string' then raise exception 'Texto inválido para %.',text_value using errcode='22023'; end if;
        v:=jsonb_set(v,array[text_value],p_payload->text_value);
      end if;
    end loop;
    if length(trim(coalesce(v->>'name','')))<1 or length(v->>'name')>60 or not (coalesce(v->>'color','') ~ '^#[0-9a-fA-F]{6}$') then raise exception 'Nome ou cor da equipe inválidos.' using errcode='22023'; end if;
    if length(coalesce(v->>'crest',''))>1024 or not (coalesce(v->>'crest','')='' or v->>'crest' ~ '^/[^/]' or v->>'crest' ~ '^https://[^[:space:]]+$') then raise exception 'Use um endereço HTTPS ou um arquivo local para o escudo.' using errcode='22023'; end if;
    s:=jsonb_set(s,array['teams',idx::text],v);
  elsif p_action='save_player' then
    pid:=p_payload->>'player_id'; text_value:=trim(coalesce(p_payload->>'name',''));
    if jsonb_typeof(p_payload->'name') is distinct from 'string' or length(text_value)<1 or length(text_value)>80 then raise exception 'Informe um nome com até 80 caracteres.' using errcode='22023'; end if;
    select ordinality::integer-1,value into idx,v from jsonb_array_elements(s->'players') with ordinality where value->>'id'=pid;
    if v is null then raise exception 'Jogador não encontrado.' using errcode='22023'; end if;
    select exists(select 1 from jsonb_array_elements((s->'matches')||jsonb_build_array(s->'decider')) x
      where x->>'started_at' is not null and ((x#>'{players,ressaca}') ? pid or (x#>'{players,cachaca}') ? pid)) into used;
    if coalesce((p_payload->>'replace')::boolean,false) and used then raise exception 'Este participante já jogou. Substituição não permitida; use correção do nome com motivo.' using errcode='22023'; end if;
    if used and text_value<>v->>'name' and reason is null then raise exception 'Informe o motivo da correção do nome. Os resultados anteriores manterão o nome registrado.' using errcode='22023'; end if;
    v:=jsonb_set(v,'{name}',to_jsonb(text_value)); s:=jsonb_set(s,array['players',idx::text],v);
  elsif p_action in ('save_round_lineup','reveal_round') then
    round_no:=(p_payload->>'round')::integer;
    perform private.lagercup_assert_round_ready(s,round_no);
    w:=s->'windows'->1;
    if coalesce(w->'revealed_rounds','[]'::jsonb) @> jsonb_build_array(round_no) then
      raise exception 'Esta rodada já foi revelada. As duplas não podem mudar por estratégia.' using errcode='22023';
    end if;
    if p_action='save_round_lineup' then
      team:=p_payload->>'team_id'; round_pairs:=p_payload->'pairs';
      if team is null or team not in ('ressaca','cachaca') or jsonb_typeof(round_pairs) is distinct from 'array' or jsonb_array_length(round_pairs)<>2 then
        raise exception 'Informe duas duplas A+B, uma para cada quadra.' using errcode='22023';
      end if;
      v:=w#>array['lineups',team];
      for pair_index in 0..1 loop
        v:=jsonb_set(v,array[((round_no-1)*2+pair_index)::text],round_pairs->pair_index);
      end loop;
      -- Validating all six slots also rejects reuse of a player from earlier rounds.
      perform private.lagercup_validate_lineup(s,2,team,v,false);
      w:=jsonb_set(w,array['lineups',team],v);
      s:=jsonb_set(s,'{windows,1}',w);
    else
      foreach team in array array['ressaca','cachaca'] loop
        v:=w#>array['lineups',team];
        perform private.lagercup_validate_lineup(s,2,team,v,false);
        for pair_index in ((round_no-1)*2)..((round_no-1)*2+1) loop
          if v#>>array[pair_index::text,'0'] is null or v#>>array[pair_index::text,'1'] is null then
            raise exception 'Complete as duas duplas das duas equipes antes de revelar a rodada.' using errcode='22023';
          end if;
        end loop;
      end loop;
      for pair_index in 0..1 loop
        idx:=6+(round_no-1)*2+pair_index;
        m:=s->'matches'->idx;
        m:=m||jsonb_build_object('status','scheduled','court',pair_index+1,'players',jsonb_build_object(
          'ressaca',w#>'{lineups,ressaca}'->((round_no-1)*2+pair_index),
          'cachaca',w#>'{lineups,cachaca}'->((round_no-1)*2+pair_index)));
        s:=jsonb_set(s,array['matches',idx::text],m);
      end loop;
      w:=w||jsonb_build_object('revealed',true,'revealed_at',updated,'revealed_rounds',coalesce(w->'revealed_rounds','[]'::jsonb)||jsonb_build_array(round_no));
      s:=jsonb_set(s,'{windows,1}',w);
    end if;
  elsif p_action in ('save_lineup','reveal_window') then
    win:=(p_payload->>'window')::integer;
    if win is null or win not in (1,2,3) then raise exception 'Janela inválida.' using errcode='22023'; end if;
    if win=2 then raise exception 'A segunda janela é organizada por rodada. Use salvar ou revelar rodada.' using errcode='22023'; end if;
    if win=3 and not (s#>>'{summary,decider_required}')::boolean then raise exception 'O desempate só abre após os 12 jogos terminarem em 12 a 12.' using errcode='22023'; end if;
    w:=s->'windows'->(win-1); old_revealed:=(w->>'revealed')::boolean;
    select exists(select 1 from jsonb_array_elements((s->'matches')||jsonb_build_array(s->'decider')) x where (x->>'window')::integer=win and x->>'started_at' is not null) into used;
    if old_revealed and (reason is null or used) then
      raise exception 'Após a revelação, a correção exige motivo e só pode ocorrer antes do primeiro jogo da janela.' using errcode='22023'; end if;
    if p_action='save_lineup' then
      team:=p_payload->>'team_id'; v:=p_payload->'pairs';
      perform private.lagercup_validate_lineup(s,win,team,v,old_revealed);
      w:=jsonb_set(w,array['lineups',team],v); s:=jsonb_set(s,array['windows',(win-1)::text],w);
    end if;
    if p_action='reveal_window' or old_revealed then
      s:=private.lagercup_publish_lineup(s,win);
      s:=jsonb_set(s,array['windows',(win-1)::text,'revealed'],'true');
      s:=jsonb_set(s,array['windows',(win-1)::text,'revealed_at'],to_jsonb(updated));
    end if;
  elsif p_action in ('schedule_match','start_match','save_score','finish_match','reopen_match') then
    mid:=(p_payload->>'match_id')::integer;
    if mid is null or mid not between 1 and 13 then raise exception 'Jogo inválido.' using errcode='22023'; end if;
    m:=case when mid=13 then s->'decider' else s->'matches'->(mid-1) end;
    win:=(m->>'window')::integer;
    if mid=13 and not (s#>>'{summary,decider_required}')::boolean then raise exception 'O desempate ainda não está disponível.' using errcode='22023'; end if;
    if p_action='schedule_match' then
      c:=(p_payload->>'court')::integer;
      if c is null or c not in (1,2) then raise exception 'Escolha a quadra 1 ou 2.' using errcode='22023'; end if;
      if win=2 and c<>(case when mid%2=1 then 1 else 2 end) then raise exception 'Na segunda janela, as duplas enfrentam a equipe escolhida para a mesma quadra.' using errcode='22023'; end if;
      if m->>'status'='finished' then raise exception 'Reabra o resultado antes de alterar sua programação.' using errcode='22023'; end if;
      dt:=nullif(p_payload->>'scheduled_at','')::timestamptz;
      if dt is not null and not isfinite(dt) then raise exception 'Horário previsto inválido.' using errcode='22023'; end if;
      m:=m||jsonb_build_object('court',c,'scheduled_at',dt);
    else
      if win=2 and not coalesce(s#>'{windows,1,revealed_rounds}','[]'::jsonb) @> jsonb_build_array((mid-7)/2+1) then
        raise exception 'Revele esta rodada antes de iniciar ou pontuar seus jogos.' using errcode='22023';
      end if;
      if not (s#>>array['windows',(win-1)::text,'revealed'])::boolean then raise exception 'Revele as duplas antes de iniciar ou pontuar o jogo.' using errcode='22023'; end if;
      if p_action='start_match' then
        if m->>'status'<>'scheduled' then raise exception 'O jogo precisa estar programado para iniciar.' using errcode='22023'; end if;
        if win=2 then perform private.lagercup_assert_round_ready(s,(mid-7)/2+1); end if;
        m:=m||jsonb_build_object('status','live','started_at',coalesce(m->>'started_at',updated::text));
        s:=jsonb_set(s,'{event,started_at}',coalesce(nullif(s#>'{event,started_at}','null'::jsonb),to_jsonb(updated)));
      elsif p_action='reopen_match' then
        if m->>'status'<>'finished' or reason is null then raise exception 'Para reabrir um resultado encerrado, informe o motivo.' using errcode='22023'; end if;
        m:=m||jsonb_build_object('status','scheduled','winner',null,'finished_at',null);
      else
        if m->>'status' not in ('live','finished') then raise exception 'Inicie o jogo antes de atualizar ou confirmar o placar.' using errcode='22023'; end if;
        if m->>'status'='finished' and (p_action<>'finish_match' or reason is null) then raise exception 'Para corrigir um resultado encerrado, informe o motivo e confirme novamente o vencedor.' using errcode='22023'; end if;
        m:=m||jsonb_build_object('score',p_payload->'score','tiebreak',coalesce(p_payload->'tiebreak','null'::jsonb));
        team:=private.lagercup_validate_score(s,m,p_action='finish_match');
        if p_action='finish_match' then m:=m||jsonb_build_object('status','finished','winner',team,'finished_at',updated); end if;
      end if;
    end if;
    if m->>'status'='live' then
      for other in select value from jsonb_array_elements((s->'matches')||jsonb_build_array(s->'decider')) loop
        if (other->>'id')::integer<>mid and other->>'status'='live' then
          if other->>'court'=m->>'court' then raise exception 'Esta quadra já tem um jogo em andamento.' using errcode='22023'; end if;
          if exists(select 1 from jsonb_array_elements_text((m#>'{players,ressaca}')||(m#>'{players,cachaca}')) as participant(id)
            where (other#>'{players,ressaca}') ? participant.id or (other#>'{players,cachaca}') ? participant.id) then
            raise exception 'Um jogador já está em outra partida em andamento.' using errcode='22023'; end if;
        end if;
      end loop;
    end if;
    if p_action='start_match' and (m->'names_snapshot' is null or m->'names_snapshot'='null'::jsonb) then
      snapshot_names:='{}';
      foreach team in array array['ressaca','cachaca'] loop
        select jsonb_agg(p.value->>'name' order by selected.ordinality) into arr
        from jsonb_array_elements_text(m#>array['players',team]) with ordinality selected(id,ordinality)
        join jsonb_array_elements(s->'players') p(value) on p.value->>'id'=selected.id;
        snapshot_names:=jsonb_set(snapshot_names,array[team],arr);
      end loop;
      m:=jsonb_set(m,'{names_snapshot}',snapshot_names);
    end if;
    if mid=13 then s:=jsonb_set(s,'{decider}',m); else s:=jsonb_set(s,array['matches',(mid-1)::text],m); end if;
  else raise exception 'Operação desconhecida.' using errcode='22023'; end if;

  s:=private.lagercup_recalculate(s); new_revision:=e.revision+1;
  update private.lagercup_events set state=s,revision=new_revision,updated_at=updated where slug=p_slug;
  insert into private.lagercup_audit(slug,revision,actor,action,reason,before_state,after_state,created_at)
    values(p_slug,new_revision,auth.uid(),p_action,reason,e.state,s,updated);
  insert into public.lagercup_public_snapshots(slug,snapshot,updated_at) values(p_slug,private.lagercup_project(s,new_revision,updated),updated)
    on conflict(slug) do update set snapshot=excluded.snapshot,updated_at=excluded.updated_at;
  return private.lagercup_admin_snapshot(p_slug);
end $$;

revoke all on function private.lagercup_assert_round_ready(jsonb,integer) from public,anon,authenticated;

-- Reviewed correction of the still-unstarted edition only. No reset of stored results.
do $$
declare e private.lagercup_events%rowtype; s jsonb; ts timestamptz:=clock_timestamp();
begin
  select * into e from private.lagercup_events where slug='lagercup-2026' for update;
  if not found then raise exception 'A edição Lager Cup 2026 precisa existir antes desta atualização.'; end if;
  if e.state#>'{windows,1,revealed_rounds}' is not null then
    -- An already-applied migration must never rewrite later operator edits.
    return;
  end if;
  if e.revision<>1 or e.state#>>'{event,started_at}' is not null
    or e.state#>>'{players,16,id}' is distinct from 'c-a-5' or e.state#>>'{players,16,name}' is distinct from 'PP'
    or e.state#>>'{players,20,id}' is distinct from 'c-b-3' or e.state#>>'{players,20,name}' is distinct from 'Nitz'
    or exists(select 1 from jsonb_array_elements(e.state->'matches') m where m->>'status'<>'awaiting_lineup') then
    raise exception 'A edição foi alterada desde a conferência. Revise os dados antes de aplicar as novas regras.';
  end if;
  s:=jsonb_set(e.state,'{event,start_date}','"2026-12-05"');
  s:=jsonb_set(s,'{event,end_date}','"2026-12-05"');
  s:=jsonb_set(s,'{players,16,name}','"Nitz"');
  s:=jsonb_set(s,'{players,20,name}','"PP"');
  s:=jsonb_set(s,'{windows,1,revealed_rounds}','[]');
  update private.lagercup_events set state=s,revision=e.revision+1,updated_at=ts where slug=e.slug;
  insert into private.lagercup_audit(slug,revision,actor,action,reason,before_state,after_state,created_at)
    values(e.slug,e.revision+1,null,'update_rules_2026','Regulamento aprovado: 05/12, Nitz na A, PP na B e segunda janela por rodadas.',e.state,s,ts);
  update public.lagercup_public_snapshots set snapshot=private.lagercup_project(s,e.revision+1,ts),updated_at=ts where slug=e.slug;
end $$;
