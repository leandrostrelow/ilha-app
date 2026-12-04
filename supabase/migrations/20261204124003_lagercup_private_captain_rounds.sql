-- Captains are provisioned separately by a trusted operator. No user ids or secrets in source.
create table private.lagercup_captains (
  slug text not null references private.lagercup_events(slug),
  user_id uuid not null references auth.users(id),
  team_id text not null check (team_id in ('ressaca','cachaca')),
  primary key(slug,user_id), unique(slug,team_id)
);
create index lagercup_captains_user_id on private.lagercup_captains(user_id);
alter table private.lagercup_captains enable row level security;
revoke all on private.lagercup_captains from public,anon,authenticated;

-- Convert historical slot order once, without discarding drafts, revealed fixtures or scores.
create function private.lagercup_normalize_rounds(p_state jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare s jsonb:=p_state; w jsonb; pairs jsonb; flags jsonb; rr jsonb; team text; win integer; r integer; c integer; idx integer;
begin
  if s->>'lineup_protocol'='2' then return s; end if;
  for win in 1..3 loop
    w:=s->'windows'->(win-1); rr:='[]';
    if win<=2 then
      for r in 1..3 loop
        idx:=(win-1)*6+(r-1)*2;
        if s#>>array['matches',idx::text,'status']<>'awaiting_lineup'
          and s#>>array['matches',(idx+1)::text,'status']<>'awaiting_lineup' then rr:=rr||jsonb_build_array(r); end if;
      end loop;
      foreach team in array array['ressaca','cachaca'] loop
        pairs:=w#>array['lineups',team];
        if win=1 then pairs:=jsonb_build_array(pairs->0,pairs->3,pairs->1,pairs->4,pairs->2,pairs->5); end if;
        w:=jsonb_set(w,array['lineups',team],pairs);
        flags:='[]';
        for c in 0..5 loop flags:=flags||jsonb_build_array(rr @> jsonb_build_array(c/2+1)); end loop;
        w:=w||jsonb_build_object('submitted',coalesce(w->'submitted','{}')||jsonb_build_object(team,flags));
      end loop;
      w:=w||jsonb_build_object('revealed_rounds',rr);
    else
      w:=w||jsonb_build_object('submitted',jsonb_build_object('ressaca',coalesce((w->>'revealed')::boolean,false),'cachaca',coalesce((w->>'revealed')::boolean,false)));
    end if;
    s:=jsonb_set(s,array['windows',(win-1)::text],w);
  end loop;
  return s||jsonb_build_object('lineup_protocol',2);
end $$;
revoke all on function private.lagercup_normalize_rounds(jsonb) from public,anon,authenticated;
alter function private.lagercup_seed_state() rename to lagercup_seed_state_v1;
revoke all on function private.lagercup_seed_state_v1() from public,anon,authenticated;
create function private.lagercup_seed_state()
returns jsonb language sql immutable set search_path='' as $$
  select private.lagercup_normalize_rounds(private.lagercup_seed_state_v1());
$$;
revoke all on function private.lagercup_seed_state() from public,anon,authenticated;

create or replace function private.lagercup_validate_lineup(p_state jsonb,p_window integer,p_team text,p_pairs jsonb,p_complete boolean)
returns void language plpgsql immutable set search_path='' as $$
declare i integer; j integer; expected integer; pair jsonb; pid text; player jsonb; seen text[]:='{}'; cat text;
begin
  if p_window is null or p_team is null or p_window not in (1,2,3) or p_team not in ('ressaca','cachaca') then raise exception 'Equipe ou janela inválida.' using errcode='22023'; end if;
  expected:=case when p_window=3 then 1 else 6 end;
  if jsonb_typeof(p_pairs) is distinct from 'array' or jsonb_array_length(p_pairs)<>expected then raise exception 'Quantidade de duplas inválida.' using errcode='22023'; end if;
  for i in 0..expected-1 loop
    pair:=p_pairs->i;
    if jsonb_typeof(pair) is distinct from 'array' or jsonb_array_length(pair)<>2 then raise exception 'Cada dupla precisa de dois espaços.' using errcode='22023'; end if;
    for j in 0..1 loop
      pid:=pair->>j;
      if pid is null then
        if p_complete then raise exception 'A escalação está incompleta.' using errcode='22023'; end if;
        continue;
      end if;
      select value into player from jsonb_array_elements(p_state->'players') where value->>'id'=pid;
      cat:=case when p_window=1 then case when i%2=0 then 'A' else 'B' end else case when j=0 then 'A' else 'B' end end;
      if player is null or player->>'team_id'<>p_team or player->>'category'<>cat then raise exception 'Selecione um atleta da equipe e categoria indicadas.' using errcode='22023'; end if;
      if pid=any(seen) then raise exception 'Um jogador não pode aparecer duas vezes na mesma janela.' using errcode='22023'; end if;
      seen:=array_append(seen,pid);
    end loop;
  end loop;
end $$;

create function private.lagercup_round_ready(p_state jsonb,p_window integer,p_round integer)
returns boolean language plpgsql immutable set search_path='' as $$
declare start_no integer;
begin
  if p_window is null or p_window not in (1,2) or p_round is null or p_round not between 1 and 3 then return false; end if;
  start_no:=(p_window-1)*6+(p_round-1)*2+1;
  return (select count(*)=start_no-1 and coalesce(bool_and(x->>'status'='finished'),true)
    from jsonb_array_elements(p_state->'matches') x where (x->>'number')::integer<start_no);
end $$;
revoke all on function private.lagercup_round_ready(jsonb,integer,integer) from public,anon,authenticated;

create function private.lagercup_view(p_state jsonb,p_revision bigint,p_updated_at timestamptz,p_team text)
returns jsonb language plpgsql immutable set search_path='' as $$
declare s jsonb:=private.lagercup_recalculate(private.lagercup_normalize_rounds(p_state)); w jsonb; wins jsonb:='[]'; rounds jsonb;
  pairs jsonb; flags jsonb; firsts jsonb; sub jsonb; team text; first_team text; win integer; r integer; c integer; idx integer;
  revealed boolean; eligible boolean; ready boolean;
begin
  for win in 1..3 loop
    w:=s->'windows'->(win-1); rounds:='[]';
    if win<=2 then
      for r in 1..3 loop
        revealed:=coalesce(w->'revealed_rounds','[]') @> jsonb_build_array(r);
        eligible:=private.lagercup_round_ready(s,win,r); ready:=true; firsts:='[]'; sub:='{}';
        for c in 0..1 loop
          first_team:=case when r=1 then null else s#>>array['matches',((win-1)*6+(r-2)*2+c)::text,'winner'] end;
          firsts:=firsts||jsonb_build_array(first_team);
        end loop;
        foreach team in array array['ressaca','cachaca'] loop
          pairs:=w#>array['lineups',team]; flags:='[]';
          for c in 0..1 loop
            idx:=(r-1)*2+c;
            flags:=flags||jsonb_build_array(coalesce((w#>>array['submitted',team,idx::text])::boolean,false));
            ready:=ready and coalesce((w#>>array['submitted',team,idx::text])::boolean,false);
            -- Only the announced winner is visible before later-round reveal; responses remain sealed.
            if not revealed and team is distinct from p_team and not (r>1 and firsts->>c=team and coalesce((w#>>array['submitted',team,idx::text])::boolean,false)) then
              pairs:=jsonb_set(pairs,array[idx::text],'[null,null]');
            end if;
          end loop;
          w:=jsonb_set(w,array['lineups',team],pairs);
          sub:=sub||jsonb_build_object(team,flags);
        end loop;
        rounds:=rounds||jsonb_build_array(jsonb_build_object('number',r,'blind',r=1,'eligible',eligible,'revealed',revealed,
          'can_reveal',eligible and ready and not revealed,'submitted',sub,'first_teams',firsts));
      end loop;
      w:=w||jsonb_build_object('rounds',rounds);
    else
      foreach team in array array['ressaca','cachaca'] loop
        if not coalesce((w->>'revealed')::boolean,false) and team is distinct from p_team then
          w:=jsonb_set(w,array['lineups',team],'[[null,null]]');
        end if;
      end loop;
    end if;
    wins:=wins||jsonb_build_array(w);
  end loop;
  return jsonb_set(s,'{windows}',wins)||jsonb_build_object('revision',p_revision,'updated_at',p_updated_at);
end $$;
revoke all on function private.lagercup_view(jsonb,bigint,timestamptz,text) from public,anon,authenticated;
create or replace function private.lagercup_project(p_state jsonb,p_revision bigint,p_updated_at timestamptz)
returns jsonb language sql immutable set search_path='' as $$
  select private.lagercup_view(p_state,p_revision,p_updated_at,null);
$$;
create or replace function private.lagercup_admin_snapshot(p_slug text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare e private.lagercup_events%rowtype; history jsonb; team text;
begin
  perform private.lagercup_assert_admin();
  select * into e from private.lagercup_events where slug=p_slug;
  if not found then raise exception 'Edição não encontrada.' using errcode='P0002'; end if;
  select team_id into team from private.lagercup_captains where slug=p_slug and user_id=auth.uid();
  select coalesce(jsonb_agg(to_jsonb(a) order by a.revision desc),'[]') into history
    from (select revision,actor,action,reason,created_at from private.lagercup_audit where slug=p_slug order by revision desc limit 50) a;
  return private.lagercup_view(e.state,e.revision,e.updated_at,team)||jsonb_build_object('captain_team_id',team,'audit',history);
end $$;

-- Keep established event/scoring validation behind an unexposed, ungranted internal entry point.
alter function private.lagercup_action(text,jsonb,bigint,text) rename to lagercup_action_v1;
revoke all on function private.lagercup_action_v1(text,jsonb,bigint,text) from public,anon,authenticated;
create function private.lagercup_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_slug text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e private.lagercup_events%rowtype; s jsonb; w jsonb; v jsonb; pairs jsonb; flags jsonb; m jsonb; own text; team text;
  win integer; r integer; c integer; idx integer; first_c integer; last_c integer; first_team text; mid integer; target integer;
  submitted boolean; ts timestamptz:=clock_timestamp(); rev bigint;
begin
  perform private.lagercup_assert_admin();
  if p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'Dados da operação inválidos.' using errcode='22023'; end if;
  select * into e from private.lagercup_events where slug=p_slug for update;
  if not found then raise exception 'Edição não encontrada.' using errcode='P0002'; end if;
  if p_expected_revision is null or p_expected_revision<>e.revision then raise exception 'Outra pessoa atualizou o torneio. Atualize a tela e confira os dados antes de salvar.' using errcode='40001'; end if;
  s:=private.lagercup_recalculate(private.lagercup_normalize_rounds(e.state));
  select team_id into own from private.lagercup_captains where slug=p_slug and user_id=auth.uid();
  win:=(p_payload->>'window')::integer;
  if p_action in ('save_round_lineup','submit_round_lineup','reveal_round') then
    r:=(p_payload->>'round')::integer;
    if not private.lagercup_round_ready(s,win,r) then raise exception 'Conclua os jogos anteriores antes de escalar esta rodada.' using errcode='22023'; end if;
    w:=s->'windows'->(win-1);
    if coalesce(w->'revealed_rounds','[]') @> jsonb_build_array(r) then raise exception 'Esta rodada já foi revelada. As duplas não podem mudar por estratégia.' using errcode='22023'; end if;
    if p_action='reveal_round' then
      foreach team in array array['ressaca','cachaca'] loop
        perform private.lagercup_validate_lineup(s,win,team,w#>array['lineups',team],false);
        for c in 0..1 loop
          idx:=(r-1)*2+c;
          if not coalesce((w#>>array['submitted',team,idx::text])::boolean,false) then raise exception 'As duas equipes precisam confirmar suas duas duplas antes de revelar.' using errcode='22023'; end if;
        end loop;
      end loop;
      for c in 0..1 loop
        idx:=(win-1)*6+(r-1)*2+c;
        m:=s->'matches'->idx;
        m:=m||jsonb_build_object('status','scheduled','court',c+1,'players',jsonb_build_object(
          'ressaca',w#>'{lineups,ressaca}'->((r-1)*2+c),'cachaca',w#>'{lineups,cachaca}'->((r-1)*2+c)));
        s:=jsonb_set(s,array['matches',idx::text],m);
      end loop;
      w:=w||jsonb_build_object('revealed',true,'revealed_at',ts,'revealed_rounds',coalesce(w->'revealed_rounds','[]')||jsonb_build_array(r));
    else
      team:=p_payload->>'team_id'; pairs:=p_payload->'pairs';
      if own is null or team is distinct from own then raise exception 'Somente o capitão desta equipe pode enviar sua escalação.' using errcode='42501'; end if;
      if jsonb_typeof(pairs) is distinct from 'array' or jsonb_array_length(pairs)<>2 then raise exception 'Informe duas duplas, uma por quadra.' using errcode='22023'; end if;
      if r=1 then
        if p_payload->>'court' is not null then raise exception 'Na primeira rodada, confirme as duas duplas juntas.' using errcode='22023'; end if;
        first_c:=0; last_c:=1;
      else
        c:=(p_payload->>'court')::integer;
        if c is null or c not in (1,2) then raise exception 'Escolha a quadra para indicar sua dupla.' using errcode='22023'; end if;
        first_c:=c-1; last_c:=c-1;
      end if;
      v:=w#>array['lineups',team]; flags:=w#>array['submitted',team];
      for c in first_c..last_c loop
        idx:=(r-1)*2+c;
        if coalesce((flags->>idx)::boolean,false) then raise exception 'Dupla já confirmada. Não é permitido trocar por estratégia.' using errcode='22023'; end if;
        if r>1 then
          first_team:=s#>>array['matches',((win-1)*6+(r-2)*2+c)::text,'winner'];
          if first_team is null then raise exception 'Confirme o vencedor anterior desta quadra.' using errcode='22023'; end if;
          if team<>first_team and not coalesce((w#>>array['submitted',first_team,idx::text])::boolean,false) then raise exception 'A vencedora da rodada anterior nesta quadra deve indicar primeiro.' using errcode='22023'; end if;
        end if;
        v:=jsonb_set(v,array[idx::text],pairs->c);
        if p_action='submit_round_lineup' then
          if jsonb_typeof(pairs->c) is distinct from 'array' or jsonb_array_length(pairs->c)<>2 or pairs#>>array[c::text,'0'] is null or pairs#>>array[c::text,'1'] is null then raise exception 'Complete a dupla antes de confirmar.' using errcode='22023'; end if;
          flags:=jsonb_set(flags,array[idx::text],'true');
        end if;
      end loop;
      perform private.lagercup_validate_lineup(s,win,team,v,false);
      w:=jsonb_set(w,array['lineups',team],v); w:=jsonb_set(w,array['submitted',team],flags);
    end if;
    s:=jsonb_set(s,array['windows',(win-1)::text],w);
  elsif p_action in ('save_lineup','submit_lineup','reveal_window') then
    if win is distinct from 3 then raise exception 'As duas janelas são organizadas por rodada. Atualize a página.' using errcode='22023'; end if;
    if not (s#>>'{summary,decider_required}')::boolean then raise exception 'O desempate só abre após os 12 jogos terminarem em 12 a 12.' using errcode='22023'; end if;
    w:=s->'windows'->2;
    if (w->>'revealed')::boolean then raise exception 'O desempate já foi revelado.' using errcode='22023'; end if;
    if p_action='reveal_window' then
      if not coalesce((w#>>'{submitted,ressaca}')::boolean,false) or not coalesce((w#>>'{submitted,cachaca}')::boolean,false) then raise exception 'As duas equipes precisam confirmar antes de revelar.' using errcode='22023'; end if;
      s:=private.lagercup_publish_lineup(s,3); w:=w||jsonb_build_object('revealed',true,'revealed_at',ts);
    else
      team:=p_payload->>'team_id'; pairs:=p_payload->'pairs';
      if own is null or team is distinct from own then raise exception 'Somente o capitão desta equipe pode enviar sua escalação.' using errcode='42501'; end if;
      if coalesce((w#>>array['submitted',team])::boolean,false) then raise exception 'Dupla já confirmada.' using errcode='22023'; end if;
      perform private.lagercup_validate_lineup(s,3,team,pairs,p_action='submit_lineup');
      w:=jsonb_set(w,array['lineups',team],pairs);
      if p_action='submit_lineup' then w:=jsonb_set(w,array['submitted',team],'true'); end if;
    end if;
    s:=jsonb_set(s,'{windows,2}',w);
  else
    -- Historical match dependencies cannot be invalidated after the next teams made a strategic choice.
    if p_action in ('schedule_match','start_match','save_score','finish_match','reopen_match') then
      mid:=(p_payload->>'match_id')::integer;
      if mid is null or mid not between 1 and 13 then raise exception 'Jogo inválido.' using errcode='22023'; end if;
      if mid<=12 then
        win:=(mid-1)/6+1; r:=((mid-1)%6)/2+1; c:=(mid-1)%2;
        w:=s->'windows'->(win-1);
        if p_action='schedule_match' and (p_payload->>'court')::integer is distinct from c+1 then raise exception 'Mantenha a quadra do confronto para preservar a ordem das escalações.' using errcode='22023'; end if;
        if p_action<>'schedule_match' and not coalesce(w->'revealed_rounds','[]') @> jsonb_build_array(r) then raise exception 'Revele esta rodada antes de iniciar ou pontuar seus jogos.' using errcode='22023'; end if;
        if p_action='start_match' and not private.lagercup_round_ready(s,win,r) then raise exception 'Encerre os jogos anteriores antes de iniciar esta rodada.' using errcode='22023'; end if;
        if p_action in ('finish_match','reopen_match') and s#>>array['matches',(mid-1)::text,'status']='finished' then
          -- Block changed result/reopen once later selections have been submitted (also across windows/decider).
          submitted:=false;
          for target in (mid+1)..12 loop
            if (target-1)/2>(mid-1)/2 then
              foreach team in array array['ressaca','cachaca'] loop
                submitted:=submitted or coalesce((s#>>array['windows',((target-1)/6)::text,'submitted',team,((target-1)%6)::text])::boolean,false);
              end loop;
            end if;
          end loop;
          submitted:=submitted or coalesce((s#>>'{windows,2,submitted,ressaca}')::boolean,false) or coalesce((s#>>'{windows,2,submitted,cachaca}')::boolean,false);
          if submitted then raise exception 'Já existem escalações confirmadas posteriores. O resultado anterior não pode ser alterado.' using errcode='22023'; end if;
        end if;
      end if;
    end if;
    return private.lagercup_action_v1(p_action,p_payload,p_expected_revision,p_slug);
  end if;
  s:=private.lagercup_recalculate(s); rev:=e.revision+1;
  update private.lagercup_events set state=s,revision=rev,updated_at=ts where slug=p_slug;
  insert into private.lagercup_audit(slug,revision,actor,action,reason,before_state,after_state,created_at)
    values(p_slug,rev,auth.uid(),p_action,null,e.state,s,ts);
  insert into public.lagercup_public_snapshots(slug,snapshot,updated_at) values(p_slug,private.lagercup_project(s,rev,ts),ts)
    on conflict(slug) do update set snapshot=excluded.snapshot,updated_at=excluded.updated_at;
  return private.lagercup_admin_snapshot(p_slug);
end $$;
revoke all on function private.lagercup_action(text,jsonb,bigint,text) from public,anon,authenticated;
grant execute on function private.lagercup_action(text,jsonb,bigint,text) to authenticated;
create or replace function public.lagercup_admin_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_slug text default 'lagercup-2026')
returns jsonb language sql security invoker set search_path='' as $$
  select private.lagercup_action(p_action,p_payload,p_expected_revision,p_slug);
$$;

-- Upgrade only the representation, preserving every historical score, name and selection.
do $$
declare e private.lagercup_events%rowtype; s jsonb; ts timestamptz:=clock_timestamp();
begin
  for e in select * from private.lagercup_events for update loop
    s:=private.lagercup_normalize_rounds(e.state);
    if s is distinct from e.state then
      update private.lagercup_events set state=s,revision=e.revision+1,updated_at=ts where slug=e.slug;
      insert into private.lagercup_audit(slug,revision,actor,action,reason,before_state,after_state,created_at)
        values(e.slug,e.revision+1,null,'captain_round_protocol','Escalações isoladas por capitão e rodada, sem redefinir resultados.',e.state,s,ts);
      e.revision:=e.revision+1; e.updated_at:=ts;
    end if;
    insert into public.lagercup_public_snapshots(slug,snapshot,updated_at) values(e.slug,private.lagercup_project(s,e.revision,e.updated_at),e.updated_at)
      on conflict(slug) do update set snapshot=excluded.snapshot,updated_at=excluded.updated_at;
  end loop;
end $$;
