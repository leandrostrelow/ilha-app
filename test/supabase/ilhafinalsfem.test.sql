begin;
create extension if not exists pgtap with schema extensions;
select plan(1);

create function pg_temp.fem_denied(action text, payload jsonb, rev bigint, token uuid, expected text default '22023')
returns boolean language plpgsql as $$
begin
  perform public.ilhafinalsfem_action(action,payload,rev,token);
  return false;
exception when others then
  if sqlstate<>expected then raise exception 'Unexpected SQLSTATE for %: % (%)',action,sqlstate,sqlerrm; end if;
  return true;
end $$;

do $$
declare
  pin text:=lpad(floor(random()*10000)::int::text,4,'0');
  wrong text:=lpad(((pin::int+1)%10000)::text,4,'0');
  kind text; token uuid; other_token uuid; actor_id uuid;
  state jsonb; other_state jsonb; rev bigint:=0; i int; side text; first_side text:='blue'; slot int;
  pairs jsonb:='[[0,1],[0,2],[0,3],[1,2],[1,4],[3,4],[4,5],[2,5],[3,5]]';
  lineup jsonb:='{"team":"blue","players":[0,1]}';
begin
  foreach kind in array array['anon','authenticated'] loop
    if has_table_privilege(kind,'private.ilha_finals_fem_2026_pin','SELECT,UPDATE,INSERT,DELETE')
       or has_table_privilege(kind,'private.ilha_finals_fem_2026_sessions','SELECT,UPDATE,INSERT,DELETE')
       or has_table_privilege(kind,'private.ilha_finals_fem_2026','SELECT,UPDATE,INSERT,DELETE')
       or has_table_privilege(kind,'private.ilha_finals_fem_2026_audit','SELECT,UPDATE,INSERT,DELETE')
       or has_table_privilege(kind,'public.ilha_finals_fem_2026_snapshot','UPDATE,INSERT,DELETE') then
      raise exception 'Unexpected privilege for %',kind;
    end if;
  end loop;
  perform set_config('role','anon',true);
  state:=public.ilhafinalsfem_public_state();
  if state-'updated_at' is distinct from '{"matches":[],"revision":0}'::jsonb
    or public.ilhafinalsfem_unlock(pin) is distinct from '{"error":"unavailable"}'::jsonb
    or not pg_temp.fem_denied('lineup',lineup,0,null,'42501') then raise exception 'Unconfigured event'; end if;
  reset role;

  -- Same synthetic secret and hash for both. Even then tokens, locks and edits must stay scoped.
  insert into private.ilha_finals_fem_2026_pin(pin_hash) values(extensions.crypt(pin,extensions.gen_salt('bf',4)));
  insert into private.ilha_finals_2026_pin(pin_hash) select pin_hash from private.ilha_finals_fem_2026_pin;
  perform set_config('role','anon',true);
  for i in 1..5 loop
    perform public.ilhafinalsfem_unlock(wrong);
  end loop;
  if public.ilhafinalsfem_unlock(pin) is distinct from '{"error":"locked"}'::jsonb then raise exception 'No cooldown'; end if;
  other_token:=(public.ilhafinals_unlock(pin)->>'token')::uuid;
  if other_token is null then raise exception 'Cooldown affected men'; end if;
  reset role;
  update private.ilha_finals_fem_2026_pin set blocked_until=clock_timestamp()-interval '1 second';
  perform set_config('role','authenticated',true);
  for i in 1..5 loop
    perform public.ilhafinals_unlock(wrong);
  end loop;
  token:=(public.ilhafinalsfem_unlock(pin)->>'token')::uuid;
  if token is null or not pg_temp.fem_denied('lineup',lineup,0,other_token,'42501') then
    raise exception 'Lock or session from men affected women';
  end if;
  begin
    perform public.ilhafinals_action('lineup',lineup,0,token);
    raise exception 'Women session valid for men';
  exception when insufficient_privilege then null;
  end;
  other_state:=public.ilhafinals_action('lineup',lineup,0,other_token);
  if public.ilhafinalsfem_public_state() is distinct from state then raise exception 'Men changed women'; end if;
  reset role;
  select actor into strict actor_id from private.ilha_finals_fem_2026_sessions
    where expires_at between clock_timestamp()+interval '7 hours 59 minutes' and clock_timestamp()+interval '8 hours';
  perform set_config('role','anon',true);

  for i in 1..9 loop
    if i>1 and not pg_temp.fem_denied('lineup',jsonb_build_object('team',
      case when first_side='blue' then 'red' else 'blue' end,'players',pairs->(i-1)),rev,token) then
      raise exception 'Losing side went first';
    end if;
    if i=2 and not pg_temp.fem_denied('lineup','{"team":"red","players":[1,0]}',rev,token) then
      raise exception 'Reversed partnership allowed';
    end if;
    if i=4 and not pg_temp.fem_denied('lineup','{"team":"blue","players":[0,4]}',rev,token) then
      raise exception 'Fourth appearance allowed';
    end if;
    if i=5 and not pg_temp.fem_denied('lineup','{"team":"blue","players":[1,3]}',rev,token) then
      raise exception 'Unfinishable schedule allowed';
    end if;
    state:=public.ilhafinalsfem_action('lineup',jsonb_build_object('team',first_side,'players',pairs->(i-1)),rev,token);
    rev:=rev+1;
    if i=1 then
      if state#>'{matches,0,blue}' is distinct from 'null'::jsonb or state#>'{matches,0,red}' is distinct from 'null'::jsonb
        or state is distinct from public.ilhafinalsfem_public_state()
        or not pg_temp.fem_denied('start','{}',rev,token)
        or not pg_temp.fem_denied('clear','{}',rev-1,token,'40001') then raise exception 'Blind draw or stale edit'; end if;
      perform public.ilhafinalsfem_action('clear','{}',rev,token);
      perform public.ilhafinalsfem_action('lineup',lineup,rev+1,token);
      rev:=rev+2;
    elsif state#>array['matches','-1',first_side] is distinct from pairs->(i-1) then
      raise exception 'Winning pair hidden';
    end if;
    side:=case when first_side='blue' then 'red' else 'blue' end;
    state:=public.ilhafinalsfem_action('lineup',jsonb_build_object('team',side,'players',pairs->(i-1)),rev,token);
    if state#>'{matches,-1,blue}' is distinct from pairs->(i-1) or state#>'{matches,-1,red}' is distinct from pairs->(i-1) then
      raise exception 'Missing players after reveal';
    end if;
    perform public.ilhafinalsfem_action('start','{}',rev+1,token);
    perform public.ilhafinalsfem_action('score','{"score":[2,3]}',rev+2,token);
    if not pg_temp.fem_denied('finish','{"score":[6,6]}',rev+3,token) then raise exception 'Draw accepted'; end if;
    state:=public.ilhafinalsfem_action('finish','{"score":[6,3]}',rev+3,token);
    rev:=rev+4;
    if i=1 then
      state:=public.ilhafinalsfem_action('correct','{"score":[3,6]}',rev,token);
      rev:=rev+1;
    end if;
    first_side:=case when i=1 then 'red' else 'blue' end;
  end loop;
  if not pg_temp.fem_denied('lineup',lineup,rev,token) or jsonb_array_length(state->'matches')<>9
    or public.ilhafinalsfem_public_state() is distinct from state or public.ilhafinals_public_state() is distinct from other_state then
    raise exception 'Event snapshot isolation or closure';
  end if;
  foreach side in array array['blue','red'] loop
    for slot in 0..5 loop
      if (select count(*) from jsonb_array_elements(state->'matches') m where (m->side) @> to_jsonb(slot))<>3 then
        raise exception 'Wrong appearance count';
      end if;
    end loop;
  end loop;
  reset role;
  if (select count(*) from private.ilha_finals_fem_2026_audit where actor=actor_id)<>rev
    or (select count(*) from private.ilha_finals_2026_audit)<>1
    or state::text like '%'||token::text||'%' or state::text like '%'||actor_id::text||'%' then
    raise exception 'Unexpected audit or leaked data';
  end if;
  update private.ilha_finals_fem_2026_sessions set expires_at=clock_timestamp()-interval '1 second';
  perform set_config('role','anon',true);
  if not pg_temp.fem_denied('correct','{"score":[2,6]}',rev,token,'42501') then raise exception 'Expired token accepted'; end if;
end $$;

select pass('Ilha Finals feminino: isolated sessions, locks, scores, blind opener, unique pairs and nine matches');
select * from finish();
rollback;
