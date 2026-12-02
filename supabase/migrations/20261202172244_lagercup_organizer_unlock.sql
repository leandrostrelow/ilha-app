-- Additional organizer UI lock. Existing administrator authorization remains mandatory.
-- Provision the password hash separately; never commit credentials.
create table if not exists private.lagercup_organizer_secrets (
  slug text primary key references private.lagercup_events(slug),
  pin_hash text not null
);
alter table private.lagercup_organizer_secrets enable row level security;
revoke all on private.lagercup_organizer_secrets from public,anon,authenticated;

create or replace function private.lagercup_verify_organizer_pin(p_slug text,p_pin text)
returns boolean language plpgsql security definer set search_path='' as $$
declare stored_hash text;
begin
  perform private.lagercup_assert_admin();
  if p_pin is null or length(p_pin)>64 then return false; end if;
  select pin_hash into stored_hash from private.lagercup_organizer_secrets where slug=p_slug;
  return coalesce(extensions.crypt(p_pin,stored_hash)=stored_hash,false);
end $$;
revoke all on function private.lagercup_verify_organizer_pin(text,text) from public,anon,authenticated;
grant execute on function private.lagercup_verify_organizer_pin(text,text) to authenticated;
create or replace function public.lagercup_verify_organizer_pin(p_pin text,p_slug text default 'lagercup-2026')
returns boolean language sql security invoker set search_path='' as $$
  select private.lagercup_verify_organizer_pin(p_slug,p_pin);
$$;
revoke all on function public.lagercup_verify_organizer_pin(text,text) from public,anon,authenticated;
grant execute on function public.lagercup_verify_organizer_pin(text,text) to authenticated;
