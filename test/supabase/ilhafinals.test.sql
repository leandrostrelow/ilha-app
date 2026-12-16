begin;
create extension if not exists pgtap with schema extensions;
select plan(1);

create function pg_temp.finals_denied(action text,payload jsonb,rev bigint,expected text default '22023')
returns boolean language plpgsql as $$
begin
  perform public.ilhafinals_action(action,payload,rev);
  return false;
exception when others then
  if sqlstate<>expected then raise exception 'Unexpected SQLSTATE for %: % (%)',action,sqlstate,sqlerrm; end if;
  return true;
end $$;

do $$
declare
  staff uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); account uuid; address text; kind text;
  s jsonb; bad jsonb; rev bigint; i int; slot int; side text; pair jsonb; score jsonb; first_side text;
  pairs jsonb:='[[0,1],[0,2],[0,3],[1,2],[1,4],[3,4],[4,5],[2,5],[3,5]]';
begin
  -- Synthetic identities only. This transaction is rolled back on the local CI database.
  foreach account in array array[staff,outsider] loop
    address:='qa-finals-'||account||'@tests.invalid';
    kind:=case when account=staff then 'admin' else 'bar' end;
    insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
      values(account,address,'{"provider":"email","providers":["email"]}','{"full_name":"QA Finals"}');
    insert into public.profiles(id,email,full_name,role,permissions,active)
      values(account,address,'QA Finals',kind,'[]',true)
      on conflict(id) do update set email=excluded.email,full_name=excluded.full_name,role=excluded.role,permissions=excluded.permissions,active=excluded.active;
    insert into public.protected_access_accounts(email,full_name,role,permissions,active)
      values(address,'QA Finals',kind,'[]',true)
      on conflict on constraint protected_access_accounts_pkey do update set full_name=excluded.full_name,role=excluded.role,permissions=excluded.permissions,active=excluded.active;
  end loop;
  foreach kind in array array['anon','authenticated'] loop
    if has_function_privilege(kind,'private.ilhafinals_can_complete(integer[],jsonb)','EXECUTE')
      or has_table_privilege(kind,'private.ilha_finals_2026','SELECT,UPDATE')
      or has_table_privilege(kind,'private.ilha_finals_2026_audit','SELECT,INSERT')
      or has_table_privilege(kind,'public.ilha_finals_2026_snapshot','UPDATE,INSERT,DELETE') then
      raise exception 'Unexpected privilege for %',kind;
    end if;
  end loop;
  perform set_config('role','anon',true);
  s:=public.ilhafinals_public_state();
  if s is null or s-'updated_at'<>'{"matches":[],"revision":0}'::jsonb or s->>'updated_at' is null
      or not pg_temp.finals_denied('start','{}',0,'42501') then raise exception 'Public contract'; end if;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated','user_metadata',jsonb_build_object('role','admin'))::text,true);
  if not pg_temp.finals_denied('start','{}',0,'42501') then raise exception 'Spoofed admin'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
  if not pg_temp.finals_denied('clear','{}',0) or not pg_temp.finals_denied('reset','{}',0)
    or not pg_temp.finals_denied('start',null,0) or not pg_temp.finals_denied('start','{}',null,'40001') then
    raise exception 'Invalid action accepted';
  end if;
  for bad in select value from jsonb_array_elements('[
    null,[],{},{"players":[0,1]},{"team":"red"},{"team":"green","players":[0,1]},
    {"team":"red","players":[0,0]},{"team":"blue","players":[0,6]},{"team":"blue","players":["0",1]},
    {"team":"blue","players":[0,1,2]},{"team":"blue","players":[0,1],"startedAt":123}
  ]') loop
    if not pg_temp.finals_denied('lineup',bad,0) then raise exception 'Malformed lineup accepted'; end if;
  end loop;
  s:=public.ilhafinals_action('lineup','{"team":"red","players":[3,5]}',0);
  if s#>'{matches,0}' is distinct from '{"blue":null,"red":null,"blueReady":false,"redReady":true,"startedAt":null,"score":[0,0],"finished":false}'::jsonb
    or s is distinct from public.ilhafinals_public_state()
    or not pg_temp.finals_denied('lineup','{"team":"blue","players":[4,5]}',0,'40001')
    or not pg_temp.finals_denied('lineup','{"team":"red","players":[0,1]}',1)
    or not pg_temp.finals_denied('start','{}',1) then raise exception 'Sealed matchup or stale write'; end if;
  perform set_config('role','anon',true);
  if s is distinct from public.ilhafinals_public_state() then raise exception 'Sealed data leaked'; end if;
  perform set_config('role','authenticated',true);
  s:=public.ilhafinals_action('clear','{}',1);
  if s->'matches'<>'[]'::jsonb then raise exception 'Clear before start'; end if;
  rev:=2;
  first_side:='blue';
  for i in 1..9 loop
    pair:=pairs->(i-1);
    if i>1 and not pg_temp.finals_denied('lineup',jsonb_build_object('team',
      case when first_side='blue' then 'red' else 'blue' end,'players',pair),rev) then
      raise exception 'Losing side went first';
    end if;
    if i=2 and not pg_temp.finals_denied('lineup',jsonb_build_object('team',first_side,'players','[1,0]'::jsonb),rev) then
      raise exception 'Reversed partnership accepted';
    end if;
    -- Slot 0 may play three games in a row with different partners, but no fourth.
    if i=4 and not pg_temp.finals_denied('lineup',jsonb_build_object('team',first_side,'players','[0,4]'::jsonb),rev) then
      raise exception 'Fourth appearance accepted';
    end if;
    -- Counts alone allow [1,3]. That would leave 4 and 5 needing three games
    -- each, but only two places with other players and one unique game together.
    if i=5 and not pg_temp.finals_denied('lineup',jsonb_build_object('team',first_side,'players','[1,3]'::jsonb),rev) then
      raise exception 'Unfinishable schedule accepted';
    end if;
    if i=7 and not pg_temp.finals_denied('lineup',jsonb_build_object('team',first_side,'players','[2,4]'::jsonb),rev) then
      raise exception 'Player 5 would need three appearances in two games';
    end if;
    s:=public.ilhafinals_action('lineup',jsonb_build_object('team',first_side,'players',pair),rev);
    rev:=rev+1;
    if i=1 and (s#>'{matches,0,blue}' is distinct from 'null'::jsonb or s#>'{matches,0,red}' is distinct from 'null'::jsonb) then
      raise exception 'Blind first game failed';
    elsif i>1 and s#>array['matches','-1',first_side] is distinct from pair then
      raise exception 'Winning pair hidden';
    end if;
    if not pg_temp.finals_denied('correct','{"score":[1,6]}',rev) then raise exception 'Earlier result changed'; end if;
    if i=2 then
      s:=public.ilhafinals_action('clear','{}',rev);
      if jsonb_array_length(s->'matches')<>1 or s#>'{matches,0,score}'<>'[3,6]'::jsonb then raise exception 'History lost'; end if;
      s:=public.ilhafinals_action('lineup',jsonb_build_object('team',first_side,'players',pair),rev+1);
      rev:=rev+2;
    end if;
    side:=case when first_side='blue' then 'red' else 'blue' end;
    if i=3 and not pg_temp.finals_denied('lineup',jsonb_build_object('team',side,'players','[0,1]'::jsonb),rev) then
      raise exception 'Partnership from game one accepted again by the responding side';
    end if;
    s:=public.ilhafinals_action('lineup',jsonb_build_object('team',side,'players',pair),rev);
    rev:=rev+1;
    if s#>'{matches,-1,blue}' is distinct from pair or s#>'{matches,-1,red}' is distinct from pair
      or not pg_temp.finals_denied('score','{"score":[1,2]}',rev)
      or not pg_temp.finals_denied('finish','{"score":[6,3]}',rev) then raise exception 'Reveal/start conditions failed'; end if;
    s:=public.ilhafinals_action('start','{}',rev);
    rev:=rev+1;
    if s#>>'{matches,-1,startedAt}' is null or not pg_temp.finals_denied('start','{}',rev)
      or not pg_temp.finals_denied('clear','{}',rev) or not pg_temp.finals_denied('score','{"score":[6,3]}',rev) then
      raise exception 'Invalid live game action';
    end if;
    for bad in select value from jsonb_array_elements('[
      {},{"score":[5,4]},{"score":[6,6]},{"score":[6,-1]},{"score":[6,"2"]},{"score":[6,1.3]},
      {"score":[7,5]},{"score":[6,1],"extra":true},{"score":[6,1,2]}
    ]') loop
      if not pg_temp.finals_denied('finish',bad,rev) then raise exception 'Bad finish accepted'; end if;
    end loop;
    s:=public.ilhafinals_action('score','{"score":[5,5]}',rev);
    if s#>'{matches,-1,score}' is distinct from '[5,5]'::jsonb then raise exception 'Live score failed'; end if;
    score:=jsonb_build_array(6,case when i=1 then 3 when i=2 then 5 else 0 end);
    s:=public.ilhafinals_action('finish',jsonb_build_object('score',score),rev+1);
    rev:=rev+2;
    if not pg_temp.finals_denied('clear','{}',rev) or not pg_temp.finals_denied('score','{"score":[0,0]}',rev) then
      raise exception 'Closed result mutated';
    end if;
    if i=1 then
      s:=public.ilhafinals_action('correct','{"score":[3,6]}',rev);
      rev:=rev+1;
    end if;
    first_side:=case when i=1 then 'red' else 'blue' end;
  end loop;
  if not pg_temp.finals_denied('lineup','{"team":"blue","players":[0,1]}',rev)
    or jsonb_array_length(s->'matches')<>9 or (s->>'revision')::bigint<>rev
    or s is distinct from public.ilhafinals_public_state() then raise exception 'Tournament did not close'; end if;
  foreach side in array array['blue','red'] loop
    for slot in 0..5 loop
      if (select count(*) from jsonb_array_elements(s->'matches') m where (m->side) @> to_jsonb(slot))<>3 then
        raise exception 'Wrong appearance count';
      end if;
    end loop;
  end loop;
  reset role;
  if (select count(*) from private.ilha_finals_2026_audit where actor=staff)<>rev then raise exception 'Audit count mismatch'; end if;
  update public.protected_access_accounts set active=false where email='qa-finals-'||staff||'@tests.invalid';
  perform set_config('role','authenticated',true);
  if not pg_temp.finals_denied('correct','{"score":[3,6]}',rev,'42501') then raise exception 'Inactive admin'; end if;
  reset role;
end $$;

select pass('Ilha Finals: private first lineup, active admin only, revisions, results and three different partners per roster slot');
select * from finish();
rollback;
