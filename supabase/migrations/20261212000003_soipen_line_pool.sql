-- Cached Soipen commentary: lines for every percentage (0-100), personal and group, generated in advance.
-- Person lines contain {naam}; soipen-comment picks one at random for the exact percentage and swaps the name in.
create table public.soipen_lines (
  id uuid primary key default gen_random_uuid(),
  pct int not null check (pct between 0 and 100),
  kind text not null check (kind in ('group', 'person')),
  text text not null,
  created_at timestamptz not null default now()
);
create index on public.soipen_lines (pct, kind);
alter table public.soipen_lines enable row level security;
-- Admins read the lines in Beheer before the trip; only the functions (service role) write them.
create policy "admins read soipen lines" on public.soipen_lines for select to authenticated using (public.is_admin());
-- Admins can delete a line they do not like; while the prewarm job still runs it writes a new one in its place.
create policy "admins delete soipen lines" on public.soipen_lines for delete to authenticated using (public.is_admin());

-- Temporary: soipen-prewarm fills the pool every 5 minutes and unschedules itself once every percentage is full.
select cron.schedule('soipen-prewarm', '*/5 * * * *', $$ select private.call_function('soipen-prewarm') $$);

create or replace function public.stop_soipen_prewarm()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from cron.job where jobname = 'soipen-prewarm') then
    perform cron.unschedule('soipen-prewarm');
  end if;
end;
$$;
revoke execute on function public.stop_soipen_prewarm() from public, anon, authenticated;
grant execute on function public.stop_soipen_prewarm() to service_role;
