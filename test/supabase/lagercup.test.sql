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
create function pg_temp.lager_reveal(s jsonb,win integer,round_no integer,slug text)
returns jsonb language plpgsql as $$
declare court integer;
begin
  if round_no=1 then return public.lagercup_admin_action('reveal_round',jsonb_build_object('window',win,'round',round_no),(s->>'revision')::bigint,slug); end if;
  -- Later replies already publish the court in the submission transaction.
  for court in 1..2 loop
    if s#>>array['windows',(win-1)::text,'rounds',(round_no-1)::text,'revealed_courts',(court-1)::text]<>'true' then raise exception 'Later response did not automatically publish'; end if;
  end loop;
  return s;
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
      on conflict(id) do update set email=excluded.email,full_name=excluded.full_name,role=excluded.role,permissions=excluded.permissions,active=excluded.active;
    insert into public.protected_access_accounts(email,full_name,role,permissions,active)
      values(email,'QA Lager Cup',case when uid=outsider then 'bar' else 'admin' end,'[]',true)
      on conflict on constraint protected_access_accounts_pkey do update set full_name=excluded.full_name,role=excluded.role,permissions=excluded.permissions,active=excluded.active;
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
  if s->>'captain_team_id' is not null or s->>'lineup_mode'<>'shared_sealed' then raise exception 'Shared sealed mode missing'; end if;
  if jsonb_array_length(s->'players')<>24 or jsonb_array_length(s->'matches')<>12 or s#>'{summary,totals}'<>'{"ressaca":0,"cachaca":0}'::jsonb then raise exception 'Initial composition/score invalid'; end if;
  if (select count(distinct value->>'id') from jsonb_array_elements(s->'players'))<>24 then raise exception 'Duplicate player identifiers'; end if;
  if exists(select 1 from jsonb_array_elements(s->'players') group by value->>'team_id',value->>'category' having count(*)<>6) then raise exception 'Team categories not six each'; end if;
  if s#>>'{event,start_date}'<>'2026-12-05' or s#>>'{players,16,name}'<>'Nitz' or s#>>'{players,20,name}'<>'PP' then raise exception 'Revised date or categories not seeded'; end if;
  if pub ? 'audit' or pub ? 'captain_team_id' then raise exception 'Public response contains private fields'; end if;
  if not pg_temp.lager_denied('save_event','{"name":"stale"}',0,slug,'40001') then raise exception 'Stale revision overwrote changes'; end if;
  if not pg_temp.lager_denied('save_lineup','{"window":1,"team_id":"ressaca","pairs":[]}',1,slug,'22023') then raise exception 'Legacy full window path accepted'; end if;
  if not pg_temp.lager_denied('reveal_window','{"window":1}',1,slug,'22023') then raise exception 'Legacy full window reveal accepted'; end if;
  if not pg_temp.lager_denied('save_round_lineup','{"window":1,"round":1,"team_id":"ressaca","pairs":[[null,null],[null,null]]}',1,slug,'22023') then raise exception 'Legacy draft action accepted'; end if;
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
        -- A single organizer submits both teams. Its own submitted choice is not returned either.
        foreach team in array array['ressaca','cachaca'] loop
          prefix:=case team when 'ressaca' then 'r' else 'c' end;
          perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
          pairs:=case when win=1 then jsonb_build_array(jsonb_build_array(prefix||'-a-1',prefix||'-a-2'),jsonb_build_array(prefix||'-b-1',prefix||'-b-2'))
            else jsonb_build_array(jsonb_build_array(prefix||'-a-1',prefix||'-b-1'),jsonb_build_array(prefix||'-a-2',prefix||'-b-2')) end;
          bad:=jsonb_set(pairs,'{0,1}',pairs#>'{0,0}');
          if not pg_temp.lager_denied('submit_shared_round_lineup',jsonb_build_object('window',win,'round',1,'team_id',team,'pairs',bad),rev,slug,'22023') then raise exception 'Invalid duplicate/category accepted'; end if;
          s:=public.lagercup_admin_action('submit_shared_round_lineup',jsonb_build_object('window',win,'round',1,'team_id',team,'pairs',pairs),rev,slug); rev:=(s->>'revision')::bigint;
          if s->>'captain_team_id' is not null or s#>array['windows',(win-1)::text,'lineups',team,'0']<>'[null,null]'::jsonb then raise exception 'Author can read sealed submission'; end if;
          other:=public.lagercup_admin_action('save_event','{"location":"QA Synthetic Court"}',rev,slug); rev:=(other->>'revision')::bigint;
          if other#>array['windows',(win-1)::text,'lineups',team,'0']<>'[null,null]'::jsonb then raise exception 'Unrelated action leaked sealed draft'; end if;
          if exists(select 1 from jsonb_array_elements(other->'audit') x where x ? 'before_state' or x ? 'after_state') then raise exception 'Raw audit states exposed'; end if;
          foreach uid in array array[r_user,c_user] loop
            perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
            other:=public.lagercup_admin_state(slug);
            if other#>array['windows',(win-1)::text,'lineups',team,'0']<>'[null,null]'::jsonb then raise exception 'Legacy captain route exposes sealed pair'; end if;
          end loop;
          perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
          if not pg_temp.lager_denied('submit_shared_round_lineup',jsonb_build_object('window',win,'round',1,'team_id',team,'pairs',pairs),rev,slug,'22023') then raise exception 'Submitted opening round changed'; end if;
          pub:=public.lagercup_public_state(slug);
          if pub#>array['windows',(win-1)::text,'lineups',team,'0']<>'[null,null]'::jsonb or pub#>array['matches',((win-1)*6)::text,'players',team]<>'[]'::jsonb then raise exception 'Submitted blind round leaked before reveal'; end if;
          if team='ressaca' and not pg_temp.lager_denied('reveal_round',jsonb_build_object('window',win,'round',1),rev,slug,'22023') then raise exception 'One team submission enabled reveal'; end if;
        end loop;
      else
        for court in 1..2 loop
          first_team:=s#>>array['matches',((win-1)*6+(round_no-2)*2+court-1)::text,'winner'];
          if s#>>array['windows',(win-1)::text,'rounds',(round_no-1)::text,'first_teams',(court-1)::text]<>first_team then raise exception 'First team per court incorrect'; end if;
          -- Losing captain cannot even save a tactical response before the winner announces.
          team:=case first_team when 'ressaca' then 'cachaca' else 'ressaca' end;
          perform set_config('request.jwt.claims',jsonb_build_object('sub',case team when 'ressaca' then r_user else c_user end,'role','authenticated')::text,true);
          if not pg_temp.lager_denied('submit_shared_round_lineup',jsonb_build_object('window',win,'round',round_no,'court',court,'team_id',team,'pairs','[[null,null],[null,null]]'::jsonb),rev,slug,'22023') then raise exception 'Loser selected before winning team'; end if;
          foreach team in array array[first_team,case first_team when 'ressaca' then 'cachaca' else 'ressaca' end] loop
            prefix:=case team when 'ressaca' then 'r' else 'c' end; uid:=staff;
            perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
            i:=(round_no-1)*2+1;
            pairs:=case when win=1 then jsonb_build_array(jsonb_build_array(prefix||'-a-'||i,prefix||'-a-'||(i+1)),jsonb_build_array(prefix||'-b-'||i,prefix||'-b-'||(i+1)))
              else jsonb_build_array(jsonb_build_array(prefix||'-a-'||i,prefix||'-b-'||i),jsonb_build_array(prefix||'-a-'||(i+1),prefix||'-b-'||(i+1))) end;
            bad:=jsonb_set(pairs,array[(court-1)::text,'0'],to_jsonb(prefix||case when win=1 and court=2 then '-b-1' else '-a-1' end));
            if not pg_temp.lager_denied('submit_shared_round_lineup',jsonb_build_object('window',win,'round',round_no,'court',court,'team_id',team,'pairs',bad),rev,slug,'22023') then raise exception 'Player repeated within window'; end if;
            s:=public.lagercup_admin_action('submit_shared_round_lineup',jsonb_build_object('window',win,'round',round_no,'court',court,'team_id',team,'pairs',pairs),rev,slug); rev:=(s->>'revision')::bigint;
            pub:=public.lagercup_public_state(slug);
            if team=first_team then
              if pub#>array['windows',(win-1)::text,'lineups',team,((round_no-1)*2+court-1)::text]<>pairs->(court-1) then raise exception 'Winner announcement hidden from opponent'; end if;
            elsif pub#>array['windows',(win-1)::text,'lineups',team,((round_no-1)*2+court-1)::text]<>pairs->(court-1) or pub#>>array['matches',((win-1)*6+(round_no-1)*2+court-1)::text,'status']<>'scheduled' then raise exception 'Later response did not publish pair and schedule match atomically'; end if;
            if not pg_temp.lager_denied('submit_shared_round_lineup',jsonb_build_object('window',win,'round',round_no,'court',court,'team_id',team,'pairs',pairs),rev,slug,'22023') then raise exception 'Announced pair could change'; end if;
            if not pg_temp.lager_denied('reopen_match',jsonb_build_object('match_id',(win-1)*6+(round_no-2)*2+court,'reason','QA correction'),rev,slug,'22023') then raise exception 'Earlier result reopened after strategy committed'; end if;
          end loop;
        end loop;
      end if;
      perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
      s:=public.lagercup_admin_state(slug);
      if round_no=1 and s#>>array['windows',(win-1)::text,'rounds','0','can_reveal']<>'true' then raise exception 'Both completed blind teams cannot reveal'; end if;
      if round_no>1 and s#>>array['windows',(win-1)::text,'rounds',(round_no-1)::text,'revealed']<>'true' then raise exception 'Later replies still require manual reveal'; end if;
      s:=pg_temp.lager_reveal(s,win,round_no,slug); rev:=(s->>'revision')::bigint;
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
    s:=public.lagercup_admin_action('submit_shared_lineup',jsonb_build_object('window',3,'team_id',team,'pairs',pairs),rev,slug); rev:=(s->>'revision')::bigint;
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
-- Additional end-to-end scenario: an injury consumes an unused player, creates a later shortage,
-- and the audited draw path still lets both windows finish without free-choice repeats.
create function pg_temp.lager_available(s jsonb,team text,win integer,cat text)
returns jsonb language sql security definer set search_path='' as $$
  select coalesce(jsonb_agg(p->>'id' order by p->>'id'),'[]') from jsonb_array_elements(s->'players') p
  where p->>'team_id'=team and p->>'category'=cat and not coalesce((p->>'unavailable')::boolean,false)
    and not private.lagercup_used_players((select e.state from private.lagercup_events e where e.slug=s#>>'{event,slug}'),win,team) ? (p->>'id');
$$;
do $$
#variable_conflict use_variable
declare
  staff uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); slug text:='qa-lager-draw-'||gen_random_uuid(); email text;
  s jsonb; pub jsonb; pairs jsonb; a jsonb; b jsonb; record jsonb; previous jsonb; pool jsonb; payload jsonb;
  rev bigint; win integer; r integer; court integer; j integer; mid integer; side integer; i integer;
  team text; first_team text; out_id text; in_id text; started text; denied boolean; audit_count integer;
begin
  email:='qa-lager-draw-'||staff||'@tests.invalid';
  insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data) values(staff,email,'{}','{}');
  insert into public.profiles(id,email,full_name,role,permissions,active) values(staff,email,'QA Shared Organizer','admin','[]',true)
    on conflict(id) do update set email=excluded.email,full_name=excluded.full_name,role=excluded.role,permissions=excluded.permissions,active=excluded.active;
  -- The real profile trigger can already provision the protected row when this fixture runs after an admin session.
  insert into public.protected_access_accounts(email,full_name,role,permissions,active) values(email,'QA Shared Organizer','admin','[]',true)
    on conflict on constraint protected_access_accounts_pkey do update set full_name=excluded.full_name,role=excluded.role,permissions=excluded.permissions,active=excluded.active;
  s:=private.lagercup_seed_state();
  -- A stale draft from the old workflow is preserved, but cannot reserve an unconfirmed player or leak.
  s:=jsonb_set(s,'{windows,0,lineups,ressaca,4}','["r-a-1",null]');
  insert into private.lagercup_events(slug,state) values(slug,jsonb_set(s,'{event,slug}',to_jsonb(slug)));
  insert into public.lagercup_public_snapshots(slug,snapshot) values(slug,private.lagercup_project(s,1,now()));
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  s:=public.lagercup_admin_state(slug); rev:=1;
  if s#>'{windows,0,lineups,ressaca,4}'<>'[null,null]'::jsonb then raise exception 'Old partial draft exposed'; end if;
  if not pg_temp.lager_denied('submit_shared_round_lineup','{"window":1,"round":1,"team_id":"ressaca","pairs":[["__draw__","r-a-2"],["r-b-1","r-b-2"]],"draw_reason":"strategy"}',rev,slug,'22023') then raise exception 'Unnecessary draw allowed'; end if;
  for win in 1..2 loop
    for r in 1..3 loop
      for court in 1..case when r=1 then 1 else 2 end loop
        first_team:=case when r=1 then 'ressaca' else s#>>array['matches',((win-1)*6+(r-2)*2+court-1)::text,'winner'] end;
        foreach team in array array[first_team,case first_team when 'ressaca' then 'cachaca' else 'ressaca' end] loop
          a:=pg_temp.lager_available(s,team,win,'A'); b:=pg_temp.lager_available(s,team,win,'B');
          if win=1 then
            pairs:=jsonb_build_array(jsonb_build_array(coalesce(a->>0,'__draw__'),coalesce(a->>1,'__draw__')),
              jsonb_build_array(coalesce(b->>0,'__draw__'),coalesce(b->>1,'__draw__')));
          else
            pairs:=jsonb_build_array(jsonb_build_array(coalesce(a->>0,'__draw__'),coalesce(b->>0,'__draw__')),
              jsonb_build_array(coalesce(a->>1,'__draw__'),coalesce(b->>1,'__draw__')));
            if r>1 then
              -- Only one court is submitted; select the next available A and B for that court.
              pairs:=jsonb_set(pairs,array[(court-1)::text],jsonb_build_array(coalesce(a->>0,'__draw__'),coalesce(b->>0,'__draw__')));
            end if;
          end if;
          if win=2 and r=1 and team='ressaca' then
            -- A justified shortage draw in the blind opening must not appear in any returned history.
            if s#>>'{windows,1,lineup_shortage,ressaca,A}'<>'1' then raise exception 'Withdrawal not carried into next window shortage'; end if;
            pairs:=jsonb_set(pairs,'{0,0}','"__draw__"');
          end if;
          payload:=jsonb_build_object('window',win,'round',r,'team_id',team,'pairs',pairs,'draw_reason','Atleta retirado; completar a rodada por sorteio');
          if r>1 then payload:=payload||jsonb_build_object('court',court); end if;
          begin
            s:=public.lagercup_admin_action('submit_shared_round_lineup',payload,rev,slug);
          exception when others then raise exception 'Draw fixture submit window%,round%,court%,team%: %',win,r,court,team,sqlerrm; end;
          rev:=(s->>'revision')::bigint;
          if win=2 and r=1 and team='ressaca' then
            if s#>'{windows,1,lineups,ressaca,0}'<>'[null,null]'::jsonb then raise exception 'Blind shortage draw visible to author'; end if;
            if exists(select 1 from jsonb_array_elements(s->'draw_history') d where d->>'window'='2') then raise exception 'Blind shortage draw leaked in admin audit'; end if;
            pub:=public.lagercup_public_state(slug);
            if exists(select 1 from jsonb_array_elements(pub->'substitutions') d where d->>'match_id'='7') then raise exception 'Blind shortage draw leaked in public history'; end if;
          end if;
          if win=1 and r=3 and court=1 and team='ressaca' then
            if not exists(select 1 from jsonb_array_elements(s->'substitutions') d where d->>'kind'='lineup_shortage') then raise exception 'Announced shortage draw not visible'; end if;
            if exists(select 1 from jsonb_array_elements(s->'draw_history') d where d->>'kind'='lineup_shortage') then raise exception 'Candidate pool exposed before full round reveal'; end if;
          end if;
          if not pg_temp.lager_denied('submit_shared_round_lineup',payload,rev,slug,'22023') then raise exception 'Draw or lineup rerolled after confirmation'; end if;
        end loop;
      end loop;
      s:=pg_temp.lager_reveal(s,win,r,slug); rev:=(s->>'revision')::bigint;
      for court in 1..2 loop
        mid:=(win-1)*6+(r-1)*2+court;
        s:=public.lagercup_admin_action('start_match',jsonb_build_object('match_id',mid),rev,slug); rev:=(s->>'revision')::bigint;
      end loop;
      if r=1 then
        mid:=(win-1)*6+1; team:=case when win=1 then 'ressaca' else 'cachaca' end;
        out_id:=s#>>array['matches',(mid-1)::text,'players',team,'0'];
        s:=public.lagercup_admin_action('save_score',jsonb_build_object('match_id',mid,'score','{"ressaca":7,"cachaca":7}'::jsonb,'tiebreak','{"ressaca":4,"cachaca":3}'::jsonb),rev,slug); rev:=(s->>'revision')::bigint;
        previous:=s->'matches'->(mid-1); started:=previous->>'started_at';
        if not pg_temp.lager_denied('draw_substitute',jsonb_build_object('match_id',mid,'player_id',out_id,'reason',''),rev,slug,'22023') then raise exception 'Draw without reason accepted'; end if;
        if not pg_temp.lager_denied('draw_substitute',jsonb_build_object('match_id',mid,'player_id',out_id,'reason','Lesão','in_player_id','r-a-6'),rev,slug,'22023') then raise exception 'User chose random outcome'; end if;
        s:=public.lagercup_admin_action('draw_substitute',jsonb_build_object('match_id',mid,'player_id',out_id,'reason','Lesão durante a partida'),rev,slug); rev:=(s->>'revision')::bigint;
        select d into record from jsonb_array_elements(s->'draw_history') d where d->>'kind'='injury' and (d->>'match_id')::integer=mid;
        in_id:=record->>'in_player_id'; pool:=record->'candidate_ids';
        if not pool ? in_id or pool ? out_id or pool ? (previous#>>array['players',team,'1']) then raise exception 'Draw selected out/partner or outside pool'; end if;
        if exists(select 1 from jsonb_array_elements_text(pool) x(id) join jsonb_array_elements(s->'players') p on p->>'id'=id
          where p->>'team_id'<>team or p->>'category'<>'A' or coalesce((p->>'unavailable')::boolean,false)) then raise exception 'Wrong team/category/unavailable in pool'; end if;
        if win=2 and pool ? (s#>>array['matches','7','players',team,'0']) then raise exception 'Other live court participant eligible for draw'; end if;
        if s#>array['matches',(mid-1)::text,'score']<>previous->'score' or s#>array['matches',(mid-1)::text,'tiebreak']<>previous->'tiebreak'
          or s#>>array['matches',(mid-1)::text,'started_at']<>started then raise exception 'Draw lost score/tiebreak/start time'; end if;
        if not (s#>array['matches',(mid-1)::text,'participated_players',team]) ? out_id or not (s#>array['matches',(mid-1)::text,'participated_players',team]) ? in_id then raise exception 'Original or substitute participation lost'; end if;
        if s#>>array['matches',(mid-1)::text,'starting_players',team,'0']<>out_id then raise exception 'Starting lineup rewritten'; end if;
        if not exists(select 1 from jsonb_array_elements(s->'players') p where p->>'id'=out_id and p->>'unavailable'='true') then raise exception 'Retired athlete not made unavailable'; end if;
        if not pg_temp.lager_denied('save_player',jsonb_build_object('player_id',out_id,'name','Replacement bypass','replace',true,'reason','QA'),rev,slug,'22023') then raise exception 'Retired identity replaced by legacy path'; end if;
        if not pg_temp.lager_denied('draw_substitute',jsonb_build_object('match_id',mid,'player_id',out_id,'reason','Repeat'),rev,slug,'22023') then raise exception 'Same injury rerolled'; end if;
        if not pg_temp.lager_denied('draw_substitute',jsonb_build_object('match_id',mid,'player_id',in_id,'reason','stale retry'),rev-1,slug,'40001') then raise exception 'Stale random request executed'; end if;
      end if;
      for court in 1..2 loop
        mid:=(win-1)*6+(r-1)*2+court;
        s:=public.lagercup_admin_action('finish_match',jsonb_build_object('match_id',mid,'score','{"ressaca":8,"cachaca":0}'::jsonb),rev,slug); rev:=(s->>'revision')::bigint;
      end loop;
    end loop;
  end loop;
  if s#>>'{summary,completed}'<>'12' then raise exception 'Injury/shortage prevented completion of twelve fixtures'; end if;
  if not pg_temp.lager_denied('draw_substitute',jsonb_build_object('match_id',12,'player_id',s#>>'{matches,11,players,ressaca,0}','reason','Too late'),rev,slug,'22023') then raise exception 'Finished match changed by draw'; end if;
  -- A reopened final fixture keeps prior participants and its score while a scheduled replacement joins only on restart.
  s:=public.lagercup_admin_action('reopen_match','{"match_id":12,"reason":"QA reopened result"}',rev,slug); rev:=(s->>'revision')::bigint;
  out_id:=s#>>'{matches,11,players,ressaca,1}'; previous:=s->'matches'->11;
  s:=public.lagercup_admin_action('draw_substitute',jsonb_build_object('match_id',12,'player_id',out_id,'reason','Lesão antes de retomar'),rev,slug); rev:=(s->>'revision')::bigint;
  in_id:=s#>>'{matches,11,players,ressaca,1}';
  if s#>'{matches,11,score}'<>previous->'score' or s#>>'{matches,11,names_snapshot,ressaca,1}'=(previous#>>'{names_snapshot,ressaca,1}') then raise exception 'Reopened substitution lost score or kept retired display name'; end if;
  s:=public.lagercup_admin_action('start_match','{"match_id":12}',rev,slug); rev:=(s->>'revision')::bigint;
  if not (s#>'{matches,11,participated_players,ressaca}') ? in_id or not (s#>'{matches,11,participated_players,ressaca}') ? out_id then raise exception 'Restart lost participant union'; end if;
  perform set_config('role','postgres',true);
  select count(*) into audit_count from private.lagercup_audit a where a.slug=slug;
  if audit_count<>rev-1 then raise exception 'Draw mutations not audited atomically'; end if;
  if not exists(select 1 from private.lagercup_audit a where a.slug=slug and a.action='draw_substitute' and a.reason is not null) then raise exception 'No audited injury reason'; end if;
end $$;

-- Asynchronous courts: Q1 completes all three rounds while Q2 remains in its opening game.
do $$
#variable_conflict use_variable
declare uid uuid:=gen_random_uuid(); email text; slug text:='qa-lager-courts-'||gen_random_uuid();
 s jsonb; pub jsonb; slow jsonb; raw jsonb; pairs jsonb; payload jsonb; expected jsonb; validated jsonb;
 win integer; r integer; c integer; mid integer; n integer; rev bigint; team text; prefix text; denied boolean;
begin
 email:='qa-lager-courts-'||uid||'@tests.invalid';
 insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data) values(uid,email,'{"provider":"email","providers":["email"]}','{"full_name":"QA Court Progression"}');
 insert into public.profiles(id,email,full_name,role,permissions,active) values(uid,email,'QA Court Progression','admin','[]',true)
 on conflict(id) do update set email=excluded.email,full_name=excluded.full_name,role=excluded.role,permissions=excluded.permissions,active=excluded.active;
 insert into public.protected_access_accounts(email,full_name,role,permissions,active) values(email,'QA Court Progression','admin','[]',true)
 on conflict on constraint protected_access_accounts_pkey do update set full_name=excluded.full_name,role=excluded.role,permissions=excluded.permissions,active=excluded.active;
 raw:=jsonb_set(private.lagercup_seed_state(),'{event,slug}',to_jsonb(slug));
 insert into private.lagercup_events(slug,state) values(slug,raw);
 insert into public.lagercup_public_snapshots(slug,snapshot) values(slug,private.lagercup_project(raw,1,now()));
 perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
 perform set_config('role','authenticated',true);
 s:=public.lagercup_admin_state(slug); rev:=(s->>'revision')::bigint;
 for win in 1..2 loop
   foreach team in array array['ressaca','cachaca'] loop
     prefix:=case team when 'ressaca' then 'r' else 'c' end;
     pairs:=case when win=1 then jsonb_build_array(jsonb_build_array(prefix||'-a-1',prefix||'-a-2'),jsonb_build_array(prefix||'-b-1',prefix||'-b-2'))
       else jsonb_build_array(jsonb_build_array(prefix||'-a-1',prefix||'-b-1'),jsonb_build_array(prefix||'-a-2',prefix||'-b-2')) end;
     s:=public.lagercup_admin_action('submit_shared_round_lineup',jsonb_build_object('window',win,'round',1,'team_id',team,'pairs',pairs),rev,slug); rev:=(s->>'revision')::bigint;
     if s#>array['windows',(win-1)::text,'lineups',team,'0']<>'[null,null]'::jsonb then raise exception 'Opening choices leaked'; end if;
     if not pg_temp.lager_denied('reveal_court',jsonb_build_object('window',win,'round',1,'court',1),rev,slug,'22023') then raise exception 'Opening half reveal accepted'; end if;
     if team='ressaca' and not pg_temp.lager_denied('reveal_round',jsonb_build_object('window',win,'round',1),rev,slug,'22023') then raise exception 'Opening reveal before both teams'; end if;
   end loop;
   if win=2 and not pg_temp.lager_denied('reopen_match','{"match_id":6,"reason":"Dependent next window"}',rev,slug,'22023') then raise exception 'Previous window reopened after next blind submission'; end if;
   s:=public.lagercup_admin_action('reveal_round',jsonb_build_object('window',win,'round',1),rev,slug); rev:=(s->>'revision')::bigint;
   for c in 1..2 loop s:=public.lagercup_admin_action('start_match',jsonb_build_object('match_id',(win-1)*6+c),rev,slug); rev:=(s->>'revision')::bigint; end loop;
   slow:=s->'matches'->((win-1)*6+1);
   -- Save a final-looking live score, then prove that only confirming the result unlocks the court.
   mid:=(win-1)*6+1;
   s:=public.lagercup_admin_action('save_score',jsonb_build_object('match_id',mid,'score','{"ressaca":8,"cachaca":2}'::jsonb),rev,slug); rev:=(s->>'revision')::bigint;
   if s#>array['windows',(win-1)::text,'rounds','1','eligible_courts']<>'[false,false]'::jsonb then raise exception 'Score-only unlocked next game'; end if;
   if not pg_temp.lager_denied('reveal_court',jsonb_build_object('window',win,'round',2,'court',1),rev,slug,'22023') then raise exception 'Unconfirmed result allowed progression'; end if;
   for c in 1..2 loop
     mid:=(win-1)*6+c;
     s:=public.lagercup_admin_action('finish_match',jsonb_build_object('match_id',mid,'score','{"ressaca":8,"cachaca":2}'::jsonb),rev,slug); rev:=(s->>'revision')::bigint;
     if c=2 then
       -- Later choices on Q1 are independent of Q2's result. Correction is still allowed here.
       s:=public.lagercup_admin_action('finish_match',jsonb_build_object('match_id',mid,'score','{"ressaca":2,"cachaca":8}'::jsonb,'reason','QA correction without dependent choice'),rev,slug); rev:=(s->>'revision')::bigint;
       s:=public.lagercup_admin_action('finish_match',jsonb_build_object('match_id',mid,'score','{"ressaca":8,"cachaca":2}'::jsonb,'reason','QA verified result'),rev,slug); rev:=(s->>'revision')::bigint;
     end if;
     for r in 2..3 loop
       mid:=(win-1)*6+(r-1)*2+c;
       expected:=case when c=1 then '[true,false]'::jsonb else '[true,true]'::jsonb end;
       if s#>array['windows',(win-1)::text,'rounds',(r-1)::text,'eligible_courts']<>expected then raise exception 'Per-court eligibility mismatch w%,r%,c%',win,r,c; end if;
       payload:=jsonb_build_object('window',win,'round',r,'court',c,'team_id','cachaca','pairs','[[null,null],[null,null]]'::jsonb);
       if not pg_temp.lager_denied('submit_shared_round_lineup',payload,rev,slug,'22023') then raise exception 'Loser selected before winner'; end if;
       foreach team in array array['ressaca','cachaca'] loop
         prefix:=case team when 'ressaca' then 'r' else 'c' end;
         pairs:='[[null,null],[null,null]]';
         n:=case when win=1 then (r-1)*2+1 else (r-1)*2+c end;
         pairs:=jsonb_set(pairs,array[(c-1)::text],case when win=1 then jsonb_build_array(prefix||case when c=1 then '-a-' else '-b-' end||n,prefix||case when c=1 then '-a-' else '-b-' end||(n+1))
           else jsonb_build_array(prefix||'-a-'||n,prefix||'-b-'||n) end);
         payload:=jsonb_build_object('window',win,'round',r,'court',c,'team_id',team,'pairs',pairs);
         s:=public.lagercup_admin_action('submit_shared_round_lineup',payload,rev,slug); rev:=(s->>'revision')::bigint;
         if team='ressaca' then
           if s#>array['windows',(win-1)::text,'lineups',team,((r-1)*2+c-1)::text]<>pairs->(c-1) then raise exception 'Winner announcement missing'; end if;
           if not pg_temp.lager_denied('reopen_match',jsonb_build_object('match_id',mid-2,'reason','Cannot invalidate announced strategy'),rev,slug,'22023') then raise exception 'Dependent result reopened'; end if;
           if not pg_temp.lager_denied('reveal_court',jsonb_build_object('window',win,'round',r,'court',c),rev,slug,'22023') then raise exception 'Single team reveal accepted'; end if;
         else
           pub:=public.lagercup_public_state(slug);
           if pub#>array['windows',(win-1)::text,'lineups',team,((r-1)*2+c-1)::text]<>pairs->(c-1) or pub#>>array['matches',(mid-1)::text,'status']<>'scheduled' then raise exception 'Open response failed to publish its own court'; end if;
         end if;
       end loop;
       if not pg_temp.lager_denied('reveal_round',jsonb_build_object('window',win,'round',r),rev,slug,'22023') then raise exception 'Legacy collective reveal bypass accepted'; end if;
       if not pg_temp.lager_denied('reveal_court',jsonb_build_object('window',win,'round',r,'court',c),rev,slug,'22023') then raise exception 'Already automatic reveal applied twice'; end if;
       if s#>array['windows',(win-1)::text,'rounds',(r-1)::text,'revealed_courts']<>expected then raise exception 'Reveal changed other court'; end if;
       if not pg_temp.lager_denied('reveal_court',jsonb_build_object('window',win,'round',r,'court',c),rev-1,slug,'40001') then raise exception 'Stale reveal raced'; end if;
       s:=public.lagercup_admin_action('start_match',jsonb_build_object('match_id',mid),rev,slug); rev:=(s->>'revision')::bigint;
       s:=public.lagercup_admin_action('finish_match',jsonb_build_object('match_id',mid,'score','{"ressaca":8,"cachaca":2}'::jsonb),rev,slug); rev:=(s->>'revision')::bigint;
       if c=1 and s->'matches'->((win-1)*6+1)<>slow then raise exception 'Fast court changed slow live fixture'; end if;
     end loop;
     if win=1 and c=1 and not pg_temp.lager_denied('submit_shared_round_lineup','{"window":2,"round":1,"team_id":"ressaca","pairs":[["r-a-1","r-b-1"],["r-a-2","r-b-2"]]}',rev,slug,'22023') then raise exception 'Second window opened with slow court incomplete'; end if;
   end loop;
 end loop;
 if s#>>'{summary,completed}'<>'12' then raise exception 'Independent progression prevented full tournament'; end if;
 perform set_config('role','postgres',true);
 -- Preserve published legacy fixtures, draft pairs and scores during representation upgrade.
 select e.state into raw from private.lagercup_events e where e.slug=slug;
 raw:=jsonb_set(raw,'{windows,0}',(raw#>'{windows,0}')-'revealed_courts');
 validated:=private.lagercup_normalize_courts(raw);
 if validated->'matches'<>raw->'matches' or validated#>'{windows,0,lineups}'<>raw#>'{windows,0,lineups}'
   or validated#>'{windows,0,revealed_courts}'<>'[true,true,true,true,true,true]'::jsonb then raise exception 'Court normalization lost published state'; end if;
 -- A slow court can draw an athlete already used in a numerically LATER fast-court fixture.
 validated:=jsonb_set(validated,'{windows,1,lineups,ressaca,3,0}','"r-a-5"');
 validated:=validated||jsonb_build_object('substitutions',jsonb_build_array(jsonb_build_object('window',2,'team_id','ressaca','slot_index',3,'side_index',0,'in_player_id','r-a-5')));
 perform private.lagercup_validate_lineup(validated,2,'ressaca',validated#>'{windows,1,lineups,ressaca}',true);
 denied:=false; begin perform private.lagercup_validate_lineup(validated-'substitutions',2,'ressaca',validated#>'{windows,1,lineups,ressaca}',true); exception when sqlstate '22023' then denied:=true; end;
 if not denied then raise exception 'Unrecorded repeated athlete accepted'; end if;
 -- A draw on a revealed slow court must not publish a pool excluding sealed future reservations.
 validated:=jsonb_set(validated,'{windows,1,revealed_courts,4}','false');
 validated:=jsonb_set(validated,'{windows,1,revealed_rounds}','[1,2]');
 validated:=jsonb_set(validated,'{substitutions,0}',(validated#>'{substitutions,0}')||jsonb_build_object('kind','injury','match_id',10,'in_name','QA drawn athlete','candidate_ids','["r-a-1","r-a-5"]'::jsonb));
 update private.lagercup_events e set state=validated where e.slug=slug;
 perform set_config('role','authenticated',true);
 s:=public.lagercup_admin_state(slug); pub:=public.lagercup_public_state(slug);
 if s->'draw_history'<>'[]'::jsonb then raise exception 'Pool exposes a sealed future reservation from another court'; end if;
 if not exists(select 1 from jsonb_array_elements(s->'substitutions') d where d->>'match_id'='10') then raise exception 'Published substitution names hidden with private pool'; end if;
 if exists(select 1 from jsonb_array_elements(s->'substitutions') d where d ? 'candidate_ids') then raise exception 'Sanitized substitution contains pool'; end if;
 perform set_config('role','postgres',true);
 validated:=jsonb_set(validated,'{windows,1,revealed_courts,4}','true');
 update private.lagercup_events e set state=validated where e.slug=slug;
 perform set_config('role','authenticated',true);
 s:=public.lagercup_admin_state(slug);
 if jsonb_array_length(s->'draw_history')<>1 then raise exception 'Audit pool did not return after sealed reservations revealed'; end if;
 perform set_config('role','postgres',true);
 if has_function_privilege('authenticated','private.lagercup_court_ready(jsonb,integer,integer,integer)','EXECUTE') or has_function_privilege('anon','private.lagercup_normalize_courts(jsonb)','EXECUTE') then raise exception 'New internal helpers exposed'; end if;
end $$;

-- Reset is an explicit, revision-checked administrator action, never a migration side effect.
do $$
#variable_conflict use_variable
declare uid uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); who uuid; email text;
 slug text:='qa-lager-reset-'||gen_random_uuid(); raw jsonb; s jsonb; pub jsonb; expected jsonb; clean jsonb; after_state jsonb;
 count_before integer; denied boolean; payload jsonb:='{"confirmation":"RESET TESTES LAGER CUP","reason":"  Limpar ensaio autorizado pela organização  "}';
begin
 foreach who in array array[uid,outsider] loop
  email:='qa-lager-reset-'||who||'@tests.invalid';
  insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data) values(who,email,'{"provider":"email","providers":["email"]}','{"full_name":"QA reset"}');
  insert into public.profiles(id,email,full_name,role,permissions,active) values(who,email,'QA reset',case when who=uid then 'admin' else 'bar' end,'[]',true)
   on conflict(id) do update set email=excluded.email,full_name=excluded.full_name,role=excluded.role,permissions=excluded.permissions,active=excluded.active;
  insert into public.protected_access_accounts(email,full_name,role,permissions,active) values(email,'QA reset',case when who=uid then 'admin' else 'bar' end,'[]',true)
   on conflict on constraint protected_access_accounts_pkey do update set full_name=excluded.full_name,role=excluded.role,permissions=excluded.permissions,active=excluded.active;
 end loop;
 raw:=private.lagercup_seed_state(); clean:=raw;
 raw:=jsonb_set(raw,'{event}',(raw->'event')||jsonb_build_object('slug',slug,'name','Lager QA personalizado','start_date','2026-12-06','end_date','2026-12-06','no_ad',false,'started_at',now()));
 raw:=jsonb_set(raw,'{teams,0,name}','"Ressaca personalizada"'); raw:=jsonb_set(raw,'{players,0,name}','"Nome corrigido preservado"');
 raw:=jsonb_set(raw,'{players,0}',(raw#>'{players,0}')||jsonb_build_object('unavailable',true,'unavailable_at',now()));
 raw:=jsonb_set(raw,'{matches,0}',(raw#>'{matches,0}')||jsonb_build_object('status','finished','winner','ressaca','started_at',now(),'finished_at',now(),
  'players','{"ressaca":["r-a-2","r-a-3"],"cachaca":["c-a-1","c-a-2"]}'::jsonb,'participated_players','{"ressaca":["r-a-1","r-a-2","r-a-3"],"cachaca":["c-a-1","c-a-2"]}'::jsonb,
  'score','{"ressaca":8,"cachaca":7}'::jsonb,'tiebreak','{"ressaca":7,"cachaca":3}'::jsonb,'names_snapshot','{"ressaca":["QA","QA"]}'::jsonb));
 raw:=jsonb_set(raw,'{windows,0,lineups,ressaca,0}','["r-a-2","r-a-3"]'); raw:=jsonb_set(raw,'{windows,0,submitted,ressaca,0}','true');
 raw:=jsonb_set(raw,'{windows,0,revealed_courts,0}','true'); raw:=jsonb_set(raw,'{windows,0,revealed_rounds}','[1]');
 raw:=raw||jsonb_build_object('substitutions',jsonb_build_array(jsonb_build_object('kind','injury','window',1,'match_id',1,'slot_index',0,'side_index',0,'team_id','ressaca','out_player_id','r-a-1','in_player_id','r-a-3','candidate_ids','["r-a-3"]'::jsonb)),'custom_metadata','preserve me');
 raw:=private.lagercup_recalculate(raw);
 insert into private.lagercup_events(slug,state,revision) values(slug,raw,7);
 insert into private.lagercup_audit(slug,revision,actor,action,reason,before_state,after_state) values(slug,7,uid,'qa_fixture','Synthetic prior audit',clean,raw);
 insert into public.lagercup_public_snapshots(slug,snapshot) values(slug,private.lagercup_project(raw,7,now()));
 select count(*) into count_before from private.lagercup_audit a where a.slug=slug;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true); perform set_config('role','authenticated',true);
 if not pg_temp.lager_denied('reset_test_matches',payload-'confirmation',7,slug,'22023') then raise exception 'Reset without explicit confirmation'; end if;
 if not pg_temp.lager_denied('reset_test_matches',jsonb_set(payload,'{confirmation}','"RESET"'),7,slug,'22023') then raise exception 'Weak reset confirmation accepted'; end if;
 if not pg_temp.lager_denied('reset_test_matches',jsonb_set(payload,'{reason}','"   "'),7,slug,'22023') then raise exception 'Reset without audit reason'; end if;
 if not pg_temp.lager_denied('reset_test_matches',jsonb_set(payload,'{reason}',to_jsonb(repeat('x',1001))),7,slug,'22023') then raise exception 'Oversized reset reason'; end if;
 if not pg_temp.lager_denied('reset_test_matches',payload,6,slug,'40001') then raise exception 'Stale reset overwrote new changes'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated')::text,true);
 if not pg_temp.lager_denied('reset_test_matches',payload,7,slug,'42501') then raise exception 'Non-admin reset accepted'; end if;
 perform set_config('role','anon',true);
 if not pg_temp.lager_denied('reset_test_matches',payload,7,slug,'42501') then raise exception 'Anonymous reset accepted'; end if;
 perform set_config('role','postgres',true);
 if (select e.state from private.lagercup_events e where e.slug=slug)<>raw or (select e.revision from private.lagercup_events e where e.slug=slug)<>7 then raise exception 'Rejected reset mutated state'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true); perform set_config('role','authenticated',true);
 s:=public.lagercup_admin_action('reset_test_matches',payload,7,slug);
 if s->>'revision'<>'8' or s#>>'{summary,completed}'<>'0' or s#>'{summary,totals}'<>'{"ressaca":0,"cachaca":0}'::jsonb then raise exception 'Reset revision or totals incorrect'; end if;
 if s->'event'<>jsonb_set(raw->'event','{started_at}','null') or s->'teams'<>raw->'teams' or s->>'custom_metadata'<>'preserve me' then raise exception 'Reset changed configured event/team data'; end if;
 select jsonb_agg(p-'unavailable'-'unavailable_at' order by ord) into expected from jsonb_array_elements(raw->'players') with ordinality x(p,ord);
 if s->'players'<>expected then raise exception 'Reset changed athlete identities/category/name or left test injury flags'; end if;
 if s->'matches'<>clean->'matches' or s->'substitutions'<>'[]'::jsonb or s->'draw_history'<>'[]'::jsonb then raise exception 'Reset left test match/draw activity'; end if;
 if s#>'{windows,0,rounds,0,eligible_courts}'<>'[true,true]'::jsonb or s#>'{windows,1,rounds,0,eligible_courts}'<>'[false,false]'::jsonb then raise exception 'Reset readiness incorrect'; end if;
 if not pg_temp.lager_denied('reset_test_matches',payload,7,slug,'40001') then raise exception 'Reset replay accepted'; end if;
 pub:=public.lagercup_public_state(slug);
 if pub->>'revision'<>'8' or pub->'matches'<>s->'matches' or pub->'players'<>expected then raise exception 'Reset public projection stale'; end if;
 perform set_config('role','postgres',true);
 select e.state into after_state from private.lagercup_events e where e.slug=slug;
 if after_state->'windows'<>clean->'windows' or after_state->'decider'<>private.lagercup_recalculate(clean)->'decider' then raise exception 'Reset left submitted/revealed/decider activity'; end if;
 if (select count(*) from private.lagercup_audit a where a.slug=slug)<>count_before+1 then raise exception 'Reset removed or duplicated audit'; end if;
 if not exists(select 1 from private.lagercup_audit a where a.slug=slug and a.revision=8 and a.actor=uid and a.action='reset_test_matches'
  and a.reason='Limpar ensaio autorizado pela organização' and a.before_state=raw and a.after_state=after_state) then raise exception 'Reset lacks full before/after audit'; end if;
 perform set_config('role','authenticated',true);
 s:=public.lagercup_admin_action('submit_shared_round_lineup','{"window":1,"round":1,"team_id":"ressaca","pairs":[["r-a-1","r-a-2"],["r-b-1","r-b-2"]]}',8,slug);
 if s#>'{windows,0,lineups,ressaca,0}'<>'[null,null]'::jsonb then raise exception 'Fresh tournament lost blind opening after reset'; end if;
 perform set_config('role','postgres',true);
end $$;

select pass('Lager Cup: escalação compartilhada selada, envio cego, revelação simultânea, vencedor por quadra, ambas janelas, pontuação e auditoria');
select * from finish();
rollback;
