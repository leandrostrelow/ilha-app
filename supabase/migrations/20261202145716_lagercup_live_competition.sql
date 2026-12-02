-- Lager Cup is isolated from bookings, payments and the existing tournament engine.
-- Only the sanitized projection is readable without authentication.
create table if not exists private.lagercup_events (
  slug text primary key,
  revision bigint not null default 1 check (revision > 0),
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  updated_at timestamptz not null default now()
);
create table if not exists private.lagercup_audit (
  id bigint generated always as identity primary key,
  slug text not null references private.lagercup_events(slug),
  revision bigint not null,
  actor uuid,
  action text not null,
  reason text,
  before_state jsonb,
  after_state jsonb not null,
  created_at timestamptz not null default now(),
  unique (slug, revision)
);
create index if not exists lagercup_audit_event_time on private.lagercup_audit(slug, created_at desc);
alter table private.lagercup_events enable row level security;
alter table private.lagercup_audit enable row level security;
revoke all on private.lagercup_events, private.lagercup_audit from public, anon, authenticated;

create or replace function private.lagercup_keep_audit()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'O histórico da Lager Cup é imutável.' using errcode='42501';
end $$;
drop trigger if exists lagercup_audit_immutable on private.lagercup_audit;
create trigger lagercup_audit_immutable before update or delete on private.lagercup_audit
  for each row execute function private.lagercup_keep_audit();
revoke all on function private.lagercup_keep_audit() from public, anon, authenticated;

create table if not exists public.lagercup_public_snapshots (
  slug text primary key,
  snapshot jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.lagercup_public_snapshots enable row level security;
revoke all on public.lagercup_public_snapshots from public, anon, authenticated;
grant select on public.lagercup_public_snapshots to anon, authenticated;
drop policy if exists lagercup_public_snapshot_read on public.lagercup_public_snapshots;
create policy lagercup_public_snapshot_read on public.lagercup_public_snapshots for select to anon, authenticated using (true);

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
    (16,'c-a-4','cachaca','A','Gustavo'),(17,'c-a-5','cachaca','A','PP'),(18,'c-a-6','cachaca','A','Pretti'),
    (19,'c-b-1','cachaca','B','Ivan'),(20,'c-b-2','cachaca','B','Felipe'),(21,'c-b-3','cachaca','B','Nitz'),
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
    'event',jsonb_build_object('slug','lagercup-2026','name','Lager Cup','edition',2026,'start_date','2026-12-04','end_date','2026-12-05',
      'location','Ilha Tênis Colatina','timezone','America/Sao_Paulo','court_count',2,'super_set_games',8,'no_ad',true,'tiebreak_at',7,'tiebreak_target',7,'started_at',null),
    'teams',jsonb_build_array(jsonb_build_object('id','ressaca','name','Ressaca','color','#C00058','crest','/lagercup/assets/ressaca-logo.png'),
      jsonb_build_object('id','cachaca','name','Cachaça','color','#263FC5','crest','/lagercup/assets/cachaca-logo.png')),
    'players',players,
    'windows',jsonb_build_array(
      jsonb_build_object('number',1,'revealed',false,'revealed_at',null,'lineups',jsonb_build_object('ressaca',blank,'cachaca',blank)),
      jsonb_build_object('number',2,'revealed',false,'revealed_at',null,'lineups',jsonb_build_object('ressaca',blank,'cachaca',blank)),
      jsonb_build_object('number',3,'revealed',false,'revealed_at',null,'lineups',jsonb_build_object('ressaca','[[null,null]]'::jsonb,'cachaca','[[null,null]]'::jsonb))),
    'matches',games,
    'decider',jsonb_build_object('id',13,'number',13,'window',3,'category','A+B','court',1,'sequence',7,'scheduled_at',null,
      'status','awaiting_lineup','players',jsonb_build_object('ressaca','[]'::jsonb,'cachaca','[]'::jsonb),'score',jsonb_build_object('ressaca',0,'cachaca',0),
      'tiebreak',null,'winner',null,'points',0,'names_snapshot',null,'enabled',false));
end $$;

-- Validates every selected player, even in an incomplete private draft.
create or replace function private.lagercup_validate_lineup(p_state jsonb, p_window integer, p_team text, p_pairs jsonb, p_complete boolean)
returns void language plpgsql immutable set search_path = '' as $$
declare
  i integer; j integer; expected integer; pair jsonb; pid text; player jsonb; seen text[] := '{}'; cats text[]; n integer;
begin
  if p_window is null or p_team is null or p_window not in (1,2,3) or p_team not in ('ressaca','cachaca') then raise exception 'Equipe ou janela inválida.' using errcode='22023'; end if;
  expected := case when p_window=3 then 1 else 6 end;
  if jsonb_typeof(p_pairs) is distinct from 'array' or jsonb_array_length(p_pairs) <> expected then
    raise exception 'Informe % duplas nesta janela.', expected using errcode='22023';
  end if;
  for i in 0..expected-1 loop
    pair := p_pairs->i; cats := '{}'; n := 0;
    if jsonb_typeof(pair) is distinct from 'array' or jsonb_array_length(pair) <> 2 then raise exception 'Cada dupla precisa de dois espaços.' using errcode='22023'; end if;
    for j in 0..1 loop
      pid := pair->>j;
      if pid is null then
        if p_complete then raise exception 'A escalação está incompleta.' using errcode='22023'; end if;
        continue;
      end if;
      select value into player from jsonb_array_elements(p_state->'players') where value->>'id'=pid;
      if player is null or player->>'team_id' <> p_team then raise exception 'Jogador não pertence a esta equipe.' using errcode='22023'; end if;
      if pid=any(seen) then raise exception 'Um jogador não pode aparecer duas vezes na mesma janela.' using errcode='22023'; end if;
      seen := array_append(seen,pid); cats := array_append(cats,player->>'category'); n := n+1;
      if p_window=1 and player->>'category' <> (case when i<3 then 'A' else 'B' end) then
        raise exception 'Janela 1: as primeiras três duplas são A+A e as últimas três são B+B.' using errcode='22023';
      end if;
    end loop;
    if p_window in (2,3) and n=2 and (cats[1]=cats[2] or not ('A'=any(cats) and 'B'=any(cats))) then
      raise exception 'Esta janela exige uma pessoa A e uma pessoa B por dupla.' using errcode='22023';
    end if;
  end loop;
  if p_complete and cardinality(seen) <> expected*2 then raise exception 'Escalação incompleta.' using errcode='22023'; end if;
end $$;

create or replace function private.lagercup_recalculate(p_state jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  s jsonb := p_state; m jsonb; r integer:=0; c integer:=0; done integer:=0; first_done integer:=0;
  champion text; phase text:='waiting'; needs_decider boolean;
begin
  for m in select value from jsonb_array_elements(s->'matches') loop
    if m->>'status'='finished' then
      done:=done+1;
      if (m->>'window')::integer=1 then first_done:=first_done+1; end if;
      if m->>'winner'='ressaca' then r:=r+(m->>'points')::integer;
      elsif m->>'winner'='cachaca' then c:=c+(m->>'points')::integer;
      else raise exception 'Partida encerrada sem vencedor válido.' using errcode='22023'; end if;
    end if;
  end loop;
  needs_decider := done=12 and r=12 and c=12;
  s := jsonb_set(s,'{decider,enabled}',to_jsonb(needs_decider));
  if not needs_decider then
    -- The full prior decision remains in private audit; it cannot survive a changed regular result.
    s := jsonb_set(s,'{windows,2}',private.lagercup_seed_state()#>'{windows,2}');
    s := jsonb_set(s,'{decider}',private.lagercup_seed_state()->'decider');
  end if;
  if r>=13 then champion:='ressaca'; elsif c>=13 then champion:='cachaca';
  elsif needs_decider and s#>>'{decider,status}'='finished' then champion:=s#>>'{decider,winner}'; end if;
  if done=12 then
    phase := case when needs_decider and s#>>'{decider,status}'<>'finished' then 'decider' else 'finished' end;
  elsif first_done=6 then
    phase := case when (s#>>'{windows,1,revealed}')::boolean then 'window2' else 'interval' end;
  elsif (s#>>'{windows,0,revealed}')::boolean then phase:='window1'; end if;
  return jsonb_set(s,'{summary}',jsonb_build_object('totals',jsonb_build_object('ressaca',r,'cachaca',c),'completed',done,
    'champion',champion,'phase',phase,'decider_required',needs_decider));
end $$;

create or replace function private.lagercup_project(p_state jsonb, p_revision bigint, p_updated_at timestamptz)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare s jsonb := private.lagercup_recalculate(p_state); wins jsonb:='[]'; w jsonb;
begin
  for w in select value from jsonb_array_elements(s->'windows') loop
    if not (w->>'revealed')::boolean then w:=w-'lineups'; end if;
    wins:=wins||jsonb_build_array(w);
  end loop;
  s:=jsonb_set(s,'{windows}',wins);
  return s||jsonb_build_object('revision',p_revision,'updated_at',p_updated_at);
end $$;

create or replace function private.lagercup_assert_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce(public.current_user_role(),'') <> 'admin' then
    raise exception 'Apenas administradores do Ilha podem organizar a Lager Cup.' using errcode='42501';
  end if;
end $$;

create or replace function private.lagercup_admin_snapshot(p_slug text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare e private.lagercup_events%rowtype; history jsonb;
begin
  perform private.lagercup_assert_admin();
  select * into e from private.lagercup_events where slug=p_slug;
  if not found then raise exception 'Edição não encontrada.' using errcode='P0002'; end if;
  select coalesce(jsonb_agg(to_jsonb(a) order by a.revision desc),'[]') into history
  from (select revision,actor,action,reason,created_at from private.lagercup_audit where slug=p_slug order by revision desc limit 50) a;
  return private.lagercup_recalculate(e.state)||jsonb_build_object('revision',e.revision,'updated_at',e.updated_at,'audit',history);
end $$;

create or replace function private.lagercup_publish_lineup(p_state jsonb, p_window integer)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare s jsonb:=p_state; m jsonb; games jsonb:='[]'; pairs jsonb; position integer; w jsonb;
begin
  w:=s->'windows'->(p_window-1);
  perform private.lagercup_validate_lineup(s,p_window,'ressaca',w#>'{lineups,ressaca}',true);
  perform private.lagercup_validate_lineup(s,p_window,'cachaca',w#>'{lineups,cachaca}',true);
  if p_window=3 then
    m:=s->'decider';
    m:=m||jsonb_build_object('players',jsonb_build_object('ressaca',w#>'{lineups,ressaca,0}','cachaca',w#>'{lineups,cachaca,0}'),'status','scheduled');
    s:=jsonb_set(s,'{decider}',m);
  else
    for m in select value from jsonb_array_elements(s->'matches') loop
      if (m->>'window')::integer=p_window then
        position := case when p_window=2 then (m->>'number')::integer-7
          when m->>'category'='A+A' then ((m->>'number')::integer-1)/2 else ((m->>'number')::integer-2)/2+3 end;
        pairs:=jsonb_build_object('ressaca',w#>'{lineups,ressaca}'->position,'cachaca',w#>'{lineups,cachaca}'->position);
        m:=m||jsonb_build_object('players',pairs,'status','scheduled');
      end if;
      games:=games||jsonb_build_array(m);
    end loop;
    s:=jsonb_set(s,'{matches}',games);
  end if;
  return s;
end $$;

create or replace function private.lagercup_validate_score(p_state jsonb, p_match jsonb, p_final boolean)
returns text language plpgsql immutable set search_path = '' as $$
declare
  r integer; c integer; tr integer; tc integer; target integer; winner text; tb jsonb:=p_match->'tiebreak'; decisive boolean:=(p_match->>'id')::integer=13;
begin
  if jsonb_typeof(p_match->'score') is distinct from 'object' or not (p_match#>>'{score,ressaca}' ~ '^\d{1,4}$') or not (p_match#>>'{score,cachaca}' ~ '^\d{1,4}$')
    or p_match#>>'{score,ressaca}' is null or p_match#>>'{score,cachaca}' is null then
    raise exception 'Informe placares inteiros e não negativos.' using errcode='22023';
  end if;
  r:=(p_match#>>'{score,ressaca}')::integer; c:=(p_match#>>'{score,cachaca}')::integer;
  if decisive then
    if r>1000 or c>1000 then raise exception 'Placar fora do limite.' using errcode='22023'; end if;
    if tb is not null and tb<>'null'::jsonb then raise exception 'No desempate geral, informe os pontos no placar principal.' using errcode='22023'; end if;
    if p_final and (greatest(r,c)<10 or abs(r-c)<2 or (greatest(r,c)>10 and abs(r-c)<>2)) then
      raise exception 'O desempate termina em pelo menos 10 pontos, com diferença de dois.' using errcode='22023'; end if;
  else
    if r>8 or c>8 or (r=8 and c=8) then raise exception 'O Super Set vai até 8 games.' using errcode='22023'; end if;
    if tb is not null and tb<>'null'::jsonb then
      if not ((r=7 and c=7) or (r=8 and c=7) or (r=7 and c=8)) then raise exception 'O tie-break só ocorre em 7 a 7.' using errcode='22023'; end if;
      if jsonb_typeof(tb) is distinct from 'object' or tb->>'ressaca' is null or tb->>'cachaca' is null or not (tb->>'ressaca' ~ '^\d{1,4}$') or not (tb->>'cachaca' ~ '^\d{1,4}$') then
        raise exception 'Pontos do tie-break inválidos.' using errcode='22023'; end if;
      tr:=(tb->>'ressaca')::integer; tc:=(tb->>'cachaca')::integer;
      if tr>1000 or tc>1000 then raise exception 'Pontos do tie-break fora do limite.' using errcode='22023'; end if;
    end if;
    if p_final then
      if greatest(r,c)<>8 or least(r,c)>7 then raise exception 'Confirme um resultado final válido do Super Set.' using errcode='22023'; end if;
      if least(r,c)=7 then
        target:=(p_state#>>'{event,tiebreak_target}')::integer;
        if tr is null or tc is null or greatest(tr,tc)<target or abs(tr-tc)<2 or (greatest(tr,tc)>target and abs(tr-tc)<>2) or (r>c) is distinct from (tr>tc) then
          raise exception 'Em 8 a 7, informe um tie-break válido e com o mesmo vencedor.' using errcode='22023'; end if;
      elsif tb is not null and tb<>'null'::jsonb then raise exception 'Este resultado não tem tie-break.' using errcode='22023'; end if;
    end if;
  end if;
  if p_final then winner:=case when r>c then 'ressaca' else 'cachaca' end; end if;
  return winner;
end $$;

create or replace function private.lagercup_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_slug text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e private.lagercup_events%rowtype; s jsonb; v jsonb; w jsonb; m jsonb; other jsonb; arr jsonb; item jsonb; snapshot_names jsonb;
  team text; pid text; reason text; n integer; idx integer; win integer; mid integer; c integer; completed1 integer; old_revealed boolean;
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
  elsif p_action in ('save_lineup','reveal_window') then
    win:=(p_payload->>'window')::integer;
    if win is null or win not in (1,2,3) then raise exception 'Janela inválida.' using errcode='22023'; end if;
    if win=2 and completed1<>6 then raise exception 'Encerre os seis jogos da primeira janela antes de montar a segunda.' using errcode='22023'; end if;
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
      if m->>'status'='finished' then raise exception 'Reabra o resultado antes de alterar sua programação.' using errcode='22023'; end if;
      dt:=nullif(p_payload->>'scheduled_at','')::timestamptz;
      if dt is not null and not isfinite(dt) then raise exception 'Horário previsto inválido.' using errcode='22023'; end if;
      m:=m||jsonb_build_object('court',c,'scheduled_at',dt);
    else
      if not (s#>>array['windows',(win-1)::text,'revealed'])::boolean then raise exception 'Revele as duplas antes de iniciar ou pontuar o jogo.' using errcode='22023'; end if;
      if p_action='start_match' then
        if m->>'status'<>'scheduled' then raise exception 'O jogo precisa estar programado para iniciar.' using errcode='22023'; end if;
        if win=2 and completed1<>6 then raise exception 'Encerre a primeira janela antes de iniciar a segunda.' using errcode='22023'; end if;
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

create or replace function public.lagercup_public_state(p_slug text default 'lagercup-2026')
returns jsonb language sql stable security invoker set search_path='' as $$
  select snapshot from public.lagercup_public_snapshots where slug=p_slug;
$$;
create or replace function public.lagercup_admin_state(p_slug text default 'lagercup-2026')
returns jsonb language sql volatile security invoker set search_path='' as $$
  select private.lagercup_admin_snapshot(p_slug);
$$;
create or replace function public.lagercup_admin_action(p_action text,p_payload jsonb,p_expected_revision bigint,p_slug text default 'lagercup-2026')
returns jsonb language sql security invoker set search_path='' as $$
  select private.lagercup_action(p_action,p_payload,p_expected_revision,p_slug);
$$;

revoke all on function private.lagercup_seed_state(),private.lagercup_validate_lineup(jsonb,integer,text,jsonb,boolean),private.lagercup_recalculate(jsonb),
 private.lagercup_project(jsonb,bigint,timestamptz),private.lagercup_assert_admin(),private.lagercup_admin_snapshot(text),private.lagercup_publish_lineup(jsonb,integer),
 private.lagercup_validate_score(jsonb,jsonb,boolean),private.lagercup_action(text,jsonb,bigint,text) from public,anon,authenticated;
grant usage on schema private to authenticated;
grant execute on function private.lagercup_admin_snapshot(text),private.lagercup_action(text,jsonb,bigint,text) to authenticated;
revoke all on function public.lagercup_public_state(text),public.lagercup_admin_state(text),public.lagercup_admin_action(text,jsonb,bigint,text) from public,anon,authenticated;
grant execute on function public.lagercup_public_state(text) to anon,authenticated;
grant execute on function public.lagercup_admin_state(text),public.lagercup_admin_action(text,jsonb,bigint,text) to authenticated;

-- Seed is insert-only. Reapplying this delivery never resets names, lineups or results.
insert into private.lagercup_events(slug,state) values('lagercup-2026',private.lagercup_recalculate(private.lagercup_seed_state())) on conflict(slug) do nothing;
insert into public.lagercup_public_snapshots(slug,snapshot,updated_at)
 select slug,private.lagercup_project(state,revision,updated_at),updated_at from private.lagercup_events where slug='lagercup-2026'
 on conflict(slug) do update set snapshot=excluded.snapshot,updated_at=excluded.updated_at;
