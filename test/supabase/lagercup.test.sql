begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
-- Only synthetic, transaction-scoped accounts and event. Exercise real role grants and RPCs.
create function pg_temp.lager_denied(action text,payload jsonb,rev bigint,slug text,expected text)
returns boolean language plpgsql as $$
begin
  perform public.lagercup_admin_action(action,payload,rev,slug);
  return false;
exception when others then
  if sqlstate<>expected then raise exception 'Unexpected SQLSTATE for %: % (%); expected %',action,sqlstate,sqlerrm,expected; end if;
  return true;
end $$;
do $$
#variable_conflict use_variable
declare
  r_user uuid:=gen_random_uuid(); c_user uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); uid uuid; email text;
  slug text:='qa-lager-'||gen_random_uuid(); second_slug text:='qa-lager-terminal-'||gen_random_uuid(); s jsonb; pub jsonb; other jsonb; pairs jsonb; bad jsonb; before_state jsonb;
  denied boolean; team text; first_team text; prefix text; win integer; round_no integer; court integer; i integer; j integer; mid integer; rev bigint; audit_count integer;
begin
  foreach uid in array array[r_user,c_user,staff,outsider] loop
    email:='qa-lager-'||uid||'@tests.invalid';
    insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
      values(uid,email,'{"provider":"email","providers":["email"]}','{"full_name":"QA Lager Cup"}');
    insert into public.profiles(id,email,full_name,role,permissions,active)
      values(uid,email,'QA Lager Cup',case when uid=outsider then 'bar' else 'admin' end,'[]',true)
      on conflict(id) do update set role=excluded.role,permissions=excluded.permissions,active=true;
    insert into public.protected_access_accounts(email,full_name,role,permissions,active)
      values(email,'QA Lager Cup',case when uid=outsider then 'bar' else 'admin' end,'[]',true);
  end loop;
  insert into private.lagercup_events(slug,state) values(slug,jsonb_set(private.lagercup_recalculate(private.lagercup_seed_state()),'{event,slug}',to_jsonb(slug)));
  insert into private.lagercup_captains values(slug,r_user,'ressaca'),(slug,c_user,'cachaca');
  insert into public.lagercup_public_snapshots(slug,snapshot)
    select e.slug,private.lagercup_project(e.state,e.revision,e.updated_at) from private.lagercup_events e where e.slug=slug;
  insert into private.lagercup_organizer_secrets(slug,pin_hash) values(slug,extensions.crypt('synthetic-pin',extensions.gen_salt('bf')));
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  if not public.lagercup_verify_organizer_pin('synthetic-pin',slug) then raise exception 'Correct organizer PIN rejected'; end if;
  if public.lagercup_verify_organizer_pin('wrong',slug) or public.lagercup_verify_organizer_pin(null,slug) then raise exception 'Wrong organizer PIN accepted'; end if;
  if has_table_privilege('authenticated','private.lagercup_organizer_secrets','SELECT') or has_table_privilege('authenticated','private.lagercup_captains','SELECT') then raise exception 'Private security tables exposed'; end if;
  if has_function_privilege('authenticated','private.lagercup_action_v1(text,jsonb,bigint,text)','EXECUTE') then raise exception 'Legacy RPC remains callable'; end if;
  s:=public.lagercup_admin_state(slug); pub:=public.lagercup_public_state(slug);
  if s->>'captain_team_id' is not null then raise exception 'Unassigned admin gained captain'; end if;
  if jsonb_array_length(s->'players')<>24 or jsonb_array_length(s->'matches')<>12 or s#>'{summary,totals}'<>'{"ressaca":0,"cachaca":0}'::jsonb then raise exception 'Initial composition/score invalid'; end if;
  if (select count(distinct value->>'id') from jsonb_array_elements(s->'players'))<>24 then raise exception 'Duplicate player identifiers'; end if;
  if exists(select 1 from jsonb_array_elements(s->'players') group by value->>'team_id',value->>'category' having count(*)<>6) then raise exception 'Team categories not six each'; end if;
  if s#>>'{event,start_date}'<>'2026-12-05' or s#>>'{players,16,name}'<>'Nitz' or s#>>'{players,20,name}'<>'PP' then raise exception 'Revised date or categories not seeded'; end if;
  if pub ? 'audit' or pub ? 'captain_team_id' then raise exception 'Public response contains private fields'; end if;
  if not pg_temp.lager_denied('save_event','{"name":"stale"}',0,slug,'40001') then raise exception 'Stale revision overwrote changes'; end if;
  if not pg_temp.lager_denied('save_lineup','{"window":1,"team_id":"ressaca","pairs":[]}',1,slug,'22023') then raise exception 'Legacy full window path accepted'; end if;
  if not pg_temp.lager_denied('reveal_window','{"window":1}',1,slug,'22023') then raise exception 'Legacy full window reveal accepted'; end if;
  if not pg_temp.lager_denied('save_round_lineup','{"window":1,"round":1,"team_id":"ressaca","pairs":[[null,null],[null,null]]}',1,slug,'42501') then raise exception 'Unassigned admin edited a lineup'; end if;
  if not pg_temp.lager_denied('reveal_round','{"window":2,"round":1}',1,slug,'22023') then raise exception 'Window 2 opened early'; end if;

  -- Even an authenticated user spoofing user_metadata cannot gain organizer/captain access.
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated','user_metadata',jsonb_build_object('role','admin','team_id','ressaca'))::text,true);
  denied:=false; begin perform public.lagercup_admin_state(slug); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Metadata spoof read drafts'; end if;
  if not pg_temp.lager_denied('save_event','{"name":"spoof"}',1,slug,'42501') then raise exception 'Non-admin wrote tournament'; end if;
  denied:=false; begin perform 1 from private.lagercup_events; exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Private state directly readable'; end if;
  denied:=false; begin update public.lagercup_public_snapshots set snapshot='{}'; exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Public projection writable'; end if;
  perform set_config('role','anon',true);
  denied:=false; begin perform public.lagercup_admin_state(slug); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Anonymous admin access'; end if;
  perform set_config('role','authenticated',true);

  for win in 1..2 loop
    for round_no in 1..3 loop
      perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
      s:=public.lagercup_admin_state(slug); rev:=(s->>'revision')::bigint;
      if not pg_temp.lager_denied('reveal_round',jsonb_build_object('window',win,'round',round_no),rev,slug,'22023') then raise exception 'Empty round revealed'; end if;
      if s#>>array['windows',(win-1)::text,'rounds',(round_no-1)::text,'eligible']<>'true' then raise exception 'Round eligibility incorrect'; end if;
      if round_no=1 then
        -- Both captains save drafts. Neither saving nor one captain submitting enables reveal.
        foreach team in array array['ressaca','cachaca'] loop
          uid:=case team when 'ressaca' then r_user else c_user end; prefix:=case team when 'ressaca' then 'r' else 'c' end;
          perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
          pairs:=case when win=1 then jsonb_build_array(jsonb_build_array(prefix||'-a-1',prefix||'-a-2'),jsonb_build_array(prefix||'-b-1',prefix||'-b-2'))
            else jsonb_build_array(jsonb_build_array(prefix||'-a-1',prefix||'-b-1'),jsonb_build_array(prefix||'-a-2',prefix||'-b-2')) end;
          if not pg_temp.lager_denied('save_round_lineup',jsonb_build_object('window',win,'round',1,'team_id',case team when 'ressaca' then 'cachaca' else 'ressaca' end,'pairs',pairs),rev,slug,'42501') then raise exception 'Captain impersonated other team'; end if;
          bad:=jsonb_set(pairs,'{0,1}',pairs#>'{0,0}');
          if not pg_temp.lager_denied('submit_round_lineup',jsonb_build_object('window',win,'round',1,'team_id',team,'pairs',bad),rev,slug,'22023') then raise exception 'Invalid duplicate/category accepted'; end if;
          s:=public.lagercup_admin_action('save_round_lineup',jsonb_build_object('window',win,'round',1,'team_id',team,'pairs',pairs),rev,slug); rev:=(s->>'revision')::bigint;
          if s->>'captain_team_id'<>team or s#>array['windows',(win-1)::text,'lineups',team,'0']<>pairs->0 then raise exception 'Captain cannot read own draft'; end if;
          -- Read via all three other views and unrelated mutation response: no hidden IDs.
          perform set_config('request.jwt.claims',jsonb_build_object('sub',case team when 'ressaca' then c_user else r_user end,'role','authenticated')::text,true);
          other:=public.lagercup_admin_state(slug);
          if other#>array['windows',(win-1)::text,'lineups',team,'0']<>'[null,null]'::jsonb then raise exception 'Opponent admin snapshot leaked draft'; end if;
          other:=public.lagercup_admin_action('save_event','{"location":"QA Synthetic Court"}',rev,slug); rev:=(other->>'revision')::bigint;
          if other#>array['windows',(win-1)::text,'lineups',team,'0']<>'[null,null]'::jsonb then raise exception 'Unrelated action leaked opponent draft'; end if;
          if exists(select 1 from jsonb_array_elements(other->'audit') x where x ? 'before_state' or x ? 'after_state') then raise exception 'Raw audit states exposed'; end if;
          perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
          other:=public.lagercup_admin_state(slug); pub:=public.lagercup_public_state(slug);
          if other#>array['windows',(win-1)::text,'lineups',team,'0']<>'[null,null]'::jsonb or pub#>array['windows',(win-1)::text,'lineups',team,'0']<>'[null,null]'::jsonb then raise exception 'Organizer/public leaked draft'; end if;
          if not pg_temp.lager_denied('reveal_round',jsonb_build_object('window',win,'round',1),rev,slug,'22023') then raise exception 'Draft mistaken for submitted lineup'; end if;
          perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
          s:=public.lagercup_admin_action('submit_round_lineup',jsonb_build_object('window',win,'round',1,'team_id',team,'pairs',pairs),rev,slug); rev:=(s->>'revision')::bigint;
          if not pg_temp.lager_denied('save_round_lineup',jsonb_build_object('window',win,'round',1,'team_id',team,'pairs',pairs),rev,slug,'22023') then raise exception 'Submitted opening round changed'; end if;
          pub:=public.lagercup_public_state(slug);
          if pub#>array['windows',(win-1)::text,'lineups',team,'0']<>'[null,null]'::jsonb or pub#>array['matches',((win-1)*6)::text,'players',team]<>'[]'::jsonb then raise exception 'Submitted blind round leaked before reveal'; end if;
          if team='ressaca' and not pg_temp.lager_denied('reveal_round',jsonb_build_object('window',win,'round',1),rev,slug,'22023') then raise exception 'One submitted captain enabled reveal'; end if;
        end loop;
      else
        for court in 1..2 loop
          first_team:=s#>>array['matches',((win-1)*6+(round_no-2)*2+court-1)::text,'winner'];
          if s#>>array['windows',(win-1)::text,'rounds',(round_no-1)::text,'first_teams',(court-1)::text]<>first_team then raise exception 'First team per court incorrect'; end if;
          -- Losing captain cannot even save a tactical response before the winner announces.
          team:=case first_team when 'ressaca' then 'cachaca' else 'ressaca' end;
          perform set_config('request.jwt.claims',jsonb_build_object('sub',case team when 'ressaca' then r_user else c_user end,'role','authenticated')::text,true);
          if not pg_temp.lager_denied('save_round_lineup',jsonb_build_object('window',win,'round',round_no,'court',court,'team_id',team,'pairs','[[null,null],[null,null]]'::jsonb),rev,slug,'22023') then raise exception 'Loser selected before winning team'; end if;
          foreach team in array array[first_team,case first_team when 'ressaca' then 'cachaca' else 'ressaca' end] loop
            prefix:=case team when 'ressaca' then 'r' else 'c' end; uid:=case team when 'ressaca' then r_user else c_user end;
            perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
            i:=(round_no-1)*2+1;
            pairs:=case when win=1 then jsonb_build_array(jsonb_build_array(prefix||'-a-'||i,prefix||'-a-'||(i+1)),jsonb_build_array(prefix||'-b-'||i,prefix||'-b-'||(i+1)))
              else jsonb_build_array(jsonb_build_array(prefix||'-a-'||i,prefix||'-b-'||i),jsonb_build_array(prefix||'-a-'||(i+1),prefix||'-b-'||(i+1))) end;
            bad:=jsonb_set(pairs,array[(court-1)::text,'0'],to_jsonb(prefix||case when win=1 and court=2 then '-b-1' else '-a-1' end));
            if not pg_temp.lager_denied('submit_round_lineup',jsonb_build_object('window',win,'round',round_no,'court',court,'team_id',team,'pairs',bad),rev,slug,'22023') then raise exception 'Player repeated within window'; end if;
            s:=public.lagercup_admin_action('submit_round_lineup',jsonb_build_object('window',win,'round',round_no,'court',court,'team_id',team,'pairs',pairs),rev,slug); rev:=(s->>'revision')::bigint;
            pub:=public.lagercup_public_state(slug);
            if team=first_team then
              if pub#>array['windows',(win-1)::text,'lineups',team,((round_no-1)*2+court-1)::text]<>pairs->(court-1) then raise exception 'Winner announcement hidden from opponent'; end if;
            elsif pub#>array['windows',(win-1)::text,'lineups',team,((round_no-1)*2+court-1)::text]<>'[null,null]'::jsonb then raise exception 'Losing team response exposed before reveal'; end if;
            if not pg_temp.lager_denied('save_round_lineup',jsonb_build_object('window',win,'round',round_no,'court',court,'team_id',team,'pairs',pairs),rev,slug,'22023') then raise exception 'Announced pair could change'; end if;
            if not pg_temp.lager_denied('reopen_match',jsonb_build_object('match_id',(win-1)*6+(round_no-2)*2+court,'reason','QA correction'),rev,slug,'22023') then raise exception 'Earlier result reopened after strategy committed'; end if;
          end loop;
        end loop;
      end if;
      perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
      s:=public.lagercup_admin_state(slug);
      if s#>>array['windows',(win-1)::text,'rounds',(round_no-1)::text,'can_reveal']<>'true' then raise exception 'Both completed teams cannot reveal'; end if;
      s:=public.lagercup_admin_action('reveal_round',jsonb_build_object('window',win,'round',round_no),rev,slug); rev:=(s->>'revision')::bigint;
      if not pg_temp.lager_denied('save_event','{"name":"stale"}',rev-1,slug,'40001') then raise exception 'Concurrent request overwrote current state'; end if;
      pub:=public.lagercup_public_state(slug);
      if pub#>array['matches',((win-1)*6+(round_no-1)*2)::text,'players','ressaca']='[]'::jsonb
        or pub#>array['matches',((win-1)*6+(round_no-1)*2)::text,'players','cachaca']='[]'::jsonb then raise exception 'Reveal was not simultaneous'; end if;
      if round_no<3 and pub#>array['matches',((win-1)*6+round_no*2)::text,'players','ressaca']<>'[]'::jsonb then raise exception 'Future round exposed'; end if;
      for court in 1..2 loop
        mid:=(win-1)*6+(round_no-1)*2+court;
        if not pg_temp.lager_denied('schedule_match',jsonb_build_object('match_id',mid,'court',3-court),rev,slug,'22023') then raise exception 'Court strategy order could be swapped'; end if;
        s:=public.lagercup_admin_action('start_match',jsonb_build_object('match_id',mid),rev,slug); rev:=(s->>'revision')::bigint;
        if mid=1 then
          if not pg_temp.lager_denied('save_event','{"no_ad":false}',rev,slug,'22023') then raise exception 'Scoring rules changed after play'; end if;
          s:=public.lagercup_admin_action('save_player','{"player_id":"r-a-1","name":"Evandro Corrigido","reason":"QA correction"}',rev,slug); rev:=(s->>'revision')::bigint;
          if s#>>'{matches,0,names_snapshot,ressaca,0}'<>'Evandro' then raise exception 'Historical names rewritten'; end if;
          if not pg_temp.lager_denied('finish_match','{"match_id":1,"score":{"ressaca":8,"cachaca":7},"tiebreak":{"ressaca":7,"cachaca":6}}',rev,slug,'22023') then raise exception 'Invalid tiebreak score accepted'; end if;
          s:=public.lagercup_admin_action('save_score','{"match_id":1,"score":{"ressaca":7,"cachaca":7},"tiebreak":{"ressaca":4,"cachaca":3}}',rev,slug); rev:=(s->>'revision')::bigint;
          if s#>'{summary,totals}'<>'{"ressaca":0,"cachaca":0}'::jsonb then raise exception 'Live games counted as team points'; end if;
        end if;
        -- Each window splits three wins apiece, including a different winner on each first-round court.
        team:=case when mid%2=1 then 'cachaca' else 'ressaca' end;
        if mid=1 then
          s:=public.lagercup_admin_action('finish_match','{"match_id":1,"score":{"ressaca":7,"cachaca":8},"tiebreak":{"ressaca":7,"cachaca":9}}',rev,slug);
        else
          s:=public.lagercup_admin_action('finish_match',jsonb_build_object('match_id',mid,'score',jsonb_build_object('ressaca',case team when 'ressaca' then 8 else 0 end,'cachaca',case team when 'cachaca' then 8 else 0 end)),rev,slug);
        end if;
        rev:=(s->>'revision')::bigint;
        if court=1 and round_no<3 and not pg_temp.lager_denied('reveal_round',jsonb_build_object('window',win,'round',round_no+1),rev,slug,'22023') then raise exception 'Next round enabled before both previous games ended'; end if;
      end loop;
    end loop;
  end loop;
  if s#>'{summary,totals}'<>'{"ressaca":12,"cachaca":12}'::jsonb or s#>>'{summary,phase}'<>'decider' then raise exception '12-12 scenario/points incorrect'; end if;
  foreach team in array array['ressaca','cachaca'] loop
    uid:=case team when 'ressaca' then r_user else c_user end; prefix:=case team when 'ressaca' then 'r' else 'c' end;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
    pairs:=jsonb_build_array(jsonb_build_array(prefix||'-a-1',prefix||'-b-1'));
    s:=public.lagercup_admin_action('submit_lineup',jsonb_build_object('window',3,'team_id',team,'pairs',pairs),rev,slug); rev:=(s->>'revision')::bigint;
    pub:=public.lagercup_public_state(slug);
    if pub#>array['windows','2','lineups',team,'0']<>'[null,null]'::jsonb then raise exception 'Blind decider leaked'; end if;
    if team='ressaca' and not pg_temp.lager_denied('reveal_window','{"window":3}',rev,slug,'22023') then raise exception 'Decider revealed after single captain'; end if;
  end loop;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
  s:=public.lagercup_admin_action('reveal_window','{"window":3}',rev,slug); rev:=(s->>'revision')::bigint;
  s:=public.lagercup_admin_action('start_match','{"match_id":13}',rev,slug); rev:=(s->>'revision')::bigint;
  if not pg_temp.lager_denied('finish_match','{"match_id":13,"score":{"ressaca":10,"cachaca":9}}',rev,slug,'22023') then raise exception 'Invalid decisive score accepted'; end if;
  s:=public.lagercup_admin_action('finish_match','{"match_id":13,"score":{"ressaca":12,"cachaca":10}}',rev,slug); rev:=(s->>'revision')::bigint;
  if s#>>'{summary,champion}'<>'ressaca' or s#>'{summary,totals}'<>'{"ressaca":12,"cachaca":12}'::jsonb then raise exception 'Decider winner/regular scores incorrect'; end if;
  if public.lagercup_public_state(slug)->>'revision'<>s->>'revision' then raise exception 'Persisted projections disagree'; end if;
  perform set_config('role','postgres',true);
  select count(*) into audit_count from private.lagercup_audit a where a.slug=slug;
  if audit_count<>rev-1 then raise exception 'Audit missing accepted actions'; end if;
  denied:=false; begin update private.lagercup_audit a set reason='rewrite' where a.slug=slug; exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Audit mutable'; end if;
  select e.state into before_state from private.lagercup_events e where e.slug=slug;
  if private.lagercup_normalize_rounds(before_state)<>before_state then raise exception 'Normalization is not idempotent'; end if;
  -- Legacy upgrade keeps already published scores and remaps draft positions instead of clearing.
  before_state:=private.lagercup_seed_state_v1();
  before_state:=jsonb_set(before_state,'{windows,0,lineups,ressaca,3}','["r-b-1","r-b-2"]');
  before_state:=jsonb_set(before_state,'{matches,0,score}','{"ressaca":8,"cachaca":2}');
  other:=private.lagercup_normalize_rounds(before_state);
  if other#>'{matches,0,score}'<>before_state#>'{matches,0,score}' or other#>'{windows,0,lineups,ressaca,1}'<>'["r-b-1","r-b-2"]'::jsonb then raise exception 'Upgrade discarded historical data or draft'; end if;

  -- Separate synthetic terminal fixture exercises corrections/reopen/early title without undoing committed strategy.
  select e.state into before_state from private.lagercup_events e where e.slug=slug;
  before_state:=jsonb_set(before_state,'{event,slug}',to_jsonb(second_slug));
  before_state:=jsonb_set(before_state,'{matches,10,winner}','"ressaca"');
  before_state:=jsonb_set(before_state,'{matches,10,score}','{"ressaca":8,"cachaca":0}');
  before_state:=private.lagercup_recalculate(before_state);
  insert into private.lagercup_events(slug,state) values(second_slug,before_state);
  insert into public.lagercup_public_snapshots(slug,snapshot) values(second_slug,private.lagercup_project(before_state,1,now()));
  perform set_config('role','authenticated',true);
  s:=public.lagercup_admin_state(second_slug);
  if s#>>'{summary,champion}'<>'ressaca' or s#>>'{decider,status}'<>'awaiting_lineup' then raise exception 'Corrected regular total retained invalid decider'; end if;
  s:=public.lagercup_admin_action('finish_match','{"match_id":12,"score":{"ressaca":8,"cachaca":0},"reason":"QA reconfirm"}',1,second_slug);
  if s#>'{summary,totals}'<>'{"ressaca":15,"cachaca":9}'::jsonb then raise exception 'Same outcome double counted points'; end if;
  s:=public.lagercup_admin_action('reopen_match','{"match_id":12,"reason":"QA terminal correction"}',2,second_slug);
  if s#>>'{summary,completed}'<>'11' or s#>'{summary,totals}'<>'{"ressaca":12,"cachaca":9}'::jsonb then raise exception 'Reopen retained points'; end if;
  s:=public.lagercup_admin_action('finish_match','{"match_id":11,"score":{"ressaca":0,"cachaca":8},"reason":"QA result correction"}',3,second_slug);
  if s#>>'{summary,champion}' is not null then raise exception 'Correction retained invalid champion'; end if;
  s:=public.lagercup_admin_action('finish_match','{"match_id":11,"score":{"ressaca":8,"cachaca":0},"reason":"QA corrected back"}',4,second_slug);
  -- Give the remaining scheduled match's prior team 3 extra early points via another completed fixture (fixture only).
  perform set_config('role','postgres',true);
  select e.state into before_state from private.lagercup_events e where e.slug=second_slug;
  before_state:=jsonb_set(before_state,'{matches,6,winner}','"ressaca"');
  before_state:=jsonb_set(before_state,'{matches,6,score}','{"ressaca":8,"cachaca":0}');
  before_state:=private.lagercup_recalculate(before_state);
  update private.lagercup_events e set state=before_state where e.slug=second_slug;
  perform set_config('role','authenticated',true);
  s:=public.lagercup_admin_state(second_slug);
  if s#>>'{summary,champion}'<>'ressaca' or s#>>'{summary,totals,ressaca}'<>'15' or s#>>'{summary,completed}'<>'11' then raise exception 'Title above13 blocks/miscounts unfinished event'; end if;
  s:=public.lagercup_admin_action('start_match','{"match_id":12}',5,second_slug);
  s:=public.lagercup_admin_action('finish_match','{"match_id":12,"score":{"ressaca":0,"cachaca":8}}',6,second_slug);
  if s#>>'{summary,completed}'<>'12' then raise exception 'Remaining game blocked after title secured'; end if;
  perform set_config('role','postgres',true);
  if has_function_privilege('anon','public.lagercup_admin_action(text,jsonb,bigint,text)','EXECUTE') then raise exception 'Anonymous mutation exposure'; end if;
end $$;
select pass('Lager Cup: equipes isoladas no servidor, envio cego, revelação simultânea, vencedor por quadra, ambas janelas, pontuação e auditoria');
select * from finish();
rollback;
