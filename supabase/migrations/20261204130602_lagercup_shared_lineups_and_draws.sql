-- Shared organizer device: confirmed lineups are sealed for every account, including their author.
-- Substitutions are committed random draws, never a preview that can be strategically rerolled.
create function private.lagercup_used_players(p_state jsonb,p_window integer,p_team text)
returns jsonb language sql immutable set search_path='' as $$
  select coalesce(jsonb_agg(distinct pid),'[]') from (
    select p.value as pid from jsonb_array_elements(p_state->'matches') m
      cross join lateral jsonb_array_elements_text(coalesce(m->'participated_players'->p_team,m->'players'->p_team,'[]')) p
      where (m->>'window')::integer=p_window and (m->>'status' in ('live','finished') or m->>'started_at' is not null)
    union
    select p.value from jsonb_array_elements(p_state#>array['windows',(p_window-1)::text,'lineups',p_team]) with ordinality slots(pair,ord)
      cross join lateral jsonb_array_elements_text(slots.pair) p
      where coalesce((p_state#>>array['windows',(p_window-1)::text,'submitted',p_team,(ord-1)::text])::boolean,false) and p.value is not null
  ) ids;
$$;
create function private.lagercup_shortage(p_state jsonb,p_window integer,p_team text)
returns jsonb language plpgsql immutable set search_path='' as $$
declare used jsonb:=private.lagercup_used_players(p_state,p_window,p_team); cat text; i integer; j integer; vacancies integer; available integer; result jsonb:='{}';
begin
  foreach cat in array array['A','B'] loop
    vacancies:=0;
    for i in 0..5 loop
      if not coalesce((p_state#>>array['windows',(p_window-1)::text,'submitted',p_team,i::text])::boolean,false) then
        for j in 0..1 loop
          if cat=(case when p_window=1 then case when i%2=0 then 'A' else 'B' end else case when j=0 then 'A' else 'B' end end) then vacancies:=vacancies+1; end if;
        end loop;
      end if;
    end loop;
    select count(*) into available from jsonb_array_elements(p_state->'players') p
      where p->>'team_id'=p_team and p->>'category'=cat and not coalesce((p->>'unavailable')::boolean,false) and not used ? (p->>'id');
    result:=result||jsonb_build_object(cat,greatest(vacancies-available,0));
  end loop;
  return result;
end $$;

create function private.lagercup_draw_visible(p_state jsonb,p_draw jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare win integer:=(p_draw->>'window')::integer; slot integer:=(p_draw->>'slot_index')::integer; r integer; c integer; w jsonb; first_team text;
begin
  if p_draw->>'kind'='injury' then return true; end if;
  r:=slot/2+1; c:=slot%2; w:=p_state->'windows'->(win-1);
  if coalesce(w->'revealed_rounds','[]') @> jsonb_build_array(r) then return true; end if;
  first_team:=case when r>1 then p_state#>>array['matches',((win-1)*6+(r-2)*2+c)::text,'winner'] else null end;
  return coalesce(r>1 and first_team=p_draw->>'team_id' and (w#>>array['submitted',first_team,slot::text])::boolean,false);
end $$;

alter function private.lagercup_view(jsonb,bigint,timestamptz,text) rename to lagercup_view_captains_v2;
revoke all on function private.lagercup_view_captains_v2(jsonb,bigint,timestamptz,text) from public,anon,authenticated;
create function private.lagercup_view(p_state jsonb,p_revision bigint,p_updated_at timestamptz,p_team text)
returns jsonb language plpgsql immutable set search_path='' as $$
declare s jsonb:=private.lagercup_view_captains_v2(p_state,p_revision,p_updated_at,null); win integer; visible jsonb;
begin
  -- Ignore p_team deliberately: no route returns private choices to a shared-device author.
  for win in 1..2 loop
    s:=jsonb_set(s,array['windows',(win-1)::text,'lineup_shortage'],jsonb_build_object(
      'ressaca',private.lagercup_shortage(p_state,win,'ressaca'),'cachaca',private.lagercup_shortage(p_state,win,'cachaca')));
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('kind',d->>'kind','match_id',d->'match_id','team_id',d->>'team_id',
    'out_player_id',d->'out_player_id','in_player_id',d->>'in_player_id','out_name',d->'out_name','in_name',d->'in_name','at',d->>'at')),'[]') into visible
    from jsonb_array_elements(coalesce(p_state->'substitutions','[]')) d where private.lagercup_draw_visible(p_state,d);
  return (s-'draw_history')||jsonb_build_object('lineup_mode','shared_sealed','substitutions',visible);
end $$;
create or replace function private.lagercup_project(p_state jsonb,p_revision bigint,p_updated_at timestamptz)
returns jsonb language sql immutable set search_path='' as $$ select private.lagercup_view(p_state,p_revision,p_updated_at,null); $$;
create or replace function private.lagercup_admin_snapshot(p_slug text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare e private.lagercup_events%rowtype; history jsonb; draws jsonb;
begin
  perform private.lagercup_assert_admin();
  select * into e from private.lagercup_events where slug=p_slug;
  if not found then raise exception 'Edição não encontrada.' using errcode='P0002'; end if;
  select coalesce(jsonb_agg(to_jsonb(a) order by a.revision desc),'[]') into history
    from (select revision,actor,action,reason,created_at from private.lagercup_audit where slug=p_slug order by revision desc limit 50) a;
  select coalesce(jsonb_agg(d),'[]') into draws from jsonb_array_elements(coalesce(e.state->'substitutions','[]')) d where coalesce(e.state#>array['windows',((d->>'window')::integer-1)::text,'revealed_rounds'],'[]') @> jsonb_build_array((d->>'slot_index')::integer/2+1);
  return private.lagercup_view(e.state,e.revision,e.updated_at,null)||jsonb_build_object('captain_team_id',null,'audit',history,'draw_history',draws);
end $$;

-- Only recorded, exact drawn slots may repeat a previously used player. Ordinary selections never may.
create or replace function private.lagercup_validate_lineup(p_state jsonb,p_window integer,p_team text,p_pairs jsonb,p_complete boolean)
returns void language plpgsql immutable set search_path='' as $$
declare i integer; j integer; expected integer; pair jsonb; pid text; player jsonb; seen text[]:='{}'; cat text; drawn boolean; historical boolean;
begin
  if p_window is null or p_team is null or p_window not in (1,2,3) or p_team not in ('ressaca','cachaca') then raise exception 'Equipe ou janela inválida.' using errcode='22023'; end if;
  expected:=case when p_window=3 then 1 else 6 end;
  if jsonb_typeof(p_pairs) is distinct from 'array' or jsonb_array_length(p_pairs)<>expected then raise exception 'Quantidade de duplas inválida.' using errcode='22023'; end if;
  for i in 0..expected-1 loop
    pair:=p_pairs->i;
    if jsonb_typeof(pair) is distinct from 'array' or jsonb_array_length(pair)<>2 then raise exception 'Cada dupla precisa de dois espaços.' using errcode='22023'; end if;
    for j in 0..1 loop
      pid:=pair->>j;
      if pid is null then if p_complete then raise exception 'A escalação está incompleta.' using errcode='22023'; end if; continue; end if;
      select value into player from jsonb_array_elements(p_state->'players') where value->>'id'=pid;
      cat:=case when p_window=1 then case when i%2=0 then 'A' else 'B' end else case when j=0 then 'A' else 'B' end end;
      if player is null or player->>'team_id'<>p_team or player->>'category'<>cat then raise exception 'Selecione um atleta da equipe e categoria indicadas.' using errcode='22023'; end if;
      drawn:=exists(select 1 from jsonb_array_elements(coalesce(p_state->'substitutions','[]')) d
        where (d->>'window')::integer=p_window and d->>'team_id'=p_team and (d->>'slot_index')::integer=i and (d->>'side_index')::integer=j and d->>'in_player_id'=pid)
        and p_pairs#>>array[i::text,j::text]=p_state#>>array['windows',(p_window-1)::text,'lineups',p_team,i::text,j::text];
      historical:=p_window<=2 and coalesce(p_state#>'{windows}'->(p_window-1)->'revealed_rounds','[]') @> jsonb_build_array(i/2+1)
        and pair=p_state#>array['windows',(p_window-1)::text,'lineups',p_team,i::text];
      if coalesce((player->>'unavailable')::boolean,false) and not historical then raise exception 'Este atleta está indisponível.' using errcode='22023'; end if;
      if pid=any(seen) and not drawn then raise exception 'Um jogador não pode aparecer duas vezes na mesma janela sem sorteio auditado.' using errcode='22023'; end if;
      if pair->>0=pair->>1 then raise exception 'A dupla precisa de dois atletas diferentes.' using errcode='22023'; end if;
      seen:=array_append(seen,pid);
    end loop;
  end loop;
end $$;

create function private.lagercup_confirmed_pairs(p_state jsonb,p_window integer,p_team text)
returns jsonb language plpgsql immutable set search_path='' as $$
declare pairs jsonb:=p_state#>array['windows',(p_window-1)::text,'lineups',p_team]; i integer;
begin
  if p_window=3 then return pairs; end if;
  for i in 0..5 loop
    if not coalesce((p_state#>>array['windows',(p_window-1)::text,'submitted',p_team,i::text])::boolean,false) then pairs:=jsonb_set(pairs,array[i::text],'[null,null]'); end if;
  end loop;
  return pairs;
end $$;

create function private.lagercup_draw_pool(p_state jsonb,p_team text,p_category text,p_excluded jsonb,p_match integer)
returns jsonb language sql immutable set search_path='' as $$
  select coalesce(jsonb_agg(p->>'id' order by p->>'id'),'[]') from jsonb_array_elements(p_state->'players') p
  where p->>'team_id'=p_team and p->>'category'=p_category and not coalesce((p->>'unavailable')::boolean,false)
    and not coalesce(p_excluded,'[]') ? (p->>'id')
    and not exists(select 1 from jsonb_array_elements((p_state->'matches')||jsonb_build_array(p_state->'decider')) m
      where m->>'status' in ('live','scheduled') and (m->>'id')::integer is distinct from p_match
        and ((m#>'{players,ressaca}') ? (p->>'id') or (m#>'{players,cachaca}') ? (p->>'id')))
    and not exists(select 1 from jsonb_array_elements(p_state->'windows') with ordinality ws(w,wn)
      cross join lateral jsonb_array_elements(w#>array['lineups',p_team]) with ordinality slots(pair,ord)
      where case when wn=3 then coalesce((w#>>array['submitted',p_team])::boolean,false) and not coalesce((w->>'revealed')::boolean,false)
        else coalesce((w#>>array['submitted',p_team,(ord-1)::text])::boolean,false) and not coalesce(w->'revealed_rounds','[]') @> jsonb_build_array(((ord-1)/2+1)::integer) end
      and pair ? (p->>'id'));
$$;

create or replace function private.lagercup_seed_state()
returns jsonb language sql immutable set search_path='' as $$
  select private.lagercup_normalize_rounds(private.lagercup_seed_state_v1())||jsonb_build_object('lineup_mode','shared_sealed','substitutions','[]'::jsonb);
$$;

alter function private.lagercup_action(text,jsonb,bigint,text) rename to lagercup_action_captains_v2;
revoke all on function private.lagercup_action_captains_v2(text,jsonb,bigint,text) from public,anon,authenticated;
create function private.lagercup_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_slug text)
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
  s:=private.lagercup_recalculate(private.lagercup_normalize_rounds(e.state));
  win:=(p_payload->>'window')::integer;
  if p_action in ('submit_shared_round_lineup','reveal_round') then
    r:=(p_payload->>'round')::integer;
    if not private.lagercup_round_ready(s,win,r) then raise exception 'Conclua os jogos anteriores antes de escalar esta rodada.' using errcode='22023'; end if;
    w:=s->'windows'->(win-1);
    if coalesce(w->'revealed_rounds','[]') @> jsonb_build_array(r) then raise exception 'Esta rodada já foi revelada. As duplas não podem mudar por estratégia.' using errcode='22023'; end if;
    if p_action='reveal_round' then
      foreach team in array array['ressaca','cachaca'] loop
        perform private.lagercup_validate_lineup(s,win,team,private.lagercup_confirmed_pairs(s,win,team),false);
        for c in 0..1 loop
          idx:=(r-1)*2+c;
          if not coalesce((w#>>array['submitted',team,idx::text])::boolean,false) then raise exception 'As duas equipes precisam confirmar suas duas duplas antes de revelar.' using errcode='22023'; end if;
        end loop;
      end loop;
      for c in 0..1 loop
        idx:=(win-1)*6+(r-1)*2+c; m:=s->'matches'->idx;
        m:=m||jsonb_build_object('status','scheduled','court',c+1,'players',jsonb_build_object(
          'ressaca',w#>'{lineups,ressaca}'->((r-1)*2+c),'cachaca',w#>'{lineups,cachaca}'->((r-1)*2+c)));
        s:=jsonb_set(s,array['matches',idx::text],m);
      end loop;
      w:=w||jsonb_build_object('revealed',true,'revealed_at',ts,'revealed_rounds',coalesce(w->'revealed_rounds','[]')||jsonb_build_array(r));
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
    if m->>'status' not in ('scheduled','live') or not coalesce(s#>array['windows',(win-1)::text,'revealed_rounds'],'[]') @> jsonb_build_array(idx/2+1) then raise exception 'O sorteio exige um confronto revelado e ainda não encerrado.' using errcode='22023'; end if;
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
    values(p_slug,rev,auth.uid(),p_action,case when p_action='draw_substitute' then reason else null end,e.state,s,ts);
  insert into public.lagercup_public_snapshots(slug,snapshot,updated_at) values(p_slug,private.lagercup_project(s,rev,ts),ts)
    on conflict(slug) do update set snapshot=excluded.snapshot,updated_at=excluded.updated_at;
  return private.lagercup_admin_snapshot(p_slug);
end $$;
revoke all on function private.lagercup_action(text,jsonb,bigint,text) from public,anon,authenticated;
grant execute on function private.lagercup_action(text,jsonb,bigint,text) to authenticated;
create or replace function public.lagercup_admin_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_slug text default 'lagercup-2026')
returns jsonb language sql security invoker set search_path='' as $$ select private.lagercup_action(p_action,p_payload,p_expected_revision,p_slug); $$;
revoke all on function private.lagercup_used_players(jsonb,integer,text),private.lagercup_shortage(jsonb,integer,text),
  private.lagercup_draw_visible(jsonb,jsonb),private.lagercup_view(jsonb,bigint,timestamptz,text),
  private.lagercup_confirmed_pairs(jsonb,integer,text),private.lagercup_draw_pool(jsonb,text,text,jsonb,integer)
  from public,anon,authenticated;

-- Preserve the actual participants when a replacement joins a live game.
create or replace function private.lagercup_action_v1(p_action text,p_payload jsonb,p_expected_revision bigint,p_slug text)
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
      where x->>'started_at' is not null and (coalesce(x#>'{participated_players,ressaca}',x#>'{players,ressaca}') ? pid or coalesce(x#>'{participated_players,cachaca}',x#>'{players,cachaca}') ? pid)) into used;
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
        m:=m||jsonb_build_object('starting_players',coalesce(m->'starting_players',m->'players'),'participated_players',jsonb_build_object(
          'ressaca',(select jsonb_agg(distinct participant) from jsonb_array_elements_text(coalesce(m#>'{participated_players,ressaca}','[]')||(m#>'{players,ressaca}')) x(participant)),
          'cachaca',(select jsonb_agg(distinct participant) from jsonb_array_elements_text(coalesce(m#>'{participated_players,cachaca}','[]')||(m#>'{players,cachaca}')) x(participant))));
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

-- Existing drafts remain in private history/state; shared reads never return them.
do $$
declare e private.lagercup_events%rowtype; s jsonb; ts timestamptz:=clock_timestamp();
begin
  for e in select * from private.lagercup_events for update loop
    s:=e.state||jsonb_build_object('lineup_mode','shared_sealed','substitutions',coalesce(e.state->'substitutions','[]'));
    update private.lagercup_events set state=s,revision=e.revision+1,updated_at=ts where slug=e.slug;
    insert into private.lagercup_audit(slug,revision,actor,action,reason,before_state,after_state,created_at)
      values(e.slug,e.revision+1,null,'shared_sealed_lineups','Escalação compartilhada selada e substituições por sorteio, preservando jogos e histórico.',e.state,s,ts);
    insert into public.lagercup_public_snapshots(slug,snapshot,updated_at) values(e.slug,private.lagercup_project(s,e.revision+1,ts),ts)
      on conflict(slug) do update set snapshot=excluded.snapshot,updated_at=excluded.updated_at;
  end loop;
end $$;
