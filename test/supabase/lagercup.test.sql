begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
-- Synthetic, transaction-scoped edition. No app members, payments or messages are changed.
do $$
#variable_conflict use_variable
declare
  staff uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); uid uuid; email text;
  slug text:='qa-lager-'||gen_random_uuid(); s jsonb; pub jsonb; pairings jsonb; bad jsonb; first_pairs jsonb;
  denied boolean; team text; prefix text; i integer; round_no integer; j integer; rev bigint; audit_count integer;
begin
  foreach uid in array array[staff,outsider] loop
    email:='qa-lager-'||uid||'@tests.invalid';
    insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
      values(uid,email,'{"provider":"email","providers":["email"]}','{"full_name":"QA Lager Cup"}');
    insert into public.profiles(id,email,full_name,role,permissions,active)
      values(uid,email,'QA Lager Cup',case when uid=staff then 'admin' else 'bar' end,'[]',true)
      on conflict(id) do update set role=excluded.role,permissions=excluded.permissions,active=true;
    insert into public.protected_access_accounts(email,full_name,role,permissions,active)
      values(email,'QA Lager Cup',case when uid=staff then 'admin' else 'bar' end,'[]',true);
  end loop;
  insert into private.lagercup_events(slug,state) values(slug,jsonb_set(private.lagercup_recalculate(private.lagercup_seed_state()),'{event,slug}',to_jsonb(slug)));
  insert into public.lagercup_public_snapshots(slug,snapshot)
    select e.slug,private.lagercup_project(e.state,e.revision,e.updated_at) from private.lagercup_events e where e.slug=slug;
  insert into private.lagercup_organizer_secrets(slug,pin_hash) values(slug,extensions.crypt('synthetic-pin',extensions.gen_salt('bf')));
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  if not public.lagercup_verify_organizer_pin('synthetic-pin',slug) then raise exception 'Correct organizer PIN rejected'; end if;
  if public.lagercup_verify_organizer_pin('wrong',slug) or public.lagercup_verify_organizer_pin(null,slug) then raise exception 'Wrong organizer PIN accepted'; end if;
  if has_table_privilege('authenticated','private.lagercup_organizer_secrets','SELECT') then raise exception 'PIN hashes exposed'; end if;
  s:=public.lagercup_admin_state(slug); pub:=public.lagercup_public_state(slug);
  if jsonb_array_length(s->'players')<>24 or jsonb_array_length(s->'matches')<>12 or s#>'{summary,totals}'<>'{"ressaca":0,"cachaca":0}'::jsonb then raise exception 'Initial composition/score invalid'; end if;
  if (select count(distinct value->>'id') from jsonb_array_elements(s->'players'))<>24 then raise exception 'Duplicate player identifiers'; end if;
  if exists(select 1 from jsonb_array_elements(s->'players') group by value->>'team_id',value->>'category' having count(*)<>6) then raise exception 'Team categories not six each'; end if;
  if s#>>'{players,0,name}'<>'Evandro' or s#>>'{players,5,name}'<>'Douglas Zortéa' or s#>>'{players,12,name}'<>'Leandro' or s#>>'{players,23,name}'<>'Enio' then raise exception 'Real roster seed differs'; end if;
  if s#>>'{event,start_date}'<>'2026-12-05' or s#>>'{event,end_date}'<>'2026-12-05' or s#>>'{players,16,name}'<>'Nitz' or s#>>'{players,20,name}'<>'PP' then raise exception 'Revised date or categories not seeded'; end if;
  if pub ? 'audit' or pub#>'{windows,0}' ? 'lineups' or pub#>'{windows,1}' ? 'lineups' then raise exception 'Initial public response contains private fields'; end if;
  denied:=false;
  begin perform public.lagercup_admin_action('save_event','{"name":"stale"}',0,slug); exception when serialization_failure then denied:=true; end;
  if not denied then raise exception 'Stale revision overwrote changes'; end if;
  foreach team in array array['edition','tiebreak_target'] loop
    denied:=false;
    begin perform public.lagercup_admin_action('save_event',jsonb_build_object(team,null),(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
    if not denied then raise exception 'Null event rule accepted: %',team; end if;
  end loop;
  s:=public.lagercup_admin_action('save_player','{"player_id":"r-b-6","name":"QA Substituto","replace":true}',(s->>'revision')::bigint,slug);
  if s#>>'{players,11,name}'<>'QA Substituto' or (s->>'revision')::bigint<>2 then raise exception 'Action returned stale state or substitution failed'; end if;
  denied:=false;
  begin perform public.lagercup_admin_action('reveal_window','{"window":1}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'Incomplete lineups revealed'; end if;
  denied:=false;
  begin perform public.lagercup_admin_action('reveal_window','{"window":2}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'Second window opened early'; end if;
  denied:=false; begin perform public.lagercup_admin_action('reveal_round','{"round":1}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'First round opened before first window finished'; end if;
  denied:=false; begin perform public.lagercup_admin_action('save_round_lineup','{"round":1,"team_id":"ressaca","pairs":[[null,null],[null,null]]}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'First round chosen before first window finished'; end if;

  foreach team in array array['ressaca','cachaca'] loop
    prefix:=case team when 'ressaca' then 'r' else 'c' end;
    pairings:=jsonb_build_array(jsonb_build_array(prefix||'-a-1',prefix||'-a-2'),jsonb_build_array(prefix||'-a-3',prefix||'-a-4'),jsonb_build_array(prefix||'-a-5',prefix||'-a-6'),
      jsonb_build_array(prefix||'-b-1',prefix||'-b-2'),jsonb_build_array(prefix||'-b-3',prefix||'-b-4'),jsonb_build_array(prefix||'-b-5',prefix||'-b-6'));
    if team='ressaca' then
      first_pairs:=pairings;
      foreach bad in array array[jsonb_set(pairings,'{0,1}','"r-a-1"'),jsonb_set(pairings,'{0,0}','"r-b-1"'),jsonb_set(pairings,'{0,0}','"c-a-1"')] loop
        denied:=false;
        begin perform public.lagercup_admin_action('save_lineup',jsonb_build_object('window',1,'team_id',team,'pairs',bad),(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
        if not denied then raise exception 'Invalid roster/category/duplicate accepted'; end if;
      end loop;
    end if;
    s:=public.lagercup_admin_action('save_lineup',jsonb_build_object('window',1,'team_id',team,'pairs',pairings),(s->>'revision')::bigint,slug);
    pub:=public.lagercup_public_state(slug);
    if pub#>'{windows,0}' ? 'lineups' or pub#>'{matches,0,players,ressaca}'<>'[]'::jsonb or pub#>'{matches,0,players,cachaca}'<>'[]'::jsonb then raise exception 'Draft leaked to public response'; end if;
  end loop;
  -- Even an authenticated user spoofing user_metadata cannot read or mutate drafts.
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated','user_metadata',jsonb_build_object('role','admin'))::text,true);
  denied:=false;
  begin perform public.lagercup_verify_organizer_pin('synthetic-pin',slug); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Non-admin PIN verification accepted'; end if;
  denied:=false; begin perform public.lagercup_admin_state(slug); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Metadata spoof read drafts'; end if;
  denied:=false; begin perform public.lagercup_admin_action('save_event','{"name":"spoof"}',(s->>'revision')::bigint,slug); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Non-admin wrote tournament'; end if;
  denied:=false; begin perform 1 from private.lagercup_events; exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Private state directly readable'; end if;
  denied:=false; begin update public.lagercup_public_snapshots set snapshot='{}'; exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Public projection writable'; end if;
  perform set_config('role','anon',true);
  pub:=public.lagercup_public_state(slug);
  if pub#>'{windows,0}' ? 'lineups' then raise exception 'Anonymous draft leakage'; end if;
  denied:=false; begin perform public.lagercup_admin_state(slug); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Anonymous admin access'; end if;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);

  rev:=(s->>'revision')::bigint;
  s:=public.lagercup_admin_action('reveal_window','{"window":1}',rev,slug);
  pub:=public.lagercup_public_state(slug);
  if pub#>'{windows,0,lineups,ressaca}' is null or pub#>'{windows,0,lineups,cachaca}' is null or pub#>>'{matches,0,status}'<>'scheduled' or pub#>>'{matches,1,players,ressaca,0}'<>'r-b-1' then raise exception 'Both teams did not reveal atomically/order incorrect'; end if;
  denied:=false;
  begin perform public.lagercup_admin_action('save_team','{"team_id":"ressaca","name":"stale"}',rev,slug); exception when serialization_failure then denied:=true; end;
  if not denied then raise exception 'Concurrent edit revision not enforced'; end if;
  s:=public.lagercup_admin_action('start_match','{"match_id":1}',(s->>'revision')::bigint,slug);
  denied:=false; begin perform public.lagercup_admin_action('start_match','{"match_id":3}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'Two games on same court'; end if;
  s:=public.lagercup_admin_action('start_match','{"match_id":2}',(s->>'revision')::bigint,slug);
  denied:=false; begin perform public.lagercup_admin_action('schedule_match','{"match_id":2,"court":1}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'Moving live match created court conflict'; end if;
  denied:=false; begin perform public.lagercup_admin_action('save_event','{"no_ad":false}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'Rules changed after play'; end if;
  denied:=false; begin perform public.lagercup_admin_action('save_player','{"player_id":"r-a-1","name":"Other","replace":true,"reason":"test"}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'Participant replaced after playing'; end if;
  s:=public.lagercup_admin_action('save_player','{"player_id":"r-a-1","name":"Evandro Corrigido","reason":"Correção ortográfica"}',(s->>'revision')::bigint,slug);
  if s#>>'{matches,0,names_snapshot,ressaca,0}'<>'Evandro' then raise exception 'Name correction rewrote historical match'; end if;
  denied:=false;
  begin perform public.lagercup_admin_action('save_lineup',jsonb_build_object('window',1,'team_id','ressaca','pairs',first_pairs,'reason','after playing'),(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'Already played lineup edited'; end if;
  s:=public.lagercup_admin_action('save_score','{"match_id":1,"score":{"ressaca":7,"cachaca":7},"tiebreak":{"ressaca":4,"cachaca":3}}',(s->>'revision')::bigint,slug);
  if s#>'{summary,totals}'<>'{"ressaca":0,"cachaca":0}'::jsonb then raise exception 'Live score counted toward team points'; end if;
  denied:=false; begin perform public.lagercup_admin_action('finish_match','{"match_id":1,"score":{"ressaca":7,"cachaca":8},"tiebreak":{"ressaca":0,"cachaca":2}}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'Invalid 8-7 tie-break accepted'; end if;
  s:=public.lagercup_admin_action('finish_match','{"match_id":1,"score":{"ressaca":7,"cachaca":8},"tiebreak":{"ressaca":7,"cachaca":9}}',(s->>'revision')::bigint,slug);
  for i in 2..6 loop
    if i<>2 then s:=public.lagercup_admin_action('start_match',jsonb_build_object('match_id',i),(s->>'revision')::bigint,slug); end if;
    s:=public.lagercup_admin_action('finish_match',jsonb_build_object('match_id',i,'score',jsonb_build_object('ressaca',0,'cachaca',8)),(s->>'revision')::bigint,slug);
  end loop;
  if s#>'{summary,totals}'<>'{"ressaca":0,"cachaca":6}'::jsonb or s#>>'{summary,phase}'<>'interval' then raise exception 'First window tally incorrect'; end if;
  -- The old full-window path cannot bypass round selection/reveal.
  denied:=false; begin perform public.lagercup_admin_action('save_lineup','{"window":2,"team_id":"ressaca","pairs":[]}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'Legacy save accepted window two'; end if;
  denied:=false; begin perform public.lagercup_admin_action('reveal_window','{"window":2}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'Legacy reveal accepted window two'; end if;
  for round_no in 1..3 loop
    denied:=false; begin perform public.lagercup_admin_action('reveal_round',jsonb_build_object('round',round_no),(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
    if not denied then raise exception 'Incomplete round revealed'; end if;
    foreach team in array array['ressaca','cachaca'] loop
      prefix:=case team when 'ressaca' then 'r' else 'c' end; pairings:='[]';
      for j in ((round_no-1)*2+1)..((round_no-1)*2+2) loop pairings:=pairings||jsonb_build_array(jsonb_build_array(prefix||'-a-'||j,prefix||'-b-'||j)); end loop;
      if round_no=2 and team='ressaca' then
        bad:=jsonb_set(pairings,'{0,0}','"r-a-1"');
        denied:=false; begin perform public.lagercup_admin_action('save_round_lineup',jsonb_build_object('round',round_no,'team_id',team,'pairs',bad),(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
        if not denied then raise exception 'Player reused from prior round'; end if;
      end if;
      s:=public.lagercup_admin_action('save_round_lineup',jsonb_build_object('round',round_no,'team_id',team,'pairs',pairings),(s->>'revision')::bigint,slug);
      pub:=public.lagercup_public_state(slug);
      if pub#>array['matches',(6+(round_no-1)*2)::text,'players',team]<>'[]'::jsonb then raise exception 'Current round draft leaked in matches'; end if;
      if round_no=1 then
        if pub#>'{windows,1}' ? 'lineups' then raise exception 'Initial round draft leaked in window'; end if;
      elsif pub#>array['windows','1','lineups',team,((round_no-1)*2)::text]<>'[null,null]'::jsonb then
        raise exception 'Future round draft leaked after earlier reveal';
      end if;
      if team='ressaca' then
        denied:=false; begin perform public.lagercup_admin_action('reveal_round',jsonb_build_object('round',round_no),(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
        if not denied then raise exception 'Only one captain was enough to reveal'; end if;
      end if;
    end loop;
    s:=public.lagercup_admin_action('reveal_round',jsonb_build_object('round',round_no),(s->>'revision')::bigint,slug);
    pub:=public.lagercup_public_state(slug);
    if not (pub#>'{windows,1,revealed_rounds}') @> jsonb_build_array(round_no)
      or pub#>array['matches',(6+(round_no-1)*2)::text,'players','ressaca']='[]'::jsonb
      or pub#>array['matches',(6+(round_no-1)*2)::text,'players','cachaca']='[]'::jsonb then raise exception 'Round reveal not atomic'; end if;
    denied:=false; begin perform public.lagercup_admin_action('save_round_lineup',jsonb_build_object('round',round_no,'team_id','cachaca','pairs',pairings,'reason','strategy'),(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
    if not denied then raise exception 'Revealed strategy changed'; end if;
    for i in (7+(round_no-1)*2)..(8+(round_no-1)*2) loop
      denied:=false; begin perform public.lagercup_admin_action('schedule_match',jsonb_build_object('match_id',i,'court',case when i%2=1 then 2 else 1 end),(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
      if not denied then raise exception 'Round court pairings changed'; end if;
      s:=public.lagercup_admin_action('start_match',jsonb_build_object('match_id',i),(s->>'revision')::bigint,slug);
      s:=public.lagercup_admin_action('finish_match',jsonb_build_object('match_id',i,'score',jsonb_build_object('ressaca',case when i<=10 then 8 else 0 end,'cachaca',case when i<=10 then 0 else 8 end)),(s->>'revision')::bigint,slug);
      if i%2=1 and round_no<3 then
        denied:=false; begin perform public.lagercup_admin_action('save_round_lineup',jsonb_build_object('round',round_no+1,'team_id','ressaca','pairs','[[null,null],[null,null]]'::jsonb),(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
        if not denied then raise exception 'Next round advanced before both matches ended'; end if;
        denied:=false; begin perform public.lagercup_admin_action('start_match',jsonb_build_object('match_id',i+2),(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
        if not denied then raise exception 'Unrevealed future match started'; end if;
      end if;
      if i=7 and (s#>>'{summary,totals,ressaca}')::integer<>3 then raise exception 'Second window does not award three points'; end if;
      if i<12 and (s#>>'{decider,enabled}')::boolean then raise exception 'Decider activated before all games completed'; end if;
    end loop;
  end loop;
  if s#>'{summary,totals}'<>'{"ressaca":12,"cachaca":12}'::jsonb or s#>>'{summary,phase}'<>'decider' or not (s#>>'{decider,enabled}')::boolean then raise exception 'Required 12-12 scenario failed'; end if;
  foreach team in array array['ressaca','cachaca'] loop
    prefix:=case team when 'ressaca' then 'r' else 'c' end;
    s:=public.lagercup_admin_action('save_lineup',jsonb_build_object('window',3,'team_id',team,'pairs',jsonb_build_array(jsonb_build_array(prefix||'-a-1',prefix||'-b-1'))),(s->>'revision')::bigint,slug);
    if public.lagercup_public_state(slug)#>'{windows,2}' ? 'lineups' then raise exception 'Decider draft leaked'; end if;
  end loop;
  s:=public.lagercup_admin_action('reveal_window','{"window":3}',(s->>'revision')::bigint,slug);
  s:=public.lagercup_admin_action('start_match','{"match_id":13}',(s->>'revision')::bigint,slug);
  denied:=false; begin perform public.lagercup_admin_action('finish_match','{"match_id":13,"score":{"ressaca":10,"cachaca":9}}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'Decider accepted one-point lead'; end if;
  s:=public.lagercup_admin_action('finish_match','{"match_id":13,"score":{"ressaca":12,"cachaca":10}}',(s->>'revision')::bigint,slug);
  if s#>>'{summary,champion}'<>'ressaca' or s#>'{summary,totals}'<>'{"ressaca":12,"cachaca":12}'::jsonb or s#>>'{summary,phase}'<>'finished' then raise exception 'Decider championship/regular total wrong'; end if;
  s:=public.lagercup_admin_action('finish_match','{"match_id":12,"score":{"ressaca":8,"cachaca":0},"reason":"Resultado conferido na súmula"}',(s->>'revision')::bigint,slug);
  if s#>'{summary,totals}'<>'{"ressaca":15,"cachaca":9}'::jsonb or s#>>'{summary,champion}'<>'ressaca' or (s#>>'{decider,enabled}')::boolean or s#>>'{decider,status}'<>'awaiting_lineup' then raise exception 'Correction did not invalidate prior decider'; end if;
  s:=public.lagercup_admin_action('finish_match','{"match_id":12,"score":{"ressaca":8,"cachaca":0},"reason":"Reconfirmação"}',(s->>'revision')::bigint,slug);
  if s#>'{summary,totals}'<>'{"ressaca":15,"cachaca":9}'::jsonb then raise exception 'Repeated confirmation duplicated points'; end if;
  s:=public.lagercup_admin_action('reopen_match','{"match_id":12,"reason":"Revisão da súmula"}',(s->>'revision')::bigint,slug);
  if s#>'{summary,totals}'<>'{"ressaca":12,"cachaca":9}'::jsonb or s#>>'{summary,champion}' is not null or s#>>'{summary,completed}'<>'11' then raise exception 'Reopening retained invalid championship/points'; end if;
  -- A title is secured above 13, without blocking the remaining regular fixtures.
  s:=public.lagercup_admin_action('finish_match','{"match_id":11,"score":{"ressaca":8,"cachaca":0},"reason":"Conferência final"}',(s->>'revision')::bigint,slug);
  if s#>>'{summary,champion}'<>'ressaca' or s#>>'{summary,totals,ressaca}'<>'15' or s#>>'{summary,completed}'<>'11' then raise exception 'Early championship above thirteen not recognized'; end if;
  s:=public.lagercup_admin_action('start_match','{"match_id":12}',(s->>'revision')::bigint,slug);
  s:=public.lagercup_admin_action('finish_match','{"match_id":12,"score":{"ressaca":0,"cachaca":8}}',(s->>'revision')::bigint,slug);
  if s#>>'{summary,completed}'<>'12' then raise exception 'Remaining match blocked after title secured'; end if;
  -- Reopening an earlier fixture must not put its players in two live matches.
  s:=public.lagercup_admin_action('reopen_match','{"match_id":7,"reason":"Verificação de conflito"}',(s->>'revision')::bigint,slug);
  s:=public.lagercup_admin_action('reopen_match','{"match_id":11,"reason":"Verificar bloqueio de rodada posterior"}',(s->>'revision')::bigint,slug);
  denied:=false; begin perform public.lagercup_admin_action('start_match','{"match_id":11}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'Later round started while earlier game was reopened'; end if;
  if s#>>'{matches,10,status}'<>'scheduled' or s#>>'{windows,1,revealed_rounds,2}'<>'3' then raise exception 'Reopening reset revealed round/history'; end if;
  s:=public.lagercup_admin_action('start_match','{"match_id":7}',(s->>'revision')::bigint,slug);
  s:=public.lagercup_admin_action('reopen_match','{"match_id":1,"reason":"Verificação de conflito"}',(s->>'revision')::bigint,slug);
  s:=public.lagercup_admin_action('schedule_match','{"match_id":1,"court":2}',(s->>'revision')::bigint,slug);
  denied:=false; begin perform public.lagercup_admin_action('start_match','{"match_id":1}',(s->>'revision')::bigint,slug); exception when invalid_parameter_value then denied:=true; end;
  if not denied then raise exception 'One participant in two simultaneous games'; end if;
  if (public.lagercup_admin_state(slug)->>'revision')::bigint<>(s->>'revision')::bigint or public.lagercup_public_state(slug)->>'revision'<>s->>'revision' then raise exception 'Persisted snapshots disagree'; end if;

  perform set_config('role','postgres',true);
  select count(*) into audit_count from private.lagercup_audit a where a.slug=slug;
  if audit_count<>(s->>'revision')::integer-1 then raise exception 'Audit missing accepted actions'; end if;
  if not exists(select 1 from private.lagercup_audit a where a.slug=slug and a.action='finish_match' and a.before_state#>>'{decider,status}'='finished' and a.after_state#>>'{decider,status}'='awaiting_lineup') then raise exception 'Invalidated decider history lost'; end if;
  denied:=false; begin update private.lagercup_audit a set reason='rewrite' where a.slug=slug; exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Audit history is mutable'; end if;
  rev:=(s->>'revision')::bigint;
  insert into private.lagercup_events(slug,state) values(slug,private.lagercup_seed_state()) on conflict do nothing;
  if (select e.revision from private.lagercup_events e where e.slug=slug)<>rev or (select e.state#>>'{players,0,name}' from private.lagercup_events e where e.slug=slug)<>'Evandro Corrigido' then raise exception 'Seed reset saved data'; end if;
  if has_function_privilege('anon','public.lagercup_admin_action(text,jsonb,bigint,text)','EXECUTE') or has_table_privilege('authenticated','private.lagercup_audit','UPDATE') then raise exception 'Mutation privilege exposure'; end if;
end;
$$;
select pass('Lager Cup: drafts privados, permissões, revisões, elencos, duas quadras, rodadas às cegas, 12-12, desempate e auditoria');
select * from finish();
rollback;
