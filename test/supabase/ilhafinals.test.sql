begin;
create extension if not exists pgtap with schema extensions;
select plan(1);

create function pg_temp.finals_denied(action text,payload jsonb,rev bigint,expected text default '22023')
returns boolean language plpgsql as $$
begin
  perform public.ilhafinals_action(action,payload,rev,current_setting('test.finals_token',true)::uuid);
  return false;
exception when others then
  if sqlstate<>expected then raise exception 'Unexpected SQLSTATE for %: % (%)',action,sqlstate,sqlerrm; end if;
  return true;
end $$;

do $$
declare
  before_bonus jsonb;
  test_pin text:=lpad(floor(random()*10000)::int::text,4,'0');
  wrong_pin text:=lpad(((test_pin::int+1)%10000)::text,4,'0');
  token uuid; session_actor uuid; kind text;
  s jsonb; bad jsonb; rev bigint; i int; slot int; side text; pair jsonb; score jsonb; first_side text;
  pairs jsonb:='[[0,1],[0,2],[0,3],[1,2],[1,3],[2,4],[3,5],[4,6],[5,6],[4,7],[5,7],[6,7]]';
  scores jsonb:='[[6,3],[6,5],[6,4],[3,6],[6,1],[6,0],[0,6],[4,6],[6,2],[6,4],[5,6],[6,5]]';
  corrected jsonb:='[5,6]';
begin
  foreach kind in array array['anon','authenticated'] loop
    if has_function_privilege(kind,'public.ilhafinals_action(text,jsonb,bigint)','EXECUTE')
      or has_function_privilege(kind,'private.ilhafinals_action(text,jsonb,bigint)','EXECUTE')
      or has_table_privilege(kind,'private.ilha_finals_2026_pin','SELECT,UPDATE,INSERT,DELETE')
      or has_function_privilege(kind,'private.ilhafinals_apply(text,jsonb,bigint,uuid)','EXECUTE')
      or has_table_privilege(kind,'private.ilha_finals_2026_sessions','SELECT,UPDATE,INSERT,DELETE')
      or has_function_privilege(kind,'private.ilhafinals_can_complete(integer[],jsonb)','EXECUTE')
      or has_table_privilege(kind,'private.ilha_finals_2026','SELECT,UPDATE')
      or has_table_privilege(kind,'private.ilha_finals_2026_audit','SELECT,INSERT')
      or has_table_privilege(kind,'public.ilha_finals_2026_snapshot','UPDATE,INSERT,DELETE') then
      raise exception 'Unexpected privilege for %',kind;
    end if;
  end loop;
  perform set_config('role','anon',true);
  s:=public.ilhafinals_public_state();
  if s is null or s-'updated_at'<>'{"matches":[],"revision":0}'::jsonb or s->>'updated_at' is null
      or not pg_temp.finals_denied('bonus','{"team":"blue"}',0,'42501')
      or not pg_temp.finals_denied('start','{}',0,'42501') then raise exception 'Public contract'; end if;
  if public.ilhafinals_unlock(test_pin) is distinct from '{"error":"unavailable"}'::jsonb then
    raise exception 'Unprovisioned unlock failed open';
  end if;
  reset role;
  insert into private.ilha_finals_2026_pin(pin_hash) values(extensions.crypt(test_pin,extensions.gen_salt('bf',4)));
  perform set_config('role','authenticated',true);
  if not pg_temp.finals_denied('start','{}',0,'42501') then raise exception 'Missing token accepted'; end if;
  perform set_config('test.finals_token',gen_random_uuid()::text,true);
  if not pg_temp.finals_denied('start','{}',0,'42501') then raise exception 'Invalid token accepted'; end if;
  for i in 1..5 loop
    s:=public.ilhafinals_unlock(case when i=1 then null when i=2 then wrong_pin || wrong_pin else wrong_pin end);
    if s->>'error' is distinct from (case when i<5 then 'invalid' else 'locked' end) then
      raise exception 'Unexpected unlock attempt %',i;
    end if;
  end loop;
  perform set_config('role','anon',true);
  if public.ilhafinals_unlock(test_pin) is distinct from '{"error":"locked"}'::jsonb then
    raise exception 'Global cooldown ignored across roles';
  end if;
  reset role;
  if not exists (select 1 from private.ilha_finals_2026_pin
      where blocked_until between clock_timestamp()+interval '55 seconds' and clock_timestamp()+interval '1 minute') then
    raise exception 'Expected a one-minute lock';
  end if;
  update private.ilha_finals_2026_pin set blocked_until=clock_timestamp()-interval '1 second' where singleton;
  perform set_config('role','authenticated',true);
  token:=(public.ilhafinals_unlock(test_pin)->>'token')::uuid;
  if token is null then raise exception 'Authenticated user failed to unlock'; end if;
  perform set_config('test.finals_token',token::text,true);
  if not pg_temp.finals_denied('start','{}',0) then raise exception 'Empty game started'; end if;
  reset role;
  update private.ilha_finals_2026_sessions set expires_at=clock_timestamp()-interval '1 second';
  perform set_config('role','authenticated',true);
  if not pg_temp.finals_denied('start','{}',0,'42501') then raise exception 'Expired token accepted'; end if;
  token:=(public.ilhafinals_unlock(test_pin)->>'token')::uuid;
  perform set_config('test.finals_token',token::text,true);
  reset role;
  update private.ilha_finals_2026_pin set pin_hash=extensions.crypt(test_pin,extensions.gen_salt('bf',4));
  perform set_config('role','anon',true);
  if not pg_temp.finals_denied('start','{}',0,'42501') then raise exception 'Rotated PIN kept old token'; end if;
  token:=(public.ilhafinals_unlock(test_pin)->>'token')::uuid;
  perform set_config('test.finals_token',token::text,true);
  reset role;
  select s0.actor into strict session_actor
    from private.ilha_finals_2026_sessions s0 cross join private.ilha_finals_2026_pin p
    where s0.token_hash=extensions.digest(token::text || p.pin_hash,'sha256')
      and s0.expires_at between clock_timestamp()+interval '7 hours 59 minutes' and clock_timestamp()+interval '8 hours';
  if session_actor=token then raise exception 'Audit actor must be unrelated to token'; end if;
  perform set_config('role','anon',true);
  if not pg_temp.finals_denied('clear','{}',0) or not pg_temp.finals_denied('reset','{}',0)
    or not pg_temp.finals_denied('start',null,0) or not pg_temp.finals_denied('start','{}',null,'40001') then
    raise exception 'Invalid action accepted';
  end if;
  for bad in select value from jsonb_array_elements('[
    null,[],{},{"players":[0,1]},{"team":"red"},{"team":"green","players":[0,1]},
    {"team":"red","players":[0,0]},{"team":"blue","players":[0,8]},{"team":"blue","players":["0",1]},
    {"team":"blue","players":[0,1,2]},{"team":"blue","players":[0,1],"startedAt":123}
  ]') loop
    if not pg_temp.finals_denied('lineup',bad,0) then raise exception 'Malformed lineup accepted'; end if;
  end loop;
  s:=public.ilhafinals_action('lineup','{"team":"red","players":[3,7]}',0,token);
  if s#>'{matches,0}' is distinct from '{"blue":null,"red":null,"blueReady":false,"redReady":true,"startedAt":null,"score":[0,0],"finished":false}'::jsonb
    or s is distinct from public.ilhafinals_public_state()
    or not pg_temp.finals_denied('lineup','{"team":"blue","players":[4,5]}',0,'40001')
    or not pg_temp.finals_denied('lineup','{"team":"red","players":[0,1]}',1)
    or not pg_temp.finals_denied('start','{}',1) then raise exception 'Sealed matchup or stale write'; end if;
  perform set_config('role','anon',true);
  if s is distinct from public.ilhafinals_public_state() then raise exception 'Sealed data leaked'; end if;
  s:=public.ilhafinals_action('bonus','{"team":"red"}',1,token);
  if s#>'{matches,0,red}' is distinct from 'null'::jsonb or s is distinct from public.ilhafinals_public_state() then
    raise exception 'Bonus leaked sealed lineup';
  end if;
  s:=public.ilhafinals_action('clear','{}',2,token);
  if s#>>'{bonus,team}' is distinct from 'red' then raise exception 'Lost bonus'; end if;
  s:=public.ilhafinals_action('clear_bonus','{}',3,token);
  if s->'matches'<>'[]'::jsonb then raise exception 'Clear before start'; end if;
  rev:=4;
  first_side:='blue';
  for i in 1..12 loop
    pair:=pairs->(i-1);
    if i>1 and not pg_temp.finals_denied('lineup',jsonb_build_object('team',
      case when first_side='blue' then 'red' else 'blue' end,'players',pair),rev) then
      raise exception 'Losing side went first';
    end if;
    if i=2 and not pg_temp.finals_denied('lineup',jsonb_build_object('team',first_side,'players','[1,0]'::jsonb),rev) then
      raise exception 'Reversed partnership accepted';
    end if;
    -- Slot 0 may play three times in a row, but not a fourth.
    if i=4 and not pg_temp.finals_denied('lineup',jsonb_build_object('team',first_side,'players','[0,4]'::jsonb),rev) then
      raise exception 'Fourth appearance accepted';
    end if;
    -- After [4,5], slots 6 and 7 need three games each in four matches.
    -- This forces them to pair up at least twice, even though counts fit.
    if i=8 and not pg_temp.finals_denied('lineup',jsonb_build_object('team',first_side,'players','[4,5]'::jsonb),rev) then
      raise exception 'Unfinishable schedule accepted';
    end if;
    if i=10 and not pg_temp.finals_denied('lineup',jsonb_build_object('team',first_side,'players','[4,5]'::jsonb),rev) then
      raise exception 'Slot 7 would need three appearances in two games';
    end if;
    s:=public.ilhafinals_action('lineup',jsonb_build_object('team',first_side,'players',pair),rev,token);
    rev:=rev+1;
    if i=1 and (s#>'{matches,0,blue}' is distinct from 'null'::jsonb or s#>'{matches,0,red}' is distinct from 'null'::jsonb) then
      raise exception 'Blind first game failed';
    elsif i>1 and s#>array['matches','-1',first_side] is distinct from pair then
      raise exception 'Winning pair hidden';
    end if;
    if not pg_temp.finals_denied('correct','{"score":[1,6]}',rev) then raise exception 'Earlier result changed'; end if;
    if i=2 then
      s:=public.ilhafinals_action('clear','{}',rev,token);
      if jsonb_array_length(s->'matches')<>1 or s#>'{matches,0,score}' is distinct from corrected then raise exception 'History lost'; end if;
      s:=public.ilhafinals_action('lineup',jsonb_build_object('team',first_side,'players',pair),rev+1,token);
      rev:=rev+2;
    end if;
    side:=case when first_side='blue' then 'red' else 'blue' end;
    if i=2 and not pg_temp.finals_denied('lineup',jsonb_build_object('team',side,'players','[0,1]'::jsonb),rev) then
      raise exception 'Partnership from game one accepted again by the responding side';
    end if;
    s:=public.ilhafinals_action('lineup',jsonb_build_object('team',side,'players',pair),rev,token);
    rev:=rev+1;
    if s#>'{matches,-1,blue}' is distinct from pair or s#>'{matches,-1,red}' is distinct from pair
      or not pg_temp.finals_denied('score','{"score":[1,2]}',rev)
      or not pg_temp.finals_denied('finish','{"score":[6,3]}',rev) then raise exception 'Reveal/start conditions failed'; end if;
    s:=public.ilhafinals_action('start','{}',rev,token);
    rev:=rev+1;
    if s#>>'{matches,-1,startedAt}' is null or not pg_temp.finals_denied('start','{}',rev)
      or not pg_temp.finals_denied('clear','{}',rev) then raise exception 'Invalid live game action'; end if;

    if i=1 then
      -- Reject malformed scores and stale two-set clients for both actions.
      for bad in select value from jsonb_array_elements('[
        {},{"score":null},{"score":[[6,1],[6,0]]},{"score":[[6,1],[6,0],[0,0]]},{"score":[[3,1],[0,0],[0,0]]},
        {"score":[6,6]},{"score":[7,5]},{"score":[6,-1]},{"score":[6,"2"]},{"score":[6,1.3]},
        {"score":[6,0,0]},{"score":[6]},{"score":[6,1],"extra":true},{"score":[3,1],"extra":true}
      ]') loop
        if not pg_temp.finals_denied('finish',bad,rev) or not pg_temp.finals_denied('score',bad,rev) then
          raise exception 'Invalid score accepted: %',bad;
        end if;
      end loop;
    end if;
    for score in select value from jsonb_array_elements(
      -- At 5-5 a tie-break decides the final game, recorded as 6-5 or 5-6.
      case when i in (2,11) then '[[5,4],[5,5]]'::jsonb
           when i=1 then '[[0,0],[4,3],[5,3]]'::jsonb
           else '[]'::jsonb end
    ) loop
      if not pg_temp.finals_denied('finish',jsonb_build_object('score',score),rev) then raise exception 'Premature finish'; end if;
      s:=public.ilhafinals_action('score',jsonb_build_object('score',score),rev,token);
      rev:=rev+1;
      if s#>'{matches,-1,score}' is distinct from score or s#>>'{matches,-1,finished}' is distinct from 'false'
        or s is distinct from public.ilhafinals_public_state() then raise exception 'Live score failed'; end if;
    end loop;
    score:=scores->(i-1);
    if not pg_temp.finals_denied('score',jsonb_build_object('score',score),rev) then raise exception 'Final result saved as live'; end if;
    s:=public.ilhafinals_action('finish',jsonb_build_object('score',score),rev,token);
    rev:=rev+1;
    if s#>'{matches,-1,score}' is distinct from score or s#>>'{matches,-1,finished}' is distinct from 'true'
      or not pg_temp.finals_denied('clear','{}',rev) or not pg_temp.finals_denied('score','{"score":[0,0]}',rev)
      or not pg_temp.finals_denied('finish',jsonb_build_object('score',score),rev) then raise exception 'Closed result mutated'; end if;
    if i=1 then
      -- The corrected winner must submit the first pair for the next match.
      if not pg_temp.finals_denied('correct','{"score":[5,5]}',rev)
        or not pg_temp.finals_denied('correct',jsonb_build_object('score',corrected),rev-1,'40001') then
        raise exception 'Incomplete or stale correction accepted';
      end if;
      s:=public.ilhafinals_action('correct',jsonb_build_object('score',corrected),rev,token);
      rev:=rev+1;
      if s#>'{matches,-1,score}' is distinct from corrected or s#>>'{matches,-1,finished}' is distinct from 'true' then
        raise exception 'Correction not saved';
      end if;
    end if;
    first_side:=case when i=1 or score->>1='6' then 'red' else 'blue' end;
  end loop;
  if not pg_temp.finals_denied('lineup','{"team":"blue","players":[0,1]}',rev)
    or jsonb_array_length(s->'matches')<>12 or (s->>'revision')::bigint<>rev
    or s is distinct from public.ilhafinals_public_state() then raise exception 'Tournament did not close'; end if;
  foreach side in array array['blue','red'] loop
    if (select count(distinct (m->side)) from jsonb_array_elements(s->'matches') m)<>12 then
      raise exception 'Duplicate partnership in final results';
    end if;
    for slot in 0..7 loop
      if (select count(*) from jsonb_array_elements(s->'matches') m where (m->side) @> to_jsonb(slot))<>3 then
        raise exception 'Wrong appearance count';
      end if;
    end loop;
  end loop;
  -- The organiser can set one fixed bonus, including after the last game.
  -- No amount, person, sales fields or second bonus are accepted.
  before_bonus:=s->'matches';
  if not pg_temp.finals_denied('bonus','{"team":"orange"}',rev)
     or not pg_temp.finals_denied('bonus','{}',rev)
     or not pg_temp.finals_denied('bonus','{"team":"blue","points":6}',rev)
     or not pg_temp.finals_denied('clear_bonus','{}',rev) then
    raise exception 'Invalid bonus request accepted';
  end if;
  s:=public.ilhafinals_action('bonus','{"team":"blue"}',rev,token);
  rev:=rev+1;
  if s->'bonus' is distinct from '{"team":"blue"}'::jsonb
     or s->'matches' is distinct from before_bonus or s is distinct from public.ilhafinals_public_state()
     or not pg_temp.finals_denied('bonus','{"team":"blue"}',rev)
     or not pg_temp.finals_denied('bonus','{"team":"red"}',rev-1,'40001') then
    raise exception 'Duplicate, missing or stale bonus';
  end if;
  s:=public.ilhafinals_action('bonus','{"team":"red"}',rev,token);
  rev:=rev+1;
  if s->'bonus' is distinct from '{"team":"red"}'::jsonb or s->'matches' is distinct from before_bonus
     or not pg_temp.finals_denied('clear_bonus','{"team":"blue"}',rev) then
    raise exception 'Invalid replacement';
  end if;
  s:=public.ilhafinals_action('clear_bonus','{}',rev,token);
  rev:=rev+1;
  if s ? 'bonus' or s->'matches' is distinct from before_bonus or s is distinct from public.ilhafinals_public_state()
     or (s->>'revision')::bigint<>rev then raise exception 'Bonus removal'; end if;
  reset role;
  if (select beer_team from private.ilha_finals_2026_audit where revision=rev-1) is distinct from 'red'
    or (select beer_team from private.ilha_finals_2026_audit where revision=rev) is not null then
    raise exception 'Bonus history lost';
  end if;
  if (select count(*) from private.ilha_finals_2026_audit where actor=session_actor)<>rev then
    raise exception 'Audit count mismatch';
  end if;
  if s::text like '%' || token::text || '%' or s::text like '%' || session_actor::text || '%' then
    raise exception 'Public snapshot leaked private session data';
  end if;
end $$;

select pass('Ilha Finals: private first lineup, PIN-only sessions, revisions, 12 single-set matches, tie-breaks and three different partners per roster slot');
select * from finish();
rollback;
