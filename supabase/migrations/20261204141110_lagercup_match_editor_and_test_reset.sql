-- Only the opening round is blind; later replies publish the court atomically.
-- Installing this migration DOES NOT reset any existing event or its results.
create or replace function private.lagercup_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_slug text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e private.lagercup_events%rowtype; s jsonb; w jsonb; v jsonb; pairs jsonb; flags jsonb; m jsonb; team text; first_team text;
  win integer; r integer; c integer; idx integer; first_c integer; last_c integer; j integer; mid integer; player_idx integer; side_idx integer;
  cat text; pid text; selected text; selected_name text; reason text; shortage jsonb; draw_counts jsonb; excluded jsonb:='[]'; used jsonb; pool jsonb; record jsonb; candidate jsonb;
  ts timestamptz:=clock_timestamp(); rev bigint;
begin
  perform private.lagercup_assert_admin();
  if p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'Dados da operação inválidos.' using errcode='22023'; end if;
  select * into e from private.lagercup_events where slug=p_slug for update;
  if not found then raise exception 'Edição não encontrada.' using errcode='P0002'; end if;
  if p_expected_revision is null or p_expected_revision<>e.revision then raise exception 'Outra pessoa atualizou o torneio. Atualize a tela e confira os dados antes de salvar.' using errcode='40001'; end if;
  if p_action in ('save_lineup','save_round_lineup','submit_lineup','submit_round_lineup') then raise exception 'Use a escalação compartilhada e confirme o envio. Rascunhos não são salvos.' using errcode='22023'; end if;
  s:=private.lagercup_recalculate(private.lagercup_normalize_courts(private.lagercup_normalize_rounds(e.state)));
  win:=(p_payload->>'window')::integer;
  if p_action='reset_test_matches' then
    reason:=nullif(trim(p_payload->>'reason'),'');
    if p_payload->>'confirmation' is distinct from 'RESET TESTES LAGER CUP' then
      raise exception 'Confirme explicitamente RESET TESTES LAGER CUP para limpar os jogos de teste.' using errcode='22023';
    end if;
    if reason is null or length(reason)>1000 then raise exception 'Informe o motivo da limpeza, com até 1000 caracteres.' using errcode='22023'; end if;
    -- Reset only competition activity. Keep the configured event, teams and athlete identities.
    -- The complete previous state stays in the append-only audit written below.
    v:=private.lagercup_seed_state();
    s:=s||jsonb_build_object('windows',v->'windows','matches',v->'matches','decider',v->'decider','substitutions','[]'::jsonb);
    s:=jsonb_set(s,'{event,started_at}','null');
    select jsonb_agg(p-'unavailable'-'unavailable_at' order by ord) into v from jsonb_array_elements(s->'players') with ordinality x(p,ord);
    s:=jsonb_set(s,'{players}',v);
  elsif p_action in ('submit_shared_round_lineup','reveal_round','reveal_court') then
    r:=(p_payload->>'round')::integer;
    c:=(p_payload->>'court')::integer;
    if (r=1 and not private.lagercup_round_ready(s,win,r)) or (r is distinct from 1 and not private.lagercup_court_ready(s,win,r,c)) then
      raise exception 'Conclua o jogo anterior desta quadra antes de escalar. A segunda janela exige os seis jogos da primeira.' using errcode='22023'; end if;
    if p_action='reveal_court' and r=1 then raise exception 'Os dois primeiros confrontos são revelados juntos.' using errcode='22023'; end if;
    if p_action='reveal_round' and r is distinct from 1 then raise exception 'Revele cada confronto pelo botão da própria quadra.' using errcode='22023'; end if;
    if r=1 and c is not null then raise exception 'A primeira rodada exige as duas quadras juntas.' using errcode='22023'; end if;
    w:=s->'windows'->(win-1);
    first_c:=case when r=1 then 0 else c-1 end; last_c:=case when r=1 then 1 else c-1 end;
    for c in first_c..last_c loop
      if private.lagercup_court_revealed(s,win,r,c+1) then raise exception 'Este confronto já foi revelado. As duplas não podem mudar por estratégia.' using errcode='22023'; end if;
    end loop;
    if p_action in ('reveal_round','reveal_court') then
      foreach team in array array['ressaca','cachaca'] loop
        perform private.lagercup_validate_lineup(s,win,team,private.lagercup_confirmed_pairs(s,win,team),false);
        for c in first_c..last_c loop
          idx:=(r-1)*2+c;
          if not coalesce((w#>>array['submitted',team,idx::text])::boolean,false) then raise exception 'As duas equipes precisam confirmar suas duas duplas antes de revelar.' using errcode='22023'; end if;
        end loop;
      end loop;
      for c in first_c..last_c loop
        idx:=(win-1)*6+(r-1)*2+c; m:=s->'matches'->idx;
        m:=m||jsonb_build_object('status','scheduled','court',c+1,'players',jsonb_build_object(
          'ressaca',w#>'{lineups,ressaca}'->((r-1)*2+c),'cachaca',w#>'{lineups,cachaca}'->((r-1)*2+c)));
        s:=jsonb_set(s,array['matches',idx::text],m);
      end loop;
      for c in first_c..last_c loop w:=jsonb_set(w,array['revealed_courts',((r-1)*2+c)::text],'true'); end loop;
      w:=w||jsonb_build_object('revealed',true,'revealed_at',ts);
      if (w#>>array['revealed_courts',((r-1)*2)::text])::boolean and (w#>>array['revealed_courts',((r-1)*2+1)::text])::boolean
        and not coalesce(w->'revealed_rounds','[]') @> jsonb_build_array(r) then
        w:=w||jsonb_build_object('revealed_rounds',coalesce(w->'revealed_rounds','[]')||jsonb_build_array(r));
      end if;
    else
      team:=p_payload->>'team_id'; pairs:=p_payload->'pairs';
      if team is null or team not in ('ressaca','cachaca') then raise exception 'Equipe inválida.' using errcode='22023'; end if;
      if jsonb_typeof(pairs) is distinct from 'array' or jsonb_array_length(pairs)<>2 then raise exception 'Informe duas duplas, uma por quadra.' using errcode='22023'; end if;
      if r=1 then
        if p_payload->>'court' is not null then raise exception 'Na primeira rodada, confirme as duas duplas juntas.' using errcode='22023'; end if;
        first_c:=0; last_c:=1;
      else
        c:=(p_payload->>'court')::integer;
        if c is null or c not in (1,2) then raise exception 'Escolha a quadra para indicar sua dupla.' using errcode='22023'; end if;
        first_c:=c-1; last_c:=c-1;
      end if;
      used:=private.lagercup_used_players(s,win,team); shortage:=private.lagercup_shortage(s,win,team); draw_counts:='{"A":0,"B":0}';
      reason:=nullif(trim(p_payload->>'draw_reason'),''); v:=w#>array['lineups',team]; flags:=w#>array['submitted',team];
      -- Validate all ordinary choices before any random draw; exclude every selection in this atomic submission.
      for c in first_c..last_c loop
        idx:=(r-1)*2+c;
        if coalesce((flags->>idx)::boolean,false) then raise exception 'Dupla já confirmada. Não é permitido trocar por estratégia.' using errcode='22023'; end if;
        if r>1 then
          first_team:=s#>>array['matches',((win-1)*6+(r-2)*2+c)::text,'winner'];
          if first_team is null then raise exception 'Confirme o vencedor anterior desta quadra.' using errcode='22023'; end if;
          if team<>first_team and not coalesce((w#>>array['submitted',first_team,idx::text])::boolean,false) then raise exception 'A vencedora da rodada anterior nesta quadra deve indicar primeiro.' using errcode='22023'; end if;
        end if;
        if jsonb_typeof(pairs->c) is distinct from 'array' or jsonb_array_length(pairs->c)<>2 then raise exception 'Complete a dupla antes de confirmar.' using errcode='22023'; end if;
        for j in 0..1 loop
          pid:=pairs#>>array[c::text,j::text]; cat:=case when win=1 then case when c=0 then 'A' else 'B' end else case when j=0 then 'A' else 'B' end end;
          if pid='__draw__' then
            draw_counts:=jsonb_set(draw_counts,array[cat],to_jsonb((draw_counts->>cat)::integer+1));
          else
            select value into candidate from jsonb_array_elements(s->'players') where value->>'id'=pid;
            if candidate is null or candidate->>'team_id'<>team or candidate->>'category'<>cat or coalesce((candidate->>'unavailable')::boolean,false) then raise exception 'Selecione um atleta disponível da equipe e categoria indicadas.' using errcode='22023'; end if;
            if used ? pid or excluded ? pid then raise exception 'Atleta já utilizado nesta janela. Repetição somente por sorteio quando faltar atleta.' using errcode='22023'; end if;
            excluded:=excluded||jsonb_build_array(pid);
          end if;
        end loop;
      end loop;
      foreach cat in array array['A','B'] loop
        if (draw_counts->>cat)::integer>(shortage->>cat)::integer then raise exception 'Há atletas disponíveis suficientes. O sorteio é permitido somente para cobrir uma falta comprovada.' using errcode='22023'; end if;
      end loop;
      if ((draw_counts->>'A')::integer+(draw_counts->>'B')::integer)>0 and (reason is null or length(reason)>1000) then raise exception 'Informe o motivo da substituição por sorteio, com até 1000 caracteres.' using errcode='22023'; end if;
      for c in first_c..last_c loop
        idx:=(r-1)*2+c;
        for j in 0..1 loop
          if pairs#>>array[c::text,j::text]='__draw__' then
            cat:=case when win=1 then case when c=0 then 'A' else 'B' end else case when j=0 then 'A' else 'B' end end;
            pool:=private.lagercup_draw_pool(s,team,cat,excluded,null);
            if jsonb_array_length(pool)=0 then raise exception 'Nenhum atleta elegível para o sorteio. Aguarde a outra quadra ou confira os indisponíveis.' using errcode='22023'; end if;
            selected:=pool->>floor(random()*jsonb_array_length(pool))::integer;
            select value->>'name' into selected_name from jsonb_array_elements(s->'players') where value->>'id'=selected;
            pairs:=jsonb_set(pairs,array[c::text,j::text],to_jsonb(selected)); excluded:=excluded||jsonb_build_array(selected);
            record:=jsonb_build_object('id',gen_random_uuid(),'kind','lineup_shortage','match_id',(win-1)*6+idx+1,'window',win,'slot_index',idx,'side_index',j,
              'team_id',team,'category',cat,'out_player_id',null,'in_player_id',selected,'out_name',null,'in_name',selected_name,'candidate_ids',pool,'actor',auth.uid(),'reason',reason,'at',ts);
            s:=s||jsonb_build_object('substitutions',coalesce(s->'substitutions','[]')||jsonb_build_array(record));
          end if;
        end loop;
        v:=jsonb_set(v,array[idx::text],pairs->c); flags:=jsonb_set(flags,array[idx::text],'true');
      end loop;
      w:=jsonb_set(w,array['lineups',team],v); w:=jsonb_set(w,array['submitted',team],flags);
      s:=jsonb_set(s,array['windows',(win-1)::text],w);
      perform private.lagercup_validate_lineup(s,win,team,private.lagercup_confirmed_pairs(s,win,team),false);
    end if;
    -- Outside the opening blind round, the response publishes this court immediately.
    -- Both submissions, match players and reveal flags share the same lock/revision/audit.
    if p_action='submit_shared_round_lineup' and r>1 then
      c:=(p_payload->>'court')::integer-1; idx:=(r-1)*2+c;
      if coalesce((w#>>array['submitted','ressaca',idx::text])::boolean,false)
        and coalesce((w#>>array['submitted','cachaca',idx::text])::boolean,false) then
        mid:=(win-1)*6+idx;
        m:=s->'matches'->mid;
        m:=m||jsonb_build_object('status','scheduled','court',c+1,'players',jsonb_build_object(
          'ressaca',w#>array['lineups','ressaca',idx::text],'cachaca',w#>array['lineups','cachaca',idx::text]));
        s:=jsonb_set(s,array['matches',mid::text],m);
        w:=jsonb_set(w,array['revealed_courts',idx::text],'true');
        w:=w||jsonb_build_object('revealed',true,'revealed_at',ts);
        if (w#>>array['revealed_courts',((r-1)*2)::text])::boolean and (w#>>array['revealed_courts',((r-1)*2+1)::text])::boolean
          and not coalesce(w->'revealed_rounds','[]') @> jsonb_build_array(r) then
          w:=w||jsonb_build_object('revealed_rounds',coalesce(w->'revealed_rounds','[]')||jsonb_build_array(r));
        end if;
      end if;
    end if;
    s:=jsonb_set(s,array['windows',(win-1)::text],w);
  elsif p_action in ('submit_shared_lineup','reveal_window') then
    if win is distinct from 3 then raise exception 'As duas janelas são organizadas por rodada. Atualize a página.' using errcode='22023'; end if;
    if not (s#>>'{summary,decider_required}')::boolean then raise exception 'O desempate só abre após os 12 jogos terminarem em 12 a 12.' using errcode='22023'; end if;
    w:=s->'windows'->2;
    if (w->>'revealed')::boolean then raise exception 'O desempate já foi revelado.' using errcode='22023'; end if;
    if p_action='reveal_window' then
      if not coalesce((w#>>'{submitted,ressaca}')::boolean,false) or not coalesce((w#>>'{submitted,cachaca}')::boolean,false) then raise exception 'As duas equipes precisam confirmar antes de revelar.' using errcode='22023'; end if;
      s:=private.lagercup_publish_lineup(s,3); w:=w||jsonb_build_object('revealed',true,'revealed_at',ts);
    else
      team:=p_payload->>'team_id'; pairs:=p_payload->'pairs';
      if team is null or team not in ('ressaca','cachaca') then raise exception 'Equipe inválida.' using errcode='22023'; end if;
      if coalesce((w#>>array['submitted',team])::boolean,false) then raise exception 'Dupla já confirmada.' using errcode='22023'; end if;
      perform private.lagercup_validate_lineup(s,3,team,pairs,true);
      w:=jsonb_set(w,array['lineups',team],pairs); w:=jsonb_set(w,array['submitted',team],'true');
    end if;
    s:=jsonb_set(s,'{windows,2}',w);
  elsif p_action='draw_substitute' then
    mid:=(p_payload->>'match_id')::integer; pid:=p_payload->>'player_id'; reason:=nullif(trim(p_payload->>'reason'),'');
    if mid is null or mid not between 1 and 12 then raise exception 'Escolha um jogo de uma das duas janelas.' using errcode='22023'; end if;
    if reason is null or length(reason)>1000 then raise exception 'Informe o motivo da substituição, com até 1000 caracteres.' using errcode='22023'; end if;
    if p_payload ? 'substitute_id' or p_payload ? 'in_player_id' then raise exception 'O substituto é definido somente pelo sorteio.' using errcode='22023'; end if;
    m:=s->'matches'->(mid-1); win:=(m->>'window')::integer; idx:=(mid-1)%6;
    if m->>'status' not in ('scheduled','live') or not private.lagercup_court_revealed(s,win,idx/2+1,idx%2+1) then raise exception 'O sorteio exige um confronto revelado e ainda não encerrado.' using errcode='22023'; end if;
    select ordinality::integer-1,value into player_idx,candidate from jsonb_array_elements(s->'players') with ordinality where value->>'id'=pid;
    if candidate is null or coalesce((candidate->>'unavailable')::boolean,false) then raise exception 'Escolha um participante disponível desta partida.' using errcode='22023'; end if;
    team:=candidate->>'team_id'; cat:=candidate->>'category';
    select ordinality::integer-1 into side_idx from jsonb_array_elements_text(m#>array['players',team]) with ordinality where value=pid;
    if side_idx is null then raise exception 'O atleta não está nesta partida.' using errcode='22023'; end if;
    excluded:=(m#>'{players,ressaca}')||(m#>'{players,cachaca}');
    pool:=private.lagercup_draw_pool(s,team,cat,excluded,mid);
    if jsonb_array_length(pool)=0 then raise exception 'Nenhum atleta elegível para o sorteio. Aguarde a outra quadra ou confira os indisponíveis.' using errcode='22023'; end if;
    selected:=pool->>floor(random()*jsonb_array_length(pool))::integer;
            select value->>'name' into selected_name from jsonb_array_elements(s->'players') where value->>'id'=selected;
    record:=jsonb_build_object('id',gen_random_uuid(),'kind','injury','match_id',mid,'window',win,'slot_index',idx,'side_index',side_idx,'team_id',team,'category',cat,
      'out_player_id',pid,'in_player_id',selected,'out_name',candidate->>'name','in_name',selected_name,'candidate_ids',pool,'actor',auth.uid(),'reason',reason,'at',ts,'score',m->'score','tiebreak',m->'tiebreak',
      'players_before',m->'players','names_before',m->'names_snapshot');
    s:=s||jsonb_build_object('substitutions',coalesce(s->'substitutions','[]')||jsonb_build_array(record));
    candidate:=candidate||jsonb_build_object('unavailable',true,'unavailable_at',ts);
    s:=jsonb_set(s,array['players',player_idx::text],candidate);
    if m->>'status'='live' then
      m:=m||jsonb_build_object('starting_players',coalesce(m->'starting_players',m->'players'),'starting_names_snapshot',coalesce(m->'starting_names_snapshot',m->'names_snapshot'),
        'participated_players',coalesce(m->'participated_players',m->'players'));
      v:=m#>array['participated_players',team]; if not v ? selected then v:=v||jsonb_build_array(selected); end if;
      m:=jsonb_set(m,array['participated_players',team],v);
    end if;
    if m->'names_snapshot' is not null and m->'names_snapshot'<>'null'::jsonb then
      m:=m||jsonb_build_object('starting_names_snapshot',coalesce(nullif(m->'starting_names_snapshot','null'::jsonb),m->'names_snapshot'));
      select to_jsonb(value->>'name') into v from jsonb_array_elements(s->'players') where value->>'id'=selected;
      m:=jsonb_set(m,array['names_snapshot',team,side_idx::text],v);
    end if;
    m:=jsonb_set(m,array['players',team,side_idx::text],to_jsonb(selected));
    m:=m||jsonb_build_object('substitutions',coalesce(m->'substitutions','[]')||jsonb_build_array(jsonb_build_object('out_player_id',pid,'in_player_id',selected,'out_name',candidate->>'name','in_name',selected_name,'at',ts)));
    s:=jsonb_set(s,array['matches',(mid-1)::text],m);
    s:=jsonb_set(s,array['windows',(win-1)::text,'lineups',team,idx::text,side_idx::text],to_jsonb(selected));
    perform private.lagercup_validate_lineup(s,win,team,private.lagercup_confirmed_pairs(s,win,team),false);
  else
    if p_action='save_player' and coalesce((p_payload->>'replace')::boolean,false) and exists(select 1 from jsonb_array_elements(s->'players') p where p->>'id'=p_payload->>'player_id' and coalesce((p->>'unavailable')::boolean,false)) then
      raise exception 'Atleta retirado permanece no histórico. Utilize a substituição por sorteio.' using errcode='22023';
    end if;
    return private.lagercup_action_captains_v2(p_action,p_payload,p_expected_revision,p_slug);
  end if;
  s:=private.lagercup_recalculate(s); rev:=e.revision+1;
  update private.lagercup_events set state=s,revision=rev,updated_at=ts where slug=p_slug;
  insert into private.lagercup_audit(slug,revision,actor,action,reason,before_state,after_state,created_at)
    values(p_slug,rev,auth.uid(),p_action,case when p_action in ('draw_substitute','reset_test_matches') then reason else null end,e.state,s,ts);
  insert into public.lagercup_public_snapshots(slug,snapshot,updated_at) values(p_slug,private.lagercup_project(s,rev,ts),ts)
    on conflict(slug) do update set snapshot=excluded.snapshot,updated_at=excluded.updated_at;
  return private.lagercup_admin_snapshot(p_slug);
end $$;
